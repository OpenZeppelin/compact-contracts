/**
 * Concurrency claims for the CustodialConfidentialNoteFungibleToken preset.
 *
 * Every case builds two calls against one snapshot, lands the first, then
 * applies the second. See `#test-utils/concurrency/types.ts` for why that
 * reproduces a real conflict deterministically.
 *
 * What each operation pins:
 *
 *   `mint`, `transferOwnership`,   read `Ownable._owner`, pinning its value.
 *   `owner`                        `transferOwnership` also writes it.
 *   `transfer`, `burn`             read `_noteSalt`, which never moves, and
 *                                  pin the spent note's nullifier. The root
 *                                  they prove against stays in history.
 *
 * So a handover invalidates every in-flight call that reads the owner, two
 * spends conflict only on one note, and nothing else conflicts. Five
 * operations give 25 ordered pairs, doubled where both spend, each asserted
 * against {@link predict}.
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
  ledger,
  Contract as MockCustodial,
  pureCircuits as preset,
} from '../../../../artifacts/token/presets/test/mocks/MockCustodialConfidentialNoteFungibleToken/contract/index.js';
import type {
  Identifier,
  Note,
} from './simulators/CustodialConfidentialNoteFungibleTokenSimulator.js';
import {
  ISSUER_SALT,
  NOTE_SALT,
} from './witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

// ---------------------------------------------------------------------------
// Parties and keys
// ---------------------------------------------------------------------------

type PrivateState = Record<string, never>;

/** The issuer, and two holders who spend their own notes. */
const NAMES = ['issuer', 'alice', 'bob'] as const;

type Holder = 'alice' | 'bob';

const ISSUER_SK = labelledSecret('issuer');
const ISSUER = preset.deriveIdentifier(ISSUER_SALT, ISSUER_SK);

const HOLDER_SECRETS: Readonly<Record<Holder, Uint8Array>> = {
  alice: labelledSecret('alice'),
  bob: labelledSecret('bob'),
};

const NOTE_KEYS: Readonly<Record<Holder, Identifier>> = {
  alice: preset.deriveIdentifier(NOTE_SALT, HOLDER_SECRETS.alice),
  bob: preset.deriveIdentifier(NOTE_SALT, HOLDER_SECRETS.bob),
};

/** Two candidate ids, so two handovers built on one snapshot stay distinguishable. */
const TARGETS = [
  preset.deriveIdentifier(ISSUER_SALT, labelledSecret('first-successor')),
  preset.deriveIdentifier(ISSUER_SALT, labelledSecret('second-successor')),
] as const;

const NOTE_VALUE = 100n;
const SPEND_VALUE = 30n;

/** One instance per actor; the mock reads no witness, so they are identical. */
const contracts = (): Record<
  (typeof NAMES)[number],
  MockCustodial<PrivateState>
> =>
  Object.fromEntries(
    NAMES.map((name) => [name, new MockCustodial<PrivateState>({})]),
  ) as Record<(typeof NAMES)[number], MockCustodial<PrivateState>>;

/** A fresh nonce seed per call, so two mints never collide on a nonce. */
const freshSeed = (): Uint8Array => new Uint8Array(randomBytes(32));

// ---------------------------------------------------------------------------
// The operation space, and the conflict model it is measured against
// ---------------------------------------------------------------------------

const OPERATIONS = [
  'mint',
  'transferOwnership',
  'owner',
  'transfer',
  'burn',
] as const;

type Operation = (typeof OPERATIONS)[number];

/** Whether the call's transcript pins the value of `_owner`. */
const READS_OWNER: Readonly<Record<Operation, boolean>> = {
  mint: true,
  transferOwnership: true,
  owner: true,
  transfer: false,
  burn: false,
};

/** Whether the call moves `_owner` (every handover here installs a new id). */
const WRITES_OWNER: Readonly<Record<Operation, boolean>> = {
  mint: false,
  transferOwnership: true,
  owner: false,
  transfer: false,
  burn: false,
};

