/**
 * Concurrency claims for the CustodialConfidentialNoteFungibleToken preset.
 *
 * Every case builds calls against one snapshot and applies them in order, the
 * held-call cases with fresh calls landing in between. See
 * `#test-utils/concurrency/types.ts` for why that reproduces a real conflict
 * deterministically.
 *
 * What each operation pins:
 *
 *   every issuer circuit, `owner`  read `Ownable._owner`, pinning its value.
 *                                  `transferOwnership` also writes it.
 *   `transferOwnership`            pins and bumps `_ownerRevision`.
 *   `addAuditor`, `removeAuditor`  pin and bump `_auditorRevision`.
 *   `block`, `unblock`             pin and bump the nullifier's
 *                                  `_blockRevisions` entry, or pin its
 *                                  absence.
 *   `transfer`, `burn`             read `_noteSalt`, which never moves, and
 *                                  pin the spent note's nullifier. The root
 *                                  they prove against stays in history.
 *                                  Each also reads whether that nullifier is
 *                                  blocked.
 *   `seize`                        also pins the seized note's nullifier.
 *   `mint`, `transfer`, `burn`,    pin "allowlist root in history", `transfer`
 *   `seize`                        once per account it checks.
 *   `mint`, `transfer`, `burn`,    pin `_auditTrails.member(auditKey)`.
 *   `seize`                        Each record pushed pins nothing.
 *   `mint`, `transfer`, `burn`,    push one delivery per new note, reading
 *   `seize`                        and pinning nothing.
 *
 * So a handover invalidates every in-flight call that reads the owner, and a
 * second handover even to the same id. Two spends conflict only on one note,
 * two `block`/`unblock` calls only on one nullifier, and any two registry
 * calls conflict. Six operations give 36 ordered pairs, doubled where both
 * spend, each asserted against {@link predict}. Every call records to one
 * registered key and nothing in the matrix writes the allowlist, the blocked
 * set or the auditor registry: the cases after it race `allow`, `disallow`,
 * `block`, `unblock`, `addAuditor` and `removeAuditor`.
 */

import { randomBytes } from 'node:crypto';
import {
  type ChargedState,
  ecMulGenerator,
} from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { createConcurrencyHarness } from '#test-utils/concurrency/backend.js';
import { labelledSecret } from '#test-utils/concurrency/parties.js';
import { race, replayHeld } from '#test-utils/concurrency/race.js';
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
import {
  AUDIT_KEY,
  ENC_PK,
  type Identifier,
  type Note,
  TOKEN_DECIMALS,
  TOKEN_NAME,
  TOKEN_SYMBOL,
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

/** An account listed only by the cases that race the allowlist. */
const CAROL = preset.deriveIdentifier(NOTE_SALT, labelledSecret('carol'));

/** The listed account a seize mints to. */
const RECOVERY = preset.deriveIdentifier(NOTE_SALT, labelledSecret('recovery'));

/** Registered only by the cases that race the registry. */
const OTHER_KEY = ecMulGenerator(999888777666555n);

/** Two keys no case registers before it races. */
const UNREGISTERED_KEYS = [
  ecMulGenerator(444555666777888n),
  ecMulGenerator(555666777888999n),
] as const;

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
  'seize',
] as const;

type Operation = (typeof OPERATIONS)[number];

/** Whether the call's transcript pins the value of `_owner`. */
const READS_OWNER: Readonly<Record<Operation, boolean>> = {
  mint: true,
  transferOwnership: true,
  owner: true,
  transfer: false,
  burn: false,
  seize: true,
};

/** Whether the call moves `_owner` (every handover here installs a new id). */
const WRITES_OWNER: Readonly<Record<Operation, boolean>> = {
  mint: false,
  transferOwnership: true,
  owner: false,
  transfer: false,
  burn: false,
  seize: false,
};

/** Whether the call consumes a holder's note. */
const SPENDS: Readonly<Record<Operation, boolean>> = {
  mint: false,
  transferOwnership: false,
  owner: false,
  transfer: true,
  burn: true,
  seize: true,
};

/**
 * Records a call adds to the audit key's list when it lands. It adds as many
 * deliveries: one of each per new note.
 */
