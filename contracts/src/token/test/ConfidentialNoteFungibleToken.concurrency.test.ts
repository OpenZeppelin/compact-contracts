/**
 * Concurrency claims for the ConfidentialNoteFungibleToken core.
 *
 * Whether a call still lands once someone else's call moved the ledger first.
 *
 * Every case builds two calls against one snapshot, lands the first, then applies
 * the second. See `#test-utils/concurrency/types.ts` for why that reproduces a
 * real conflict deterministically, with no race to lose.
 *
 * EXHAUSTIVE, NOT SAMPLED. Five callable operations give 25 ordered pairs, doubled
 * for spend-vs-spend which splits on whether both spend the same note. Enumerating
 * a space that small beats sampling it. Each case asserts against {@link predict}
 * rather than a memorised answer, so a new circuit with unexpected pinning fails
 * here instead of silently widening the gap between model and module.
 *
 * What each operation pins:
 *
 *   `_mint` / `_mintNote`   read `_issuedNonces.member(tag)`, pinning that ONE
 *                           key, then insert into `_commitments` at the LIVE
 *                           first-free index. Distinct nonces commute.
 *   `_transfer` / `_burn` / read `_nullifiers.member(nf)`, pinning that ONE key,
 *   `_consumeNote`          and `checkRoot(root)`, which on a HistoricMerkleTree
 *                           pins "in history" and survives concurrent inserts.
 *
 * Two pinned key spaces, so the matrix holds one of them still: every call below
 * emits a nonce nobody else emits, which isolates the nullifier axis. The mint
 * axis gets its own describe at the foot of the file.
 *
 * `_mint` x `_transfer` is the load-bearing row: swap `HistoricMerkleTree` for
 * `MerkleTree` and it fails, since plain `checkRoot` pins the CURRENT root. Nothing
 * else notices that one-word change, so keep that row if this matrix is trimmed.
 *
 * Every spend reads its path from the snapshot it is built on, through the dry
 * harness's `ChargedState`.
 */

import type { ChargedState } from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createConcurrencyHarness } from '#test-utils/concurrency/backend.js';
import { race } from '#test-utils/concurrency/race.js';
import type {
  Call,
  ConcurrencyHarness,
  Outcome,
} from '#test-utils/concurrency/types.js';
import {
  ledger,
  Contract as MockCore,
} from '../../../artifacts/token/test/mocks/MockConfidentialNoteFungibleToken/contract/index.js';
import { ConfidentialNoteFungibleTokenUtilsSimulator } from '../utils/test/simulators/ConfidentialNoteFungibleTokenUtilsSimulator.js';
import {
  freshSeed,
  PARTY_KEYS,
  pathFor,
} from './ConfidentialNoteFungibleTokenTestUtils.js';
import type { Note } from './simulators/ConfidentialNoteFungibleTokenSimulator.js';

// ---------------------------------------------------------------------------
// Two parties, one ledger
// ---------------------------------------------------------------------------

type PrivateState = Record<string, never>;
type Actor = keyof typeof PARTY_KEYS;

/** One instance per actor; the core reads no witness, so they are identical. */
const noteContracts = (): Record<Actor, MockCore<PrivateState>> => ({
  alice: new MockCore<PrivateState>({}),
  bob: new MockCore<PrivateState>({}),
});

let utils: ConfidentialNoteFungibleTokenUtilsSimulator;

beforeAll(async () => {
  utils = await ConfidentialNoteFungibleTokenUtilsSimulator.create();
});

const NOTE_VALUE = 100n;
const SPEND_VALUE = 30n;

/**
 * A caller-built note, for the one operation that takes one as an argument. Per
 * actor, because `_mintNote` reserves its nonce: one shared note would collide
 * on that reservation and measure the wrong axis.
 */
const callerBuilt = (actor: string): Note => ({
  value: 5n,
  nonce: actor === 'alice' ? 42n : 43n,
});

// ---------------------------------------------------------------------------
// The operation space, and the conflict model it is measured against
// ---------------------------------------------------------------------------

/** Every circuit the mock exposes that writes to the ledger. */
const OPERATIONS = [
  '_mint',
  '_mintNote',
  '_transfer',
  '_burn',
  '_consumeNote',
] as const;

type Operation = (typeof OPERATIONS)[number];

/** Whether an operation consumes the caller's input note. */
const SPENDS: Readonly<Record<Operation, boolean>> = {
  _mint: false,
  _mintNote: false,
  _transfer: true,
  _burn: true,
  _consumeNote: true,
};

/**
 * The conflict model in one line: two calls built on one snapshot collide only
 * where they pin the same key. Every call in this matrix emits its own nonce,
 * so the only key two of them can share is a nullifier.
 *
 * @param first - The operation that lands.
 * @param second - The operation applied against the moved state.
 * @param sameNote - Whether both calls spend the one note.
 */
const predict = (
  first: Operation,
  second: Operation,
  sameNote: boolean,
): Outcome =>
  SPENDS[first] && SPENDS[second] && sameNote
    ? 'second-rejected'
    : 'both-landed';

// ---------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------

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
  const bothSpend = SPENDS[first] && SPENDS[second];
  const notes = bothSpend
    ? sameNote
      ? ' on one note'
      : ' on separate notes'
    : '';
  return expected === 'both-landed'
    ? `should let ${first} and ${second} both land${notes}`
    : `should not let ${first} and ${second} both land${notes}`;
};