/** Whether the call consumes the caller's note. */
const SPENDS: Readonly<Record<Operation, boolean>> = {
  mint: false,
  transferOwnership: false,
  owner: false,
  transfer: true,
  burn: true,
};

/**
 * The second call fails only when the first moved an owner the second read,
 * or both spend one note.
 */
const predict = (
  first: Operation,
  second: Operation,
  sameNote: boolean,
): Outcome =>
  (WRITES_OWNER[first] && READS_OWNER[second]) ||
  (SPENDS[first] && SPENDS[second] && sameNote)
    ? 'second-rejected'
    : 'both-landed';

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/**
 * The replay's rejection text for each conflict. It carries the expected and
 * actual value of the pinned read and names no cell or key.
 */
const REASON = {
  /** The owner read: the issuer at build, the first target at replay. */
  ownerMoved: `mismatch between expected (<[01, ${hex(ISSUER.left)}, -]: b1b32b32>) and actual (<[01, ${hex(TARGETS[0].left)}, -]: b1b32b32>) read`,
  /** The nullifier membership read: false at build, true at replay. */
  noteSpent:
    'mismatch between expected (<[-]: b1>) and actual (<[01]: b1>) read',
} as const;

/** Why the second call fails, when {@link predict} says it does. */
const reasonFor = (first: Operation, second: Operation): string =>
  WRITES_OWNER[first] && READS_OWNER[second]
    ? REASON.ownerMoved
    : REASON.noteSpent;

/** The owner left after the race: the last handover that landed, if any. */
const ownerAfter = (
  first: Operation,
  second: Operation,
  outcome: Outcome,
): Identifier => {
  if (outcome === 'both-landed' && WRITES_OWNER[second]) return TARGETS[1];
  if (WRITES_OWNER[first]) return TARGETS[0];
  return ISSUER;
};

interface MatrixCase {
  readonly first: Operation;
  readonly second: Operation;
  /** Only meaningful when both operations spend. */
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
    SPENDS[first] && SPENDS[second]
      ? sameNote
        ? ' on one note'
        : ' on separate notes'
      : '';
  return expected === 'both-landed'
    ? `should let ${first} and ${second} both land${notes}`
    : `should not let ${second} land after ${first}${notes}`;
};

const MATRIX: readonly MatrixCase[] = OPERATIONS.flatMap((first) =>
  OPERATIONS.flatMap((second) => {
    const sharings = SPENDS[first] && SPENDS[second] ? [true, false] : [false];
    return sharings.map((sameNote) => {
      const expected = predict(first, second, sameNote);
      return {
        first,
        second,
        sameNote,
        expected,
        name: describeCase(first, second, sameNote, expected),
      };
    });
  }),
);

