/**
 * Concurrency claims for the core + `Blocklist` composition.
 *
 * Every case builds two calls against one snapshot, lands the first, then
 * applies the second. See `#test-utils/concurrency/types.ts` for why that
 * reproduces a real conflict deterministically.
 *
 * What each operation pins, per note:
 *
 *   `transfer`, `burn`   read the note's membership in `_blocked` and in the
 *                        core's nullifiers, then insert its nullifier.
 *   `seize`              reads and inserts the nullifier. No blocklist read.
 *   `isBlocked`          reads the membership in `_blocked`.
 *   `_block`,            write the membership in `_blocked` and read nothing.
 *   `_unblock`
 *   `mint`               pins only a fresh issued-nonce tag.
 *
 * So the second call fails when both spend one note, or when the first changed
 * a blocked state the second read. A `_block` or `_unblock` that leaves the
 * state as it was fails nothing. The first matrix starts from two unblocked
 * notes; the second from a blocked note, where a spend of it cannot be built.
 */

import { randomBytes } from 'node:crypto';
import type { ChargedState } from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { createConcurrencyHarness } from '#test-utils/concurrency/backend.js';
import { labelledSecret } from '#test-utils/concurrency/parties.js';
import { race } from '#test-utils/concurrency/race.js';
import type {
  Call,
  ConcurrencyHarness,
  Outcome,
} from '#test-utils/concurrency/types.js';
import {
  pureCircuits as composed,
  ledger,
  Contract as MockBlocklisted,
} from '../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenBlocklisted/contract/index.js';
import { NOTE_SALT } from '../../presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';
import type {
  Identifier,
  Note,
} from './simulators/ConfidentialNoteFungibleTokenBlocklistedSimulator.js';

// ---------------------------------------------------------------------------
// Parties and keys
// ---------------------------------------------------------------------------

type PrivateState = Record<string, never>;

/** An administrator for the ungated calls, and two holders. */
const NAMES = ['admin', 'alice', 'bob'] as const;

type Holder = 'alice' | 'bob';

const SECRETS: Readonly<Record<Holder, Uint8Array>> = {
  alice: labelledSecret('alice'),
  bob: labelledSecret('bob'),
};

const NOTE_KEYS: Readonly<Record<Holder, Identifier>> = {
  alice: composed.deriveIdentifier(NOTE_SALT, SECRETS.alice),
  bob: composed.deriveIdentifier(NOTE_SALT, SECRETS.bob),
};

const RECOVERY = composed.deriveIdentifier(
  NOTE_SALT,
  labelledSecret('recovery'),
);

const NOTE_VALUE = 100n;
const SPEND_VALUE = 30n;

/** One instance per actor; the mock reads no witness, so they are identical. */
const contracts = (): Record<
  (typeof NAMES)[number],
  MockBlocklisted<PrivateState>
> =>
  Object.fromEntries(
    NAMES.map((name) => [name, new MockBlocklisted<PrivateState>({})]),
  ) as Record<(typeof NAMES)[number], MockBlocklisted<PrivateState>>;

/** A fresh nonce seed per call, so two mints never collide on a nonce. */
const freshSeed = (): Uint8Array => new Uint8Array(randomBytes(32));

// ---------------------------------------------------------------------------
// The operation space, and the conflict model it is measured against
// ---------------------------------------------------------------------------

const OPERATIONS = [
  'mint',
  'transfer',
  'burn',
  'seize',
  '_block',
  '_unblock',
  'isBlocked',
] as const;

type Operation = (typeof OPERATIONS)[number];

/** Whether the call acts on one note: spends it, or names its nullifier. */
const ON_NOTE: Readonly<Record<Operation, boolean>> = {
  mint: false,
  transfer: true,
  burn: true,
  seize: true,
  _block: true,
  _unblock: true,
  isBlocked: true,
};

/** Whether the call's transcript pins the note's membership in `_blocked`. */
const READS_BLOCKED: Readonly<Record<Operation, boolean>> = {
  mint: false,
  transfer: true,
  burn: true,
  seize: false,
  _block: false,
  _unblock: false,
  isBlocked: true,
};