/** Every ordered pair, split on note sharing wherever that can matter. */
const MATRIX: readonly MatrixCase[] = OPERATIONS.flatMap((first) =>
  OPERATIONS.flatMap((second) => {
    const sharings = SPENDS[first] && SPENDS[second] ? [true, false] : [false];
    return sharings.map((sameNote) => ({
      first,
      second,
      sameNote,
      expected: predict(first, second, sameNote),
      name: describeCase(
        first,
        second,
        sameNote,
        predict(first, second, sameNote),
      ),
    }));
  }),
);

// TODO: Support live concurrency https://github.com/OpenZeppelin/compact-contracts/issues/749
describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleToken: concurrency',
  () => {
    // These cases are backend-neutral: they assert a verdict from `race`, not a
    // transport. The skip above comes off once the live harness lands.
    let harness: ConcurrencyHarness;
    /** The note each actor spends next. */
    let held: Partial<Record<Actor, Note>>;

    beforeEach(async () => {
      held = {};
      harness = await createConcurrencyHarness({
        contracts: noteContracts(),
        privateState: {},
      });
    });

    /** Gives `actor` a spendable note, committed on the shared ledger. */
    const arm = async (actor: Actor): Promise<void> => {
      held[actor] = await harness.apply<Note>({
        actor,
        circuitId: '_mint',
        args: [PARTY_KEYS[actor], NOTE_VALUE, freshSeed()],
      });
    };

    /** `actor`'s note and its path at the current snapshot. */
    const heldNote = async (actor: Actor) => {
      const note = held[actor];
      if (note === undefined) {
        throw new Error(`concurrency: ${actor} holds no note`);
      }
      const state = ledger((await harness.snapshot()) as ChargedState);
      const path = await pathFor(
        state,
        (n, pk) => utils.commitOfField(n, pk),
        note,
        PARTY_KEYS[actor],
      );
      return { note, path };
    };

    /** The call `actor` makes for `operation`, spending its own note. */
    const callFor = async (
      actor: Actor,
      operation: Operation,
    ): Promise<Call> => {
      const self = PARTY_KEYS[actor];
      const other = PARTY_KEYS[actor === 'alice' ? 'bob' : 'alice'];
      switch (operation) {
        case '_mint':
          return {
            actor,
            circuitId: '_mint',
            args: [self, NOTE_VALUE, freshSeed()],
          };
        case '_mintNote':
          return {
            actor,
            circuitId: '_mintNote',
            args: [callerBuilt(actor), self],
          };
        case '_transfer': {
          const { note, path } = await heldNote(actor);
          return {
            actor,
            circuitId: '_transfer',
            args: [self, other, SPEND_VALUE, note, path, freshSeed()],
          };
        }
        case '_burn': {
          const { note, path } = await heldNote(actor);
          return {
            actor,
            circuitId: '_burn',
            args: [self, SPEND_VALUE, note, path, freshSeed()],
          };
        }
        case '_consumeNote': {
          const { note, path } = await heldNote(actor);
          return {
            actor,
            circuitId: '_consumeNote',
            args: [note, self, path],
          };
        }
      }
    };

    for (const testCase of MATRIX) {
      it(testCase.name, async () => {
        // Same note means one party issuing both calls; separate notes means two
        // parties, each armed with its own.
        const secondParty: Actor = testCase.sameNote ? 'alice' : 'bob';

        if (SPENDS[testCase.first]) {
          await arm('alice');
        }
        if (SPENDS[testCase.second] && secondParty !== 'alice') {
          await arm(secondParty);
        }
        if (
          SPENDS[testCase.second] &&
          secondParty === 'alice' &&
          !SPENDS[testCase.first]
        ) {
          await arm('alice');
        }

        const verdict = await race(
          harness,
          await callFor('alice', testCase.first),
          await callFor(secondParty, testCase.second),
        );

        expect(verdict.outcome).toBe(testCase.expected);
        if (verdict.outcome === 'second-rejected') {
          // Rejected for the divergence this case set up, not for nothing.
          expect(verdict.reason).not.toBe('');
        }
      });
    }
  },
);

// ---------------------------------------------------------------------------
// The other pinned key: an issued nonce
// ---------------------------------------------------------------------------

/**
 * `_mintNote` reserves its output nonce, which gives mints a pinned key of their
 * own. The claim is that it pins the KEY and not the set.
 *
 * That is the whole reason the reservation reads `Set.member` rather than a
 * counter or the tree's next index. Either of those pins one value every mint
 * shares, so one mint per block would land and the rest would be rejected
 * against a moved state. Here only the duplicate is.
 *
 * Both cases go through the same build-then-replay path as the matrix, so a
 * rejection is a pinned-read divergence in the verifying runtime, not a
 * re-execution that happened to throw.
 */
describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleToken: issued-nonce concurrency',
  () => {
    let harness: ConcurrencyHarness;

    beforeEach(async () => {
      harness = await createConcurrencyHarness({
        contracts: noteContracts(),
        privateState: {},
      });
    });

    const mintNote = (actor: Actor, nonce: bigint, ownerPk: bigint): Call => ({
      actor,
      circuitId: '_mintNote',
      args: [{ value: NOTE_VALUE, nonce }, ownerPk],
    });

    it('should let two mints of distinct nonces both land', async () => {
      const verdict = await race(
        harness,
        mintNote('alice', 1n, PARTY_KEYS.alice),
        mintNote('bob', 2n, PARTY_KEYS.bob),
      );

      expect(verdict.outcome).toBe('both-landed');
    });

    it('should not let two mints of one nonce both land', async () => {
      const verdict = await race(
        harness,
        mintNote('alice', 1n, PARTY_KEYS.alice),
        mintNote('bob', 1n, PARTY_KEYS.bob),
      );

      expect(verdict.outcome).toBe('second-rejected');
    });
  },
);
