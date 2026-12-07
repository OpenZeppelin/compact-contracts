/**
 * Concurrency claims for the ConfidentialNoteFungibleTokenAudit extension, on
 * the composed mock (core + audit).
 *
 * Every case builds two calls against one snapshot, lands the first, then
 * applies the second. See `#test-utils/concurrency/types.ts` for why that
 * reproduces a real conflict deterministically.
 *
 * What each operation pins:
 *
 *   `mint`, `transfer`,      read `_auditTrails.member(key)` for the key they
 *   `burn`, `seize`          record to, pinning that answer. Each record is a
 *                            `pushFront` on that key's list, which pins
 *                            nothing. The spends also pin the spent note's
 *                            nullifier.
 *   `_addAuditor`            reads `member` for the key it adds, pinning
 *                            `false`, then inserts it.
 *   `_removeAuditor`         removes a key and reads nothing.
 *
 * So a removal of the key a pending call records to rejects it, two adds of
 * one key conflict, two spends conflict only on one note, and nothing else
 * conflicts. Every verdict is asserted against {@link predict}.
 */

import { randomBytes } from 'node:crypto';
import type {
  ChargedState,
  JubjubPoint,
} from '@midnight-ntwrk/compact-runtime';
import { ecMulGenerator } from '@midnight-ntwrk/compact-runtime';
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
  type Ledger,
  ledger,
  Contract as MockAudited,
} from '../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenAudited/contract/index.js';
import { NOTE_SALT } from '../../presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';
import type {
  Identifier,
  Note,
} from './simulators/ConfidentialNoteFungibleTokenAuditedSimulator.js';

// ---------------------------------------------------------------------------
// Parties and keys
// ---------------------------------------------------------------------------

type PrivateState = Record<string, never>;

/** The admin calls the ungated circuits; two holders spend their own notes. */
const NAMES = ['admin', 'alice', 'bob'] as const;

type Holder = 'alice' | 'bob';

const SECRET_KEYS: Readonly<Record<Holder, Uint8Array>> = {
  alice: labelledSecret('alice'),
  bob: labelledSecret('bob'),
};

const NOTE_KEYS: Readonly<Record<Holder, Identifier>> = {
  alice: composed.deriveIdentifier(NOTE_SALT, SECRET_KEYS.alice),
  bob: composed.deriveIdentifier(NOTE_SALT, SECRET_KEYS.bob),
};

const RECOVERY = composed.deriveIdentifier(
  NOTE_SALT,
  labelledSecret('recovery'),
);

const AUDIT_SCALAR = 111222333444555n;
/** Registered by the constructor. Every recording call names it. */
const AUDIT_KEY = ecMulGenerator(AUDIT_SCALAR);
/** Registered before each case, never recorded to. */
const SPARE_KEY = ecMulGenerator(999888777666555n);
/** Never registered before a case, so either slot can add one. */
const FRESH_KEYS = [
  ecMulGenerator(555444333222111n),
  ecMulGenerator(123123123123123n),
] as const;

const KEYS: readonly JubjubPoint[] = [AUDIT_KEY, SPARE_KEY, ...FRESH_KEYS];

const NOTE_VALUE = 100n;
const SPEND_VALUE = 30n;

/** One instance per actor; the mock reads no witness, so they are identical. */
const contracts = (): Record<
  (typeof NAMES)[number],
  MockAudited<PrivateState>
> =>
  Object.fromEntries(
    NAMES.map((name) => [name, new MockAudited<PrivateState>({})]),
  ) as Record<(typeof NAMES)[number], MockAudited<PrivateState>>;

/** A fresh seed per seed argument, so two calls never collide on a nonce. */
const freshSeed = (): Uint8Array => new Uint8Array(randomBytes(32));

const sameKey = (left: JubjubPoint, right: JubjubPoint): boolean =>
  left.x === right.x && left.y === right.y;

// ---------------------------------------------------------------------------
// The operation space, and the conflict model it is measured against
// ---------------------------------------------------------------------------

