/**
 * Concurrency claims for `ShieldedAccessControl`.
 *
 * Every case builds two calls against one snapshot, lands the first, then
 * applies the second. See `#test-utils/concurrency/types.ts` for why that
 * reproduces a real conflict deterministically.
 *
 * A revocation pins "the nullifier is not in `_roleCommitmentNullifiers`", so
 * two revocations of one nullifier conflict. A role-gated revocation also pins
 * the `_operatorRoles` root, the caller's own nullifier and the role's admin.
 *
 * A `both-landed` verdict here means no pinned read diverges. The node also
 * holds a call to the gas it declared, which only the live case in
 * `ShieldedAccessControl.test.ts` checks.
 */

import type { ChargedState } from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { createConcurrencyHarness } from '#test-utils/concurrency/backend.js';
import {
  createParties,
  labelledSecret,
} from '#test-utils/concurrency/parties.js';
import { race } from '#test-utils/concurrency/race.js';
import type {
  Call,
  ConcurrencyHarness,
} from '#test-utils/concurrency/types.js';
import {
  type Caller,
  ledger,
  Contract as MockShieldedAccessControl,
  pureCircuits,
} from '../../../artifacts/access/test/mocks/MockShieldedAccessControl/contract/index.js';
import {
  type ShieldedAccessControlPrivateState,
  ShieldedAccessControlWitnesses,
} from './witnesses/ShieldedAccessControlWitnesses.js';

type Ledger = ReturnType<typeof ledger>;

const INSTANCE_SALT = labelledSecret('INSTANCE_SALT');
const BLINDING = labelledSecret('BLINDING');
const DEFAULT_ADMIN_ROLE = new Uint8Array(32);
const ROLE = labelledSecret('ROLE');

const keyCaller = (label: string): [Caller, Uint8Array] => {
  const account = labelledSecret(label);
  return [
    {
      identifier: {
        is_left: true,
        left: account,
        right: { bytes: new Uint8Array(32) },
      },
    },
    pureCircuits.computeAccountCommitment(account, BLINDING),
  ];
};

const [ALICE, ALICE_COMMITMENT] = keyCaller('ALICE');
const [BOB, BOB_COMMITMENT] = keyCaller('BOB');
const [, HOLDER_COMMITMENT] = keyCaller('HOLDER');
const [, OTHER_HOLDER_COMMITMENT] = keyCaller('OTHER_HOLDER');
const [, NEWCOMER_COMMITMENT] = keyCaller('NEWCOMER');
const OTHER_ROLE = labelledSecret('OTHER_ROLE');

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** The runtime's rejection of a `member` read built as false, replayed as true. */
const PINNED_READ_DIVERGED =
  'mismatch between expected (<[-]: b1>) and actual (<[01]: b1>) read';

/** The runtime's rejection of a `checkRoot` built as true, replayed as false. */
const ROOT_CHECK_DIVERGED =
  'mismatch between expected (<[01]: b1>) and actual (<[-]: b1>) read';