/** Whether the call consumes the note: pins and inserts its nullifier. */
const SPENDS: Readonly<Record<Operation, boolean>> = {
  mint: false,
  transfer: true,
  burn: true,
  seize: true,
  _block: false,
  _unblock: false,
  isBlocked: false,
};

/** The blocked state the call leaves the note in, or undefined if it writes none. */
const SETS_BLOCKED: Readonly<Record<Operation, boolean | undefined>> = {
  mint: undefined,
  transfer: undefined,
  burn: undefined,
  seize: undefined,
  _block: true,
  _unblock: false,
  isBlocked: undefined,
};

/** Whether `operation` moves the blocked state of a note that starts `blocked`. */
const changesBlocked = (operation: Operation, blocked: boolean): boolean =>
  SETS_BLOCKED[operation] !== undefined && SETS_BLOCKED[operation] !== blocked;

/**
 * The second call fails only when both act on one note and either both spend
 * it, or the first moved a blocked state the second read.
 */
const predict = (
  first: Operation,
  second: Operation,
  sameNote: boolean,
  startBlocked: boolean,
): Outcome =>
  sameNote &&
  ((SPENDS[first] && SPENDS[second]) ||
    (changesBlocked(first, startBlocked) && READS_BLOCKED[second]))
    ? 'second-rejected'
    : 'both-landed';

interface NoteState {
  readonly blocked: boolean;
  readonly spent: boolean;
}

/** The blocked and spent state of one note after a list of landed calls. */
const stateAfter = (
  landed: readonly Operation[],
  startBlocked: boolean,
): NoteState =>
  landed.reduce<NoteState>(
    (state, operation) => ({
      blocked: SETS_BLOCKED[operation] ?? state.blocked,
      spent: state.spent || SPENDS[operation],
    }),
    { blocked: startBlocked, spent: false },
  );

/** Each case runs two mints, an optional `_block` and two builds. */
const CASE_TIMEOUT = 30_000;

interface MatrixCase {
  readonly first: Operation;
  readonly second: Operation;
  /** Only meaningful when both operations act on a note. */
  readonly sameNote: boolean;
  readonly expected: Outcome;
  readonly name: string;
}

const describeCase = (
  first: Operation,
  second: Operation,
  sameNote: boolean,
  expected: Outcome,
): string => {
  const notes =
    ON_NOTE[first] && ON_NOTE[second]
      ? sameNote
        ? ' on one note'
        : ' on separate notes'
      : '';
  return expected === 'both-landed'
    ? `should let ${first} and ${second} both land${notes}`
    : `should not let ${second} land after ${first}${notes}`;
};

const matrix = (
  operations: readonly Operation[],
  startBlocked: boolean,
  sharings: (first: Operation, second: Operation) => boolean[],
): readonly MatrixCase[] =>
  operations.flatMap((first) =>
    operations.flatMap((second) =>
      sharings(first, second).map((sameNote) => {
        const expected = predict(first, second, sameNote, startBlocked);
        return {
          first,
          second,
          sameNote,
          expected,
          name: describeCase(first, second, sameNote, expected),
        };
      }),
    ),
  );

/** From unblocked notes: every ordered pair, split on "same note" where it applies. */
const UNBLOCKED_MATRIX = matrix(OPERATIONS, false, (first, second) =>
  ON_NOTE[first] && ON_NOTE[second] ? [true, false] : [false],
);

/** The calls that can be built on a blocked note. */
const ON_BLOCKED: readonly Operation[] = OPERATIONS.filter(
  (operation) => !READS_BLOCKED[operation] || operation === 'isBlocked',
);

/** From a blocked note, both calls on it. */
const BLOCKED_MATRIX = matrix(ON_BLOCKED, true, (first, second) =>
  ON_NOTE[first] && ON_NOTE[second] ? [true] : [false],
);