const OPERATIONS = [
  'mint',
  'transfer',
  'burn',
  'seize',
  '_addAuditor',
  '_removeAuditor',
] as const;

type Operation = (typeof OPERATIONS)[number];

/** Records a call adds to the audit key's list when it lands. */
const RECORDS: Readonly<Record<Operation, bigint>> = {
  mint: 1n,
  transfer: 2n,
  burn: 1n,
  seize: 1n,
  _addAuditor: 0n,
  _removeAuditor: 0n,
};

const RECORDS_TO_KEY = (operation: Operation): boolean =>
  RECORDS[operation] > 0n;

const SPENDS: Readonly<Record<Operation, boolean>> = {
  mint: false,
  transfer: true,
  burn: true,
  seize: true,
  _addAuditor: false,
  _removeAuditor: false,
};

const IS_REGISTRY = (operation: Operation): boolean =>
  !RECORDS_TO_KEY(operation);

/**
 * Whether the pair can act on one key: a removal and anything but an add of a
 * fresh key elsewhere, or two registry calls.
 */
const CAN_SHARE_KEY = (first: Operation, second: Operation): boolean =>
  first === '_removeAuditor' ||
  second === '_removeAuditor' ||
  (first === '_addAuditor' && second === '_addAuditor');

/**
 * The key a registry call in `slot` acts on. Shared: the audit key for a
 * removal racing a recording call or another removal, and the first fresh key
 * when an add is involved. Not shared: the spare key for a removal, the audit
 * key for the second of two removals, and the slot's own fresh key for an add.
 */
const registryKey = (
  operation: Operation,
  other: Operation,
  slot: 0 | 1,
  sharedKey: boolean,
): JubjubPoint => {
  if (operation === '_addAuditor') {
    return sharedKey ? FRESH_KEYS[0] : FRESH_KEYS[slot];
  }
  if (!sharedKey) {
    return other === '_removeAuditor' && slot === 1 ? AUDIT_KEY : SPARE_KEY;
  }
  return other === '_addAuditor' ? FRESH_KEYS[0] : AUDIT_KEY;
};

/**
 * The second call fails only when the first removed the key it records to,
 * both add one key, or both spend one note.
 */
const predict = (
  first: Operation,
  second: Operation,
  sameNote: boolean,
  sharedKey: boolean,
): Outcome =>
  (first === '_removeAuditor' && sharedKey && RECORDS_TO_KEY(second)) ||
  (first === '_addAuditor' && second === '_addAuditor' && sharedKey) ||
  (SPENDS[first] && SPENDS[second] && sameNote)
    ? 'second-rejected'
    : 'both-landed';

/** The registry after the landed calls, replayed in landing order. */
const registryAfter = (
  landed: readonly { operation: Operation; key: JubjubPoint | undefined }[],
): JubjubPoint[] => {
  let registered: JubjubPoint[] = [AUDIT_KEY, SPARE_KEY];
  for (const { operation, key } of landed) {
    if (key === undefined) continue;
    registered = registered.filter((k) => !sameKey(k, key));
    if (operation === '_addAuditor') registered.push(key);
  }
  return registered;
};

interface MatrixCase {
  readonly first: Operation;
  readonly second: Operation;
  /** Only meaningful when both operations spend. */
  readonly sameNote: boolean;
  /** Only meaningful when {@link CAN_SHARE_KEY}. */
  readonly sharedKey: boolean;
  readonly expected: Outcome;
  readonly name: string;
}

const describeCase = (
  first: Operation,
  second: Operation,
  sameNote: boolean,
  sharedKey: boolean,
  expected: Outcome,
): string => {
  const notes =
    SPENDS[first] && SPENDS[second]
      ? sameNote
        ? ' on one note'
        : ' on separate notes'
      : '';
  const keys = CAN_SHARE_KEY(first, second)
    ? sharedKey
      ? ' on one key'
      : ' on separate keys'
    : '';
  return expected === 'both-landed'
    ? `should let ${first} and ${second} both land${notes}${keys}`
    : `should not let ${second} land after ${first}${notes}${keys}`;
};