// ---------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'CustodialConfidentialNoteFungibleToken: concurrency',
  () => {
    let harness: ConcurrencyHarness;

    const view = async () => ledger((await harness.snapshot()) as ChargedState);

    /** Gives `holder` a spendable note, committed on the shared ledger. */
    const arm = async (holder: Holder): Promise<Note> =>
      harness.apply<Note>({
        actor: 'issuer',
        circuitId: 'mint',
        args: [NOTE_KEYS[holder], NOTE_VALUE, ISSUER_SK, freshSeed()],
      });

    const pathOf = async (holder: Holder, note: Note) => {
      const path = (await view()).Token__commitments.findPathForLeaf(
        preset.commitOf(note, NOTE_KEYS[holder]),
      );
      if (path === undefined) throw new Error('test setup: note not committed');
      return path.path;
    };

    /** The call for `operation`. A spend is `holder` spending `note`. */
    const callFor = async (
      operation: Operation,
      slot: 0 | 1,
      holder: Holder,
      note: Note | undefined,
    ): Promise<Call> => {
      switch (operation) {
        case 'mint':
          return {
            actor: 'issuer',
            circuitId: 'mint',
            args: [NOTE_KEYS.alice, NOTE_VALUE, ISSUER_SK, freshSeed()],
          };
        case 'transferOwnership':
          return {
            actor: 'issuer',
            circuitId: 'transferOwnership',
            args: [TARGETS[slot], ISSUER_SK],
          };
        case 'owner':
          return { actor: 'issuer', circuitId: 'owner', args: [] };
        case 'transfer':
        case 'burn': {
          if (note === undefined) throw new Error('test setup: no note armed');
          const path = await pathOf(holder, note);
          const recipient =
            holder === 'alice' ? NOTE_KEYS.bob : NOTE_KEYS.alice;
          return operation === 'transfer'
            ? {
                actor: holder,
                circuitId: 'transfer',
                args: [
                  recipient,
                  SPEND_VALUE,
                  note,
                  path,
                  HOLDER_SECRETS[holder],
                  freshSeed(),
                ],
              }
            : {
                actor: holder,
                circuitId: 'burn',
                args: [
                  SPEND_VALUE,
                  note,
                  path,
                  HOLDER_SECRETS[holder],
                  freshSeed(),
                ],
              };
        }
      }
    };

    beforeEach(async () => {
      harness = await createConcurrencyHarness({
        contracts: contracts(),
        privateState: {},
        constructorArgs: [ISSUER, ISSUER_SALT, NOTE_SALT, 1n],
      });
    });

    for (const testCase of MATRIX) {
      it(testCase.name, async () => {
        // Same note means alice issues both spends; separate notes means bob
        // spends his own second.
        const secondHolder: Holder = testCase.sameNote ? 'alice' : 'bob';
        const aliceNote =
          SPENDS[testCase.first] ||
          (SPENDS[testCase.second] && secondHolder === 'alice')
            ? await arm('alice')
            : undefined;
        const bobNote =
          SPENDS[testCase.second] && secondHolder === 'bob'
            ? await arm('bob')
            : undefined;

        const verdict = await race(
          harness,
          await callFor(testCase.first, 0, 'alice', aliceNote),
          await callFor(
            testCase.second,
            1,
            secondHolder,
            secondHolder === 'alice' ? aliceNote : bobNote,
          ),
        );

        expect(verdict).toStrictEqual(
          testCase.expected === 'both-landed'
            ? { outcome: 'both-landed' }
            : {
                outcome: 'second-rejected',
                reason: reasonFor(testCase.first, testCase.second),
              },
        );
        expect((await view()).Token__owner).toStrictEqual(
          ownerAfter(testCase.first, testCase.second, verdict.outcome),
        );
      });
    }

    // The conflict is on the owner's value: a handover that writes the id it
    // found leaves every pinned read valid.
    it.each([
      { second: 'mint', owner: ISSUER, leaves: 1n },
      { second: 'transferOwnership', owner: TARGETS[1], leaves: 0n },
      { second: 'owner', owner: ISSUER, leaves: 0n },
    ] as const)(
      'should let an in-flight $second land after a handover to the same id',
      async ({ second, owner, leaves }) => {
        const verdict = await race(
          harness,
          {
            actor: 'issuer',
            circuitId: 'transferOwnership',
            args: [ISSUER, ISSUER_SK],
          },
          await callFor(second, 1, 'alice', undefined),
        );

        expect(verdict).toStrictEqual({ outcome: 'both-landed' });
        const state = await view();
        expect(state.Token__owner).toStrictEqual(owner);
        expect(state.Token__commitments.firstFree()).toBe(leaves);
      },
    );

    it('should not let an in-flight mint commit a note after a handover', async () => {
      const verdict = await race(
        harness,
        await callFor('transferOwnership', 0, 'alice', undefined),
        await callFor('mint', 1, 'alice', undefined),
      );

      expect(verdict).toStrictEqual({
        outcome: 'second-rejected',
        reason: REASON.ownerMoved,
      });
      expect((await view()).Token__commitments.firstFree()).toBe(0n);
    });
  },
);
