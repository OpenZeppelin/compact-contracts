/**
 * Concurrency claims for `ShieldedAccessControl`.
 *
 * Every case builds two calls against one snapshot, lands the first, then
 * applies the second. See `#test-utils/concurrency/types.ts` for why that
 * reproduces a real conflict deterministically.
 *
 * A revocation pins "the nullifier is not in `_roleCommitmentNullifiers`", so
 * two revocations of one nullifier conflict.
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

/** The runtime's rejection of a `member` read built as false, replayed as true. */
const PINNED_READ_DIVERGED =
  'mismatch between expected (<[-]: b1>) and actual (<[01]: b1>) read';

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
    for (const [role, commitment] of [
      [DEFAULT_ADMIN_ROLE, ALICE_COMMITMENT],
      [DEFAULT_ADMIN_ROLE, BOB_COMMITMENT],
      [ROLE, HOLDER_COMMITMENT],
    ]) {
      await harness.apply({
        actor: 'alice',
        circuitId: '_grantRole',
        args: [role, commitment],
      });
    }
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
});