// ---------------------------------------------------------------------------
// The matrices
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenBlocklisted: concurrency',
  () => {
    let harness: ConcurrencyHarness;

    const view = async () => ledger((await harness.snapshot()) as ChargedState);

    /** Gives `holder` a note, committed on the shared ledger. */
    const arm = async (holder: Holder): Promise<Note> =>
      harness.apply<Note>({
        actor: 'admin',
        circuitId: 'mint',
        args: [NOTE_KEYS[holder], NOTE_VALUE, freshSeed()],
      });

    const pathOf = async (holder: Holder, note: Note) => {
      const path = (await view()).Core__commitments.findPathForLeaf(
        composed.commitOf(note, NOTE_KEYS[holder]),
      );
      if (path === undefined) throw new Error('test setup: note not committed');
      return path.path;
    };

    /** The call for `operation`, on `holder`'s `note` where it takes one. */
    const callFor = async (
      operation: Operation,
      holder: Holder,
      note: Note,
    ): Promise<Call> => {
      const nf = composed.nullifierOf(note);
      const recipient = holder === 'alice' ? NOTE_KEYS.bob : NOTE_KEYS.alice;
      switch (operation) {
        case 'mint':
          return {
            actor: 'admin',
            circuitId: 'mint',
            args: [NOTE_KEYS.alice, NOTE_VALUE, freshSeed()],
          };
        case 'transfer':
          return {
            actor: holder,
            circuitId: 'transfer',
            args: [
              recipient,
              SPEND_VALUE,
              note,
              await pathOf(holder, note),
              SECRETS[holder],
              freshSeed(),
            ],
          };
        case 'burn':
          return {
            actor: holder,
            circuitId: 'burn',
            args: [
              SPEND_VALUE,
              note,
              await pathOf(holder, note),
              SECRETS[holder],
              freshSeed(),
            ],
          };
        case 'seize':
          return {
            actor: 'admin',
            circuitId: 'seize',
            args: [
              NOTE_KEYS[holder],
              RECOVERY,
              note,
              await pathOf(holder, note),
              freshSeed(),
            ],
          };
        case '_block':
        case '_unblock':
        case 'isBlocked':
          return { actor: 'admin', circuitId: operation, args: [nf] };
      }
    };

    const stateOf = async (note: Note) => {
      const state = await view();
      const nf = composed.nullifierOf(note);
      return {
        blocked: state.Blocklist__blocked.member({
          is_left: true,
          left: nf,
          right: { bytes: new Uint8Array(32) },
        }),
        spent: state.Core__nullifiers.member(nf),
      };
    };

    /** Races one case; alice's note is the first call's, the second's is alice's or bob's. */
    const runCase = async (
      testCase: MatrixCase,
      startBlocked: boolean,
    ): Promise<void> => {
      const aliceNote = await arm('alice');
      const bobNote = await arm('bob');
      if (startBlocked) {
        await harness.apply({
          actor: 'admin',
          circuitId: '_block',
          args: [composed.nullifierOf(aliceNote)],
        });
      }
      const secondHolder: Holder = testCase.sameNote ? 'alice' : 'bob';

      const verdict = await race(
        harness,
        await callFor(testCase.first, 'alice', aliceNote),
        await callFor(
          testCase.second,
          secondHolder,
          testCase.sameNote ? aliceNote : bobNote,
        ),
      );

      expect(verdict.outcome).toBe(testCase.expected);
      if (verdict.outcome === 'second-rejected') {
        expect(verdict.reason).not.toBe('');
      }

      const landedSecond = verdict.outcome === 'both-landed';
      const onAlice: Operation[] = [testCase.first];
      const onBob: Operation[] = [];
      if (landedSecond && ON_NOTE[testCase.second]) {
        (testCase.sameNote ? onAlice : onBob).push(testCase.second);
      }
      expect(await stateOf(aliceNote)).toStrictEqual(
        stateAfter(
          onAlice.filter((operation) => ON_NOTE[operation]),
          startBlocked,
        ),
      );
      expect(await stateOf(bobNote)).toStrictEqual(stateAfter(onBob, false));
    };

    beforeEach(async () => {
      harness = await createConcurrencyHarness({
        contracts: contracts(),
        privateState: {},
        constructorArgs: [NOTE_SALT],
      });
    });

    describe('from unblocked notes', () => {
      for (const testCase of UNBLOCKED_MATRIX) {
        it(
          testCase.name,
          async () => {
            await runCase(testCase, false);
          },
          CASE_TIMEOUT,
        );
      }
    });

    describe('from a blocked note', () => {
      for (const testCase of BLOCKED_MATRIX) {
        it(
          testCase.name,
          async () => {
            await runCase(testCase, true);
          },
          CASE_TIMEOUT,
        );
      }
    });
  },
);
