import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  CrossContractWorld,
  Deployed,
} from '#test-utils/c2c/CrossContractWorld.js';
import {
  contractAccount,
  type KeyHolder,
  NO_SECRET_KEY_IN_CALLEE,
} from '../../fixtures/crossContract.js';
import {
  ADMIN_CONTRACT,
  DEFAULT_ADMIN_ROLE,
  deployManagedByContract,
  deployRoleHolder,
  GRANTEE,
  hasRole,
  ROLE,
  UNAUTHORIZED,
} from '../../fixtures/dualCallerAccessControl.js';

/** `DualCallerAccessControl` called by another contract, through real call trees. */
describe.skipIf(isLiveBackend())('DualCallerAccessControl: call tree', () => {
  let world: CrossContractWorld;
  let accessControl: KeyHolder;
  let adminContract: Deployed<undefined>;
  /** Holds ROLE and no other role. */
  let roleHolder: Deployed<undefined>;

  beforeEach(async () => {
    ({ world, accessControl, adminContract } = await deployManagedByContract());
    roleHolder = await deployRoleHolder(world, accessControl.address);
    await world.call(adminContract, 'callGrantRoleAsContract', [
      ROLE,
      contractAccount(roleHolder.address),
    ]);
  });

  it('admits a contract for the role it holds and rejects it for another', async () => {
    expect(
      await world.call(roleHolder, 'callAssertOnlyRoleAsContract', [ROLE]),
    ).toStrictEqual([]);

    await expect(
      world.call(roleHolder, 'callAssertOnlyRoleAsContract', [
        DEFAULT_ADMIN_ROLE,
      ]),
    ).rejects.toThrow(UNAUTHORIZED);
  });

  it('rejects a contract that holds no role', async () => {
    const other = await deployRoleHolder(world, accessControl.address);

    await expect(
      world.call(other, 'callAssertOnlyRoleAsContract', [ROLE]),
    ).rejects.toThrow(UNAUTHORIZED);
  });

  it('lets a contract admin grant a role and revoke it', async () => {
    const granteeHasRole = () =>
      hasRole(world, accessControl, ROLE, GRANTEE.identifier);

    await world.call(adminContract, 'callGrantRoleAsContract', [
      ROLE,
      GRANTEE.identifier,
    ]);
    expect(await granteeHasRole()).toBe(true);

    await world.call(adminContract, 'callRevokeRoleAsContract', [
      ROLE,
      GRANTEE.identifier,
    ]);
    expect(await granteeHasRole()).toBe(false);
  });

  it.each([
    ['callGrantRoleAsContract', ROLE, GRANTEE.identifier, false],
    [
      'callRevokeRoleAsContract',
      DEFAULT_ADMIN_ROLE,
      contractAccount(ADMIN_CONTRACT),
      true,
    ],
  ])(
    'rejects a contract without the admin role in %s',
    async (forwarder, role, account, holds) => {
      await expect(
        world.call(roleHolder, forwarder, [role, account]),
      ).rejects.toThrow(UNAUTHORIZED);
      expect(await hasRole(world, accessControl, role, account)).toBe(holds);
    },
  );

  it('lets a contract renounce its own role', async () => {
    await world.call(roleHolder, 'callRenounceRoleAsContract', [ROLE]);

    expect(
      await hasRole(
        world,
        accessControl,
        ROLE,
        contractAccount(roleHolder.address),
      ),
    ).toBe(false);
    await expect(
      world.call(roleHolder, 'callAssertOnlyRoleAsContract', [ROLE]),
    ).rejects.toThrow(UNAUTHORIZED);
  });

  it('fails on the witness when a contract calls the entry point for keys', async () => {
    await expect(
      world.call(roleHolder, 'callAssertOnlyRole', [ROLE]),
    ).rejects.toThrow(NO_SECRET_KEY_IN_CALLEE);
  });
});