describe.skipIf(isLiveBackend())('ShieldedAccessControl: concurrency', () => {
  let harness: ConcurrencyHarness;

  const view = async (): Promise<Ledger> =>
    ledger((await harness.snapshot()) as ChargedState);

  const revokeByNullifier = (
    actor: string,
    caller: Caller,
    roleNullifier: Uint8Array,
  ): Call => ({
    actor,
    circuitId: 'revokeRoleByNullifier',
    args: [caller, roleNullifier, BLINDING],
  });

  const grant = (role: Uint8Array, commitment: Uint8Array): Call => ({
    actor: 'alice',
    circuitId: '_grantRole',
    args: [role, commitment],
  });

  const grantedNullifiers = async (): Promise<Uint8Array[]> =>
    [...(await view()).ShieldedAccessControl__grantedRoleNullifiers].map(
      ([roleNullifier]) => roleNullifier,
    );

  /** Grants a new pairing and returns the nullifier the grant published. */
  const grantNew = async (
    role: Uint8Array,
    commitment: Uint8Array,
  ): Promise<Uint8Array> => {
    const known = new Set((await grantedNullifiers()).map(hex));
    await harness.apply(grant(role, commitment));
    const added = (await grantedNullifiers()).filter(
      (roleNullifier) => !known.has(hex(roleNullifier)),
    );
    expect(added).toHaveLength(1);
    return added[0];
  };

  const isRevoked = async (roleNullifier: Uint8Array): Promise<boolean> =>
    (await view()).ShieldedAccessControl__roleCommitmentNullifiers.member(
      roleNullifier,
    );

  let bobAdminNullifier: Uint8Array;
  let holderNullifier: Uint8Array;

  beforeEach(async () => {
    harness = await createConcurrencyHarness({
      contracts: createParties<
        ShieldedAccessControlPrivateState,
        MockShieldedAccessControl<ShieldedAccessControlPrivateState>
      >(['alice', 'bob'], {
        wallet: () => ({}),
        contract: () =>
          new MockShieldedAccessControl<ShieldedAccessControlPrivateState>(
            ShieldedAccessControlWitnesses<Ledger>(),
          ),
      }).contracts,
      privateState: {},
      constructorArgs: [INSTANCE_SALT, true],
    });
    await grantNew(DEFAULT_ADMIN_ROLE, ALICE_COMMITMENT);
    bobAdminNullifier = await grantNew(DEFAULT_ADMIN_ROLE, BOB_COMMITMENT);
    holderNullifier = await grantNew(ROLE, HOLDER_COMMITMENT);
  });

  it('should not let a revocation by nullifier land after another of the same nullifier', async () => {
    const [[roleNullifier]] = [
      ...(await view()).ShieldedAccessControl__grantedRoleNullifiers,
    ].filter(([, role]) => Buffer.from(role).equals(ROLE));

    const verdict = await race(
      harness,
      revokeByNullifier('alice', ALICE, roleNullifier),
      revokeByNullifier('bob', BOB, roleNullifier),
    );

    expect(verdict).toStrictEqual({
      outcome: 'second-rejected',
      reason: PINNED_READ_DIVERGED,
    });
    const state = await view();
    expect(
      state.ShieldedAccessControl__roleCommitmentNullifiers.member(
        roleNullifier,
      ),
    ).toBe(true);
    expect(state.ShieldedAccessControl__roleCommitmentNullifiers.size()).toBe(
      1n,
    );
  });

  it('should not let a revocation by nullifier land after a new grant of any role', async () => {
    const verdict = await race(
      harness,
      grant(OTHER_ROLE, NEWCOMER_COMMITMENT),
      revokeByNullifier('bob', BOB, holderNullifier),
    );

    expect(verdict).toStrictEqual({
      outcome: 'second-rejected',
      reason: ROOT_CHECK_DIVERGED,
    });
    expect(await isRevoked(holderNullifier)).toBe(false);
  });

  it('should diverge no read of a revocation by nullifier after a re-grant of an active pairing', async () => {
    const verdict = await race(
      harness,
      grant(DEFAULT_ADMIN_ROLE, ALICE_COMMITMENT),
      revokeByNullifier('bob', BOB, holderNullifier),
    );

    expect(verdict).toStrictEqual({ outcome: 'both-landed' });
    expect(await isRevoked(holderNullifier)).toBe(true);
  });

  it.each<[string, () => Call]>([
    [
      'revokeRoleByNullifier',
      () => revokeByNullifier('alice', ALICE, bobAdminNullifier),
    ],
    [
      'revokeRole',
      () => ({
        actor: 'alice',
        circuitId: 'revokeRole',
        args: [ALICE, DEFAULT_ADMIN_ROLE, BOB_COMMITMENT, BLINDING],
      }),
    ],
    [
      'renounceRole',
      () => ({
        actor: 'bob',
        circuitId: 'renounceRole',
        args: [BOB, DEFAULT_ADMIN_ROLE, BOB_COMMITMENT, BLINDING],
      }),
    ],
  ])(
    'should not let a revocation by nullifier land after %s removes the caller',
    async (_circuit, removeBob) => {
      const verdict = await race(
        harness,
        removeBob(),
        revokeByNullifier('bob', BOB, holderNullifier),
      );

      expect(verdict).toStrictEqual({
        outcome: 'second-rejected',
        reason: PINNED_READ_DIVERGED,
      });
      expect(await isRevoked(holderNullifier)).toBe(false);
    },
  );

  it('should not let a revocation by nullifier land after the admin of its role changes', async () => {
    const verdict = await race(
      harness,
      { actor: 'alice', circuitId: '_setRoleAdmin', args: [ROLE, OTHER_ROLE] },
      revokeByNullifier('bob', BOB, holderNullifier),
    );

    expect(verdict).toStrictEqual({
      outcome: 'second-rejected',
      reason: PINNED_READ_DIVERGED,
    });
    expect(await isRevoked(holderNullifier)).toBe(false);
  });

  it.each<[string, string, Caller]>([
    ['one admin', 'alice', ALICE],
    ['two admins', 'bob', BOB],
  ])(
    'should diverge no read between revocations of different nullifiers by %s',
    async (_who, actor, caller) => {
      const otherHolderNullifier = await grantNew(
        ROLE,
        OTHER_HOLDER_COMMITMENT,
      );

      const verdict = await race(
        harness,
        revokeByNullifier('alice', ALICE, holderNullifier),
        revokeByNullifier(actor, caller, otherHolderNullifier),
      );

      expect(verdict).toStrictEqual({ outcome: 'both-landed' });
      expect(await isRevoked(holderNullifier)).toBe(true);
      expect(await isRevoked(otherHolderNullifier)).toBe(true);
    },
  );

  describe('_revokeRoleByNullifier', () => {
    const revokeUngated = (roleNullifier: Uint8Array): Call => ({
      actor: 'bob',
      circuitId: '_revokeRoleByNullifier',
      args: [roleNullifier],
    });

    it('should diverge no read after a new grant of any role', async () => {
      const verdict = await race(
        harness,
        grant(OTHER_ROLE, NEWCOMER_COMMITMENT),
        revokeUngated(holderNullifier),
      );

      expect(verdict).toStrictEqual({ outcome: 'both-landed' });
      expect(await isRevoked(holderNullifier)).toBe(true);
    });

    it('should not land after another revocation of the same nullifier', async () => {
      const verdict = await race(
        harness,
        revokeByNullifier('alice', ALICE, holderNullifier),
        revokeUngated(holderNullifier),
      );

      expect(verdict).toStrictEqual({
        outcome: 'second-rejected',
        reason: PINNED_READ_DIVERGED,
      });
    });
  });
});