const MATRIX: readonly MatrixCase[] = OPERATIONS.flatMap((first) =>
  OPERATIONS.flatMap((second) => {
    const sharings = SPENDS[first] && SPENDS[second] ? [true, false] : [false];
    const keyings = CAN_SHARE_KEY(first, second) ? [true, false] : [false];
    return sharings.flatMap((sameNote) =>
      keyings.map((sharedKey) => {
        const expected = predict(first, second, sameNote, sharedKey);
        return {
          first,
          second,
          sameNote,
          sharedKey,
          expected,
          name: describeCase(first, second, sameNote, sharedKey, expected),
        };
      }),
    );
  }),
);

// ---------------------------------------------------------------------------
// The matrix
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAudit: concurrency',
  () => {
    let harness: ConcurrencyHarness;

    const view = async (): Promise<Ledger> =>
      ledger((await harness.snapshot()) as ChargedState);

    /** The audit key's list length, or `undefined` once the key is removed. */
    const recordsIn = (state: Ledger): bigint | undefined =>
      state.Audit__auditTrails.member(AUDIT_KEY)
        ? state.Audit__auditTrails.lookup(AUDIT_KEY).length()
        : undefined;

    /** Gives `holder` a spendable note, committed on the shared ledger. */
    const arm = async (holder: Holder): Promise<Note> =>
      harness.apply<Note>({
        actor: 'admin',
        circuitId: 'mint',
        args: [
          NOTE_KEYS[holder],
          NOTE_VALUE,
          AUDIT_KEY,
          freshSeed(),
          freshSeed(),
        ],
      });

    const pathOf = async (holder: Holder, note: Note) => {
      const path = (await view()).Core__commitments.findPathForLeaf(
        composed.commitOf(note, NOTE_KEYS[holder]),
      );
      if (path === undefined) throw new Error('test setup: note not committed');
      return path.path;
    };

    /** The call for `operation`. A spend consumes `holder`'s `note`. */
    const callFor = async (
      operation: Operation,
      holder: Holder,
      note: Note | undefined,
      registry: JubjubPoint | undefined,
    ): Promise<Call> => {
      switch (operation) {
        case 'mint':
          return {
            actor: 'admin',
            circuitId: 'mint',
            args: [
              NOTE_KEYS.alice,
              NOTE_VALUE,
              AUDIT_KEY,
              freshSeed(),
              freshSeed(),
            ],
          };
        case '_addAuditor':
        case '_removeAuditor':
          return { actor: 'admin', circuitId: operation, args: [registry] };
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
                  SPEND_VALUE,
                  note,
                  path,
                  AUDIT_KEY,
                  SECRET_KEYS[holder],
                  freshSeed(),
                  freshSeed(),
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
                  AUDIT_KEY,
                  SECRET_KEYS[holder],
                  freshSeed(),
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
                  path,
                  AUDIT_KEY,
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
        constructorArgs: [NOTE_SALT, AUDIT_KEY],
      });
      await harness.apply({
        actor: 'admin',
        circuitId: '_addAuditor',
        args: [SPARE_KEY],
      });
    });

    for (const testCase of MATRIX) {
      it(testCase.name, async () => {
        const { first, second, sameNote, sharedKey } = testCase;
        // Same note means both calls consume alice's note; separate notes
        // means the second consumes bob's.
        const secondHolder: Holder = sameNote ? 'alice' : 'bob';
        const aliceNote =
          SPENDS[first] || (SPENDS[second] && secondHolder === 'alice')
            ? await arm('alice')
            : undefined;
        const bobNote =
          SPENDS[second] && secondHolder === 'bob'
            ? await arm('bob')
            : undefined;
        const armed = recordsIn(await view()) ?? 0n;
        const firstKey = IS_REGISTRY(first)
          ? registryKey(first, second, 0, sharedKey)
          : undefined;
        const secondKey = IS_REGISTRY(second)
          ? registryKey(second, first, 1, sharedKey)
          : undefined;

        const verdict = await race(
          harness,
          await callFor(first, 'alice', aliceNote, firstKey),
          await callFor(
            second,
            secondHolder,
            secondHolder === 'alice' ? aliceNote : bobNote,
            secondKey,
          ),
        );

        expect(verdict.outcome).toBe(testCase.expected);
        if (verdict.outcome === 'second-rejected') {
          expect(verdict.reason).not.toBe('');
        }

        const state = await view();
        const landed = verdict.outcome === 'both-landed';
        const registered = registryAfter([
          { operation: first, key: firstKey },
          ...(landed ? [{ operation: second, key: secondKey }] : []),
        ]);
        expect(
          KEYS.map((key) => state.Audit__auditTrails.member(key)),
        ).toStrictEqual(
          KEYS.map((key) => registered.some((k) => sameKey(k, key))),
        );
        expect(state.Audit__auditTrails.size()).toBe(BigInt(registered.length));
        if (registered.some((k) => sameKey(k, AUDIT_KEY))) {
          expect(recordsIn(state)).toBe(
            armed + RECORDS[first] + (landed ? RECORDS[second] : 0n),
          );
        }
      });
    }

    it('should not let an in-flight mint commit a note after its key is removed', async () => {
      const verdict = await race(
        harness,
        await callFor('_removeAuditor', 'alice', undefined, AUDIT_KEY),
        await callFor('mint', 'alice', undefined, undefined),
      );

      expect(verdict.outcome).toBe('second-rejected');
      const state = await view();
      expect(state.Core__commitments.firstFree()).toBe(0n);
      expect(state.Audit__auditTrails.member(AUDIT_KEY)).toBe(false);
    });

    // A removal pins nothing: built while the key was absent, it still drops
    // the key an add landed in between.
    it('should let a removal built before an add of its key drop that key', async () => {
      const verdict = await race(
        harness,
        await callFor('_addAuditor', 'alice', undefined, FRESH_KEYS[0]),
        await callFor('_removeAuditor', 'alice', undefined, FRESH_KEYS[0]),
      );

      expect(verdict.outcome).toBe('both-landed');
      expect((await view()).Audit__auditTrails.member(FRESH_KEYS[0])).toBe(
        false,
      );
    });

    // Two pushes built on one snapshot both land and the list keeps both, in
    // landing order, each opening under the audit scalar.
    it('should keep both records when two audited spends of separate notes race', async () => {
      const aliceNote = await arm('alice');
      const bobNote = await arm('bob');

      const verdict = await race(
        harness,
        await callFor('burn', 'alice', aliceNote, undefined),
        await callFor('burn', 'bob', bobNote, undefined),
      );

      expect(verdict.outcome).toBe('both-landed');
      const [bobChange, aliceChange] = [
        ...(await view()).Audit__auditTrails.lookup(AUDIT_KEY),
      ];
      const owners = [bobChange, aliceChange].map((record) => {
        const r = composed.read(record, AUDIT_SCALAR);
        expect(r.value).toBe(NOTE_VALUE - SPEND_VALUE);
        return composed.ownerOf(r.ownerLo, r.ownerHi);
      });
      expect(owners).toStrictEqual([NOTE_KEYS.bob, NOTE_KEYS.alice]);
    });

    it('should let two mints recording to two keys both land', async () => {
      const verdict = await race(
        harness,
        {
          actor: 'admin',
          circuitId: 'mint',
          args: [
            NOTE_KEYS.alice,
            NOTE_VALUE,
            AUDIT_KEY,
            freshSeed(),
            freshSeed(),
          ],
        },
        {
          actor: 'admin',
          circuitId: 'mint',
          args: [
            NOTE_KEYS.bob,
            NOTE_VALUE,
            SPARE_KEY,
            freshSeed(),
            freshSeed(),
          ],
        },
      );

      expect(verdict.outcome).toBe('both-landed');
      const state = await view();
      expect(state.Audit__auditTrails.lookup(AUDIT_KEY).length()).toBe(1n);
      expect(state.Audit__auditTrails.lookup(SPARE_KEY).length()).toBe(1n);
    });
  },
);