const RECORDS: Readonly<Record<Operation, bigint>> = {
  mint: 1n,
  transferOwnership: 0n,
  owner: 0n,
  transfer: 2n,
  burn: 1n,
  seize: 1n,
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
  /** The allowlist root-history read: true at build, false at replay. */
  rootReset:
    'mismatch between expected (<[01]: b1>) and actual (<[-]: b1>) read',
  /** The block-revision membership read: absent at build, present at replay. */
  blockRevisionAdded:
    'mismatch between expected (<[-]: b1>) and actual (<[01]: b1>) read',
} as const;

/** A revision read: `from` at build, `to` at replay. Both below 256. */
const revisionMoved = (from: bigint, to: bigint): string => {
  const atom = (value: bigint): string =>
    value === 0n ? '-' : value.toString(16).padStart(2, '0');
  return `mismatch between expected (<[${atom(from)}]: b8>) and actual (<[${atom(to)}]: b8>) read`;
};

/**
 * Why the second call fails, when {@link predict} says it does. A second
 * handover reads the owner revision before the owner.
 */
const reasonFor = (first: Operation, second: Operation): string => {
  if (WRITES_OWNER[first] && WRITES_OWNER[second]) {
    return revisionMoved(0n, 1n);
  }
  return WRITES_OWNER[first] && READS_OWNER[second]
    ? REASON.ownerMoved
    : REASON.noteSpent;
};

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

    const allowPathOf = async (account: Identifier) => {
      const path = (await view()).Token__allowed.findPathForLeaf(
        preset.leafOf(account),
      );
      if (path === undefined) throw new Error('test setup: account not listed');
      return path.path;
    };

    /** The audit key's list length. */
    const recordsIn = async (): Promise<bigint> =>
      (await view()).Token__auditTrails.lookup(AUDIT_KEY).length();

    /** The delivery feed's length. */
    const deliveriesIn = async (): Promise<bigint> =>
      (await view()).Token__deliveries.length();

    const blockRevisionOf = async (nullifier: Uint8Array): Promise<bigint> => {
      const revisions = (await view()).Token__blockRevisions;
      return revisions.member(nullifier) ? revisions.lookup(nullifier) : 0n;
    };

    /** Gives `holder` a spendable note, committed on the shared ledger. */
    const arm = async (holder: Holder): Promise<Note> =>
      harness.apply<Note>({
        actor: 'issuer',
        circuitId: 'mint',
        args: [
          NOTE_KEYS[holder],
          ENC_PK,
          NOTE_VALUE,
          await allowPathOf(NOTE_KEYS[holder]),
          AUDIT_KEY,
          ISSUER_SK,
          freshSeed(),
        ],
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
            args: [
              NOTE_KEYS.alice,
              ENC_PK,
              NOTE_VALUE,
              await allowPathOf(NOTE_KEYS.alice),
              AUDIT_KEY,
              ISSUER_SK,
              freshSeed(),
            ],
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
        case 'burn':
        case 'seize': {
          if (note === undefined) throw new Error('test setup: no note armed');
          const path = await pathOf(holder, note);
          const recipient =
            holder === 'alice' ? NOTE_KEYS.bob : NOTE_KEYS.alice;
          switch (operation) {
            case 'transfer':
              return {
                actor: holder,
                circuitId: 'transfer',
                args: [
                  recipient,
                  ENC_PK,
                  ENC_PK,
                  SPEND_VALUE,
                  note,
                  path,
                  await allowPathOf(recipient),
                  await allowPathOf(NOTE_KEYS[holder]),
                  AUDIT_KEY,
                  HOLDER_SECRETS[holder],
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
                  path,
                  await allowPathOf(NOTE_KEYS[holder]),
                  ENC_PK,
                  AUDIT_KEY,
                  HOLDER_SECRETS[holder],
                  freshSeed(),
                ],
              };
            case 'seize':
              return {
                actor: 'issuer',
                circuitId: 'seize',
                args: [
                  NOTE_KEYS[holder],
                  RECOVERY,
                  ENC_PK,
                  note,
                  path,
                  await allowPathOf(RECOVERY),
                  AUDIT_KEY,
                  ISSUER_SK,
                  freshSeed(),
                ],
              };
          }
        }
      }
    };

    beforeEach(async () => {
      harness = await createConcurrencyHarness({
        contracts: contracts(),
        privateState: {},
        constructorArgs: [
          ISSUER,
          ISSUER_SALT,
          NOTE_SALT,
          TOKEN_NAME,
          TOKEN_SYMBOL,
          TOKEN_DECIMALS,
          1n,
        ],
      });
      for (const account of [NOTE_KEYS.alice, NOTE_KEYS.bob, RECOVERY]) {
        await harness.apply({
          actor: 'issuer',
          circuitId: 'allow',
          args: [account, ISSUER_SK],
        });
      }
      await harness.apply({
        actor: 'issuer',
        circuitId: 'addAuditor',
        args: [AUDIT_KEY, ISSUER_SK],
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
        const armed = await recordsIn();
        const armedDeliveries = await deliveriesIn();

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
        const landed =
          RECORDS[testCase.first] +
          (verdict.outcome === 'both-landed' ? RECORDS[testCase.second] : 0n);
        expect(await recordsIn()).toBe(armed + landed);
        expect(await deliveriesIn()).toBe(armedDeliveries + landed);
      });
    }

    // A handover that writes the id it found leaves every owner read valid.
    it.each([
      { second: 'mint', leaves: 1n },
      { second: 'owner', leaves: 0n },
    ] as const)(
      'should let an in-flight $second land after a handover to the same id',
      async ({ second, leaves }) => {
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
        expect(state.Token__owner).toStrictEqual(ISSUER);
        expect(state.Token__commitments.firstFree()).toBe(leaves);
      },
    );

    it('should not let an in-flight transferOwnership land after a handover to the same id', async () => {
      const verdict = await race(
        harness,
        {
          actor: 'issuer',
          circuitId: 'transferOwnership',
          args: [ISSUER, ISSUER_SK],
        },
        await callFor('transferOwnership', 1, 'alice', undefined),
      );

      expect(verdict).toStrictEqual({
        outcome: 'second-rejected',
        reason: revisionMoved(0n, 1n),
      });
      const state = await view();
      expect(state.Token__owner).toStrictEqual(ISSUER);
      expect(state.Token__ownerRevision).toBe(1n);
    });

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

    // Carol is a third account, so the abort comes from the root reset and
    // not from the caller's or the recipient's own removal.
    it.each(['mint', 'transfer', 'burn', 'seize'] as const)(
      'should not let an in-flight %s land after a disallow',
      async (operation) => {
        await harness.apply({
          actor: 'issuer',
          circuitId: 'allow',
          args: [CAROL, ISSUER_SK],
        });
        const note = operation === 'mint' ? undefined : await arm('alice');
        const commitments = (await view()).Token__commitments.firstFree();

        const verdict = await race(
          harness,
          {
            actor: 'issuer',
            circuitId: 'disallow',
            args: [CAROL, await allowPathOf(CAROL), ISSUER_SK],
          },
          await callFor(operation, 1, 'alice', note),
        );

        expect(verdict).toStrictEqual({
          outcome: 'second-rejected',
          reason: REASON.rootReset,
        });
        expect((await view()).Token__commitments.firstFree()).toBe(commitments);
      },
    );

    it("should not let an in-flight seize of a note land after its owner's disallow", async () => {
      const note = await arm('alice');

      const verdict = await race(
        harness,
        {
          actor: 'issuer',
          circuitId: 'disallow',
          args: [
            NOTE_KEYS.alice,
            await allowPathOf(NOTE_KEYS.alice),
            ISSUER_SK,
          ],
        },
        await callFor('seize', 1, 'alice', note),
      );

      expect(verdict).toStrictEqual({
        outcome: 'second-rejected',
        reason: REASON.rootReset,
      });
      const state = await view();
      expect(state.Token__nullifiers.member(preset.nullifierOf(note))).toBe(
        false,
      );
      expect(state.Token__members.member(preset.leafOf(NOTE_KEYS.alice))).toBe(
        false,
      );
    });

    it.each(['mint', 'transfer', 'burn', 'seize'] as const)(
      'should let an in-flight %s land after an allow',
      async (operation) => {
        const note = operation === 'mint' ? undefined : await arm('alice');

        const verdict = await race(
          harness,
          { actor: 'issuer', circuitId: 'allow', args: [CAROL, ISSUER_SK] },
          await callFor(operation, 1, 'alice', note),
        );

        expect(verdict.outcome).toBe('both-landed');
        expect((await view()).Token__members.member(preset.leafOf(CAROL))).toBe(
          true,
        );
      },
    );

    it('should not let a held duplicate allow land after a disallow of its account', async () => {
      const call: Call = {
        actor: 'issuer',
        circuitId: 'allow',
        args: [CAROL, ISSUER_SK],
      };
      const snapshot = await harness.snapshot();
      const first = await harness.build(call, snapshot);
      const duplicate = await harness.build(call, snapshot);
      await harness.land(first);
      await harness.apply({
        actor: 'issuer',
        circuitId: 'disallow',
        args: [CAROL, await allowPathOf(CAROL), ISSUER_SK],
      });

      const outcome = await harness.attempt(duplicate);

      expect(outcome.outcome).toBe('rejected');
      const state = await view();
      expect(state.Token__members.member(preset.leafOf(CAROL))).toBe(false);
      expect(state.Token__revisions.lookup(preset.leafOf(CAROL))).toBe(2n);
    });

    it.each(['transfer', 'burn'] as const)(
      'should not let an in-flight %s of a note land after the note is blocked',
      async (operation) => {
        const note = await arm('alice');

        const verdict = await race(
          harness,
          {
            actor: 'issuer',
            circuitId: 'block',
            args: [preset.nullifierOf(note), ISSUER_SK],
          },
          await callFor(operation, 1, 'alice', note),
        );

        expect(verdict.outcome).toBe('second-rejected');
        expect(
          (await view()).Token__nullifiers.member(preset.nullifierOf(note)),
        ).toBe(false);
      },
    );

    /** The call for a note-creating `operation` on alice's side. */
    const recordingCall = async (
      operation: 'mint' | 'transfer' | 'burn' | 'seize',
    ): Promise<Call> =>
      callFor(
        operation,
        1,
        'alice',
        operation === 'mint' ? undefined : await arm('alice'),
      );

    // The registry pin is `member(auditKey)`: removing that key flips it.
    it.each(['mint', 'transfer', 'burn', 'seize'] as const)(
      'should not let an in-flight %s land after removeAuditor of its key',
      async (operation) => {
        const second = await recordingCall(operation);
        const commitments = (await view()).Token__commitments.firstFree();

        const verdict = await race(
          harness,
          {
            actor: 'issuer',
            circuitId: 'removeAuditor',
            args: [AUDIT_KEY, ISSUER_SK],
          },
          second,
        );

        expect(verdict.outcome).toBe('second-rejected');
        const state = await view();
        expect(state.Token__commitments.firstFree()).toBe(commitments);
        expect(state.Token__auditTrails.member(AUDIT_KEY)).toBe(false);
      },
    );

    it.each(['mint', 'transfer', 'burn', 'seize'] as const)(
      'should let an in-flight %s land after removeAuditor of another key',
      async (operation) => {
        await harness.apply({
          actor: 'issuer',
          circuitId: 'addAuditor',
          args: [OTHER_KEY, ISSUER_SK],
        });
        const second = await recordingCall(operation);
        const armed = await recordsIn();

        const verdict = await race(
          harness,
          {
            actor: 'issuer',
            circuitId: 'removeAuditor',
            args: [OTHER_KEY, ISSUER_SK],
          },
          second,
        );

        expect(verdict.outcome).toBe('both-landed');
        expect(await recordsIn()).toBe(armed + RECORDS[operation]);
        expect((await view()).Token__auditTrails.member(OTHER_KEY)).toBe(false);
      },
    );

    it.each(['mint', 'transfer', 'burn', 'seize'] as const)(
      'should let an in-flight %s land after addAuditor of another key',
      async (operation) => {
        const second = await recordingCall(operation);
        const armed = await recordsIn();

        const verdict = await race(
          harness,
          {
            actor: 'issuer',
            circuitId: 'addAuditor',
            args: [OTHER_KEY, ISSUER_SK],
          },
          second,
        );

        expect(verdict.outcome).toBe('both-landed');
        expect(await recordsIn()).toBe(armed + RECORDS[operation]);
      },
    );

    const issuerCall = (circuitId: string, ...args: unknown[]): Call => ({
      actor: 'issuer',
      circuitId,
      args,
    });

    const isBlocked = async (nullifier: Uint8Array): Promise<boolean> =>
      (await view()).Token__blocked.member({
        is_left: true,
        left: nullifier,
        right: { bytes: new Uint8Array(32) },
      });

    /** The allowlist call for `operation` on carol, listing her first for a disallow. */
    const listCall = async (operation: 'allow' | 'disallow'): Promise<Call> => {
      if (operation === 'allow') return issuerCall('allow', CAROL, ISSUER_SK);
      await harness.apply(issuerCall('allow', CAROL, ISSUER_SK));
      return issuerCall('disallow', CAROL, await allowPathOf(CAROL), ISSUER_SK);
    };

    it.each(['allow', 'disallow'] as const)(
      'should let an in-flight %s land after addAuditor of another key',
      async (operation) => {
        const second = await listCall(operation);

        const verdict = await race(
          harness,
          issuerCall('addAuditor', OTHER_KEY, ISSUER_SK),
          second,
        );

        expect(verdict).toStrictEqual({ outcome: 'both-landed' });
        const state = await view();
        expect(state.Token__auditTrails.member(OTHER_KEY)).toBe(true);
        expect(state.Token__members.member(preset.leafOf(CAROL))).toBe(
          operation === 'allow',
        );
      },
    );

    // Bob's note is blocked; every second call touches alice's side only.
    it.each([
      'mint',
      'transfer',
      'burn',
      'seize',
      'allow',
      'disallow',
    ] as const)(
      'should let an in-flight %s land after a block of another note',
      async (operation) => {
        const blocked = preset.nullifierOf(await arm('bob'));
        const listing = operation === 'allow' || operation === 'disallow';
        const second = listing
          ? await listCall(operation)
          : await recordingCall(operation);
        const commitments = (await view()).Token__commitments.firstFree();

        const verdict = await race(
          harness,
          issuerCall('block', blocked, ISSUER_SK),
          second,
        );

        expect(verdict).toStrictEqual({ outcome: 'both-landed' });
        expect(await isBlocked(blocked)).toBe(true);
        expect((await view()).Token__commitments.firstFree()).toBe(
          commitments + (listing ? 0n : RECORDS[operation]),
        );
      },
    );

    // Two pushes to one list commute: each record and delivery lands in
    // landing order.
    it.each([
      ['mint', 'mint'],
      ['transfer', 'burn'],
      ['seize', 'transfer'],
    ] as const)(
      'should keep every record and delivery when %s and %s to one key race',
      async (firstOperation, secondOperation) => {
        const aliceNote =
          firstOperation === 'mint' ? undefined : await arm('alice');
        const bobNote =
          secondOperation === 'mint' ? undefined : await arm('bob');
        const armed = await recordsIn();
        const armedDeliveries = await deliveriesIn();

        const verdict = await race(
          harness,
          await callFor(firstOperation, 0, 'alice', aliceNote),
          await callFor(secondOperation, 1, 'bob', bobNote),
        );

        const landed = RECORDS[firstOperation] + RECORDS[secondOperation];
        expect(verdict.outcome).toBe('both-landed');
        expect(await recordsIn()).toBe(armed + landed);
        expect(await deliveriesIn()).toBe(armedDeliveries + landed);
      },
    );

    it('should not let a second addAuditor of one key land', async () => {
      const add = issuerCall('addAuditor', OTHER_KEY, ISSUER_SK);

      const verdict = await race(harness, add, add);

      expect(verdict).toStrictEqual({
        outcome: 'second-rejected',
        reason: revisionMoved(1n, 2n),
      });
      const state = await view();
      expect(state.Token__auditTrails.size()).toBe(2n);
      expect(state.Token__auditorRevision).toBe(2n);
    });

    it('should let in-flight blocks of two notes both land', async () => {
      const first = preset.nullifierOf(await arm('alice'));
      const second = preset.nullifierOf(await arm('bob'));

      const verdict = await race(
        harness,
        issuerCall('block', first, ISSUER_SK),
        issuerCall('block', second, ISSUER_SK),
      );

      expect(verdict).toStrictEqual({ outcome: 'both-landed' });
      expect(await isBlocked(first)).toBe(true);
      expect(await isBlocked(second)).toBe(true);
      expect(await blockRevisionOf(first)).toBe(1n);
      expect(await blockRevisionOf(second)).toBe(1n);
    });

    it.each([
      ['block', 'block'],
      ['block', 'unblock'],
      ['unblock', 'block'],
      ['unblock', 'unblock'],
    ] as const)(
      'should not let an in-flight %s and %s of one note both land',
      async (firstCircuit, secondCircuit) => {
        const nullifier = preset.nullifierOf(await arm('alice'));

        const verdict = await race(
          harness,
          issuerCall(firstCircuit, nullifier, ISSUER_SK),
          issuerCall(secondCircuit, nullifier, ISSUER_SK),
        );

        expect(verdict).toStrictEqual({
          outcome: 'second-rejected',
          reason: REASON.blockRevisionAdded,
        });
        expect(await isBlocked(nullifier)).toBe(firstCircuit === 'block');
        expect(await blockRevisionOf(nullifier)).toBe(1n);
      },
    );

    /**
     * A registry call, each slot on its own key: `first` and `second` never
     * touch the same one.
     */
    const registryCall = (
      circuit: 'addAuditor' | 'removeAuditor',
      slot: 'first' | 'second',
    ): Call =>
      circuit === 'addAuditor'
        ? issuerCall(
            'addAuditor',
            slot === 'first' ? UNREGISTERED_KEYS[0] : UNREGISTERED_KEYS[1],
            ISSUER_SK,
          )
        : issuerCall(
            'removeAuditor',
            slot === 'first' ? OTHER_KEY : AUDIT_KEY,
            ISSUER_SK,
          );

    // One revision covers the whole registry, so even calls on different keys
    // conflict.
    it.each([
      ['addAuditor', 'addAuditor'],
      ['addAuditor', 'removeAuditor'],
      ['removeAuditor', 'addAuditor'],
      ['removeAuditor', 'removeAuditor'],
    ] as const)(
      'should not let an in-flight %s and %s of different keys both land',
      async (firstCircuit, secondCircuit) => {
        await harness.apply(issuerCall('addAuditor', OTHER_KEY, ISSUER_SK));
        const before = (await view()).Token__auditTrails.size();

        const verdict = await race(
          harness,
          registryCall(firstCircuit, 'first'),
          registryCall(secondCircuit, 'second'),
        );

        expect(verdict).toStrictEqual({
          outcome: 'second-rejected',
          reason: revisionMoved(2n, 3n),
        });
        const state = await view();
        expect(state.Token__auditTrails.size()).toBe(
          before + (firstCircuit === 'addAuditor' ? 1n : -1n),
        );
        expect(state.Token__auditorRevision).toBe(3n);
      },
    );

    /** An issuer call other than a handover, built at the current state. */
    const issuerOperation = async (
      circuit:
        | 'allow'
        | 'disallow'
        | 'block'
        | 'unblock'
        | 'addAuditor'
        | 'removeAuditor',
    ): Promise<Call> => {
      switch (circuit) {
        case 'allow':
        case 'disallow':
          return listCall(circuit);
        case 'block':
        case 'unblock':
          return issuerCall(
            circuit,
            preset.nullifierOf(await arm('alice')),
            ISSUER_SK,
          );
        case 'addAuditor':
          return issuerCall('addAuditor', OTHER_KEY, ISSUER_SK);
        case 'removeAuditor':
          return issuerCall('removeAuditor', AUDIT_KEY, ISSUER_SK);
      }
    };

    // `seize` is in the matrix above.
    it.each([
      'allow',
      'disallow',
      'block',
      'unblock',
      'addAuditor',
      'removeAuditor',
    ] as const)(
      'should not let an in-flight %s land after a handover',
      async (circuit) => {
        const second = await issuerOperation(circuit);
        const before = {
          members: [...(await view()).Token__members].length,
          blocked: (await view()).Token__blocked.size(),
          auditors: (await view()).Token__auditTrails.size(),
        };

        const verdict = await race(
          harness,
          await callFor('transferOwnership', 0, 'alice', undefined),
          second,
        );

        expect(verdict).toStrictEqual({
          outcome: 'second-rejected',
          reason: REASON.ownerMoved,
        });
        const state = await view();
        expect(state.Token__owner).toStrictEqual(TARGETS[0]);
        expect({
          members: [...state.Token__members].length,
          blocked: state.Token__blocked.size(),
          auditors: state.Token__auditTrails.size(),
        }).toStrictEqual(before);
      },
    );

    describe('a call held while the state moves and moves back', () => {
      it('should not let a held unblock land after a fresh block of its note', async () => {
        const nullifier = preset.nullifierOf(await arm('alice'));
        await harness.apply(issuerCall('block', nullifier, ISSUER_SK));
        const unblock = issuerCall('unblock', nullifier, ISSUER_SK);

        const attempt = await replayHeld(
          harness,
          [unblock, unblock],
          [async () => issuerCall('block', nullifier, ISSUER_SK)],
        );

        expect(attempt).toStrictEqual({
          outcome: 'rejected',
          reason: revisionMoved(1n, 3n),
        });
        expect(await isBlocked(nullifier)).toBe(true);
        expect(await blockRevisionOf(nullifier)).toBe(3n);
      });

      it('should not let a held block land after a fresh block and unblock of its note', async () => {
        const nullifier = preset.nullifierOf(await arm('alice'));
        const fresh = (circuit: 'block' | 'unblock') => async () =>
          issuerCall(circuit, nullifier, ISSUER_SK);

        const attempt = await replayHeld(
          harness,
          [issuerCall('block', nullifier, ISSUER_SK)],
          [fresh('block'), fresh('unblock')],
        );

        expect(attempt).toStrictEqual({
          outcome: 'rejected',
          reason: REASON.blockRevisionAdded,
        });
        expect(await isBlocked(nullifier)).toBe(false);
        expect(await blockRevisionOf(nullifier)).toBe(2n);
      });

      it('should not let a held removeAuditor land after a fresh addAuditor of its key and a mint to it', async () => {
        await harness.apply(issuerCall('addAuditor', OTHER_KEY, ISSUER_SK));
        const remove = issuerCall('removeAuditor', OTHER_KEY, ISSUER_SK);

        const attempt = await replayHeld(
          harness,
          [remove, remove],
          [
            async () => issuerCall('addAuditor', OTHER_KEY, ISSUER_SK),
            async () =>
              issuerCall(
                'mint',
                NOTE_KEYS.alice,
                ENC_PK,
                NOTE_VALUE,
                await allowPathOf(NOTE_KEYS.alice),
                OTHER_KEY,
                ISSUER_SK,
                freshSeed(),
              ),
          ],
        );

        expect(attempt).toStrictEqual({
          outcome: 'rejected',
          reason: revisionMoved(2n, 4n),
        });
        const trails = (await view()).Token__auditTrails;
        expect(trails.member(OTHER_KEY)).toBe(true);
        expect(trails.lookup(OTHER_KEY).length()).toBe(1n);
      });

      it('should not let a held addAuditor land after a fresh removeAuditor of its key', async () => {
        const add = issuerCall('addAuditor', OTHER_KEY, ISSUER_SK);

        const attempt = await replayHeld(
          harness,
          [add, add],
          [async () => issuerCall('removeAuditor', OTHER_KEY, ISSUER_SK)],
        );

        expect(attempt).toStrictEqual({
          outcome: 'rejected',
          reason: revisionMoved(1n, 3n),
        });
        expect((await view()).Token__auditTrails.member(OTHER_KEY)).toBe(false);
      });

      it('should not let a held transferOwnership land after a handover away and back', async () => {
        const attempt = await replayHeld(
          harness,
          [issuerCall('transferOwnership', TARGETS[1], ISSUER_SK)],
          [
            async () => issuerCall('transferOwnership', TARGETS[0], ISSUER_SK),
            async () =>
              issuerCall(
                'transferOwnership',
                ISSUER,
                labelledSecret('first-successor'),
              ),
          ],
        );

        expect(attempt).toStrictEqual({
          outcome: 'rejected',
          reason: revisionMoved(0n, 2n),
        });
        const state = await view();
        expect(state.Token__owner).toStrictEqual(ISSUER);
        expect(state.Token__ownerRevision).toBe(2n);
      });
    });
  },
);
