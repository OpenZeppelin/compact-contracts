import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { CrossContractWorld } from '#test-utils/c2c/CrossContractWorld.js';
import { contractCaller } from '#test-utils/c2c/caller.js';
import { readContractInfo } from '#test-utils/compiler/contractInfo.js';
import {
  as,
  asContract,
  CONTRACT_TAKING_CALLER,
  circuitsTakingCaller,
  contractAccount,
  type KeyHolder,
  makeKeyUser,
  NOT_A_CONTRACT,
  TOP_LEVEL_CALLERS,
  ZERO_CONTRACT_ACCOUNT,
  ZERO_KEY_ACCOUNT,
} from '../../fixtures/crossContract.js';
import {
  ADMIN,
  ADMIN_CONTRACT,
  DEFAULT_ADMIN_ROLE,
  deployAccessControl,
  GRANTEE,
  guardedBy,
  hasRole,
  MANAGED_BY_MANAGERS,
  MANAGED_ROLE,
  MANAGER_ROLE,
  ROLE,
  STRANGER,
  UNAUTHORIZED,
} from '../../fixtures/dualCallerAccessControl.js';

/**
 * `DualCallerAccessControl` called directly: which caller each entry point
 * admits, by who holds the role. Calls from a contract are in
 * `callTree.spec.ts`.
 */

const INVALID_ACCOUNT = 'AccessControl: invalid account';

const GUARDED_BY_KEY = guardedBy(ADMIN.identifier);
const GUARDED_BY_CONTRACT = guardedBy(contractAccount(ADMIN_CONTRACT));

describe.skipIf(isLiveBackend())('DualCallerAccessControl: composition', () => {
  let world: CrossContractWorld;
  let accessControl: KeyHolder;

  beforeEach(() => {
    world = new CrossContractWorld();
  });

  describe('when a key holds the role', () => {
    beforeEach(async () => {
      accessControl = await deployAccessControl(world);
    });

    it.each(GUARDED_BY_KEY)(
      'admits the key in $circuit',
      async ({ circuit, args, after: { role, account, holds } }) => {
        await world.call(accessControl, circuit, args);

        expect(await hasRole(world, accessControl, role, account)).toBe(holds);
      },
    );

    it.each(
      GUARDED_BY_KEY.flatMap(({ circuit, args }) =>
        TOP_LEVEL_CALLERS.map(([name, caller]) => ({
          circuit,
          args,
          name,
          caller,
        })),
      ),
    )(
      'rejects the key in the entry point for contracts of $circuit under $name',
      async ({ circuit, args, caller }) => {
        await expect(
          world.call(accessControl, asContract(circuit), args, { caller }),
        ).rejects.toThrow(NOT_A_CONTRACT);
      },
    );
  });

  describe('when the constructor grants the admin role to a contract', () => {
    beforeEach(async () => {
      accessControl = await deployAccessControl(
        world,
        contractAccount(ADMIN_CONTRACT),
      );
    });

    it('makes the contract admin', async () => {
      expect(
        await hasRole(
          world,
          accessControl,
          DEFAULT_ADMIN_ROLE,
          contractAccount(ADMIN_CONTRACT),
        ),
      ).toBe(true);
      expect(
        await world.call(
          accessControl,
          'assertOnlyRoleAsContract',
          [DEFAULT_ADMIN_ROLE],
          { caller: contractCaller(ADMIN_CONTRACT) },
        ),
      ).toStrictEqual([]);
    });

    // A renounce checks no role: a key that holds none changes nothing.
    it.each(
      GUARDED_BY_CONTRACT.filter(
        ({ circuit }) => circuit !== 'renounceRole',
      ).flatMap(({ circuit, args }) => [
        { circuit, args, name: 'the deployer', user: ADMIN },
        { circuit, args, name: 'a stranger', user: STRANGER },
      ]),
    )(
      'rejects the key of $name in $circuit',
      async ({ circuit, args, user }) => {
        await expect(
          world.call(accessControl, circuit, args, as(user)),
        ).rejects.toThrow(UNAUTHORIZED);
      },
    );
  });

  describe('when a role has an admin role of its own', () => {
    const MANAGER = makeKeyUser('MANAGER');
    const MANAGER_CONTRACT = 'e1'.repeat(32);
    const grant = [MANAGED_ROLE, GRANTEE.identifier] as const;

    // ADMIN and ADMIN_CONTRACT are default admins and hold no MANAGER_ROLE.
    beforeEach(async () => {
      accessControl = await deployAccessControl(
        world,
        ADMIN.identifier,
        MANAGED_BY_MANAGERS,
      );
      for (const [role, account] of [
        [DEFAULT_ADMIN_ROLE, contractAccount(ADMIN_CONTRACT)],
        [MANAGER_ROLE, MANAGER.identifier],
        [MANAGER_ROLE, contractAccount(MANAGER_CONTRACT)],
      ]) {
        await world.call(accessControl, 'grantRole', [role, account]);
      }
    });

    it.each([
      { kind: 'key', circuit: 'grantRole', options: as(ADMIN) },
      {
        kind: 'contract',
        circuit: 'grantRoleAsContract',
        options: { caller: contractCaller(ADMIN_CONTRACT) },
      },
    ])(
      'rejects in $circuit a default admin $kind that lacks the admin role',
      async ({ circuit, options }) => {
        await world.call(
          accessControl,
          circuit,
          [ROLE, GRANTEE.identifier],
          options,
        );

        await expect(
          world.call(accessControl, circuit, grant, options),
        ).rejects.toThrow(UNAUTHORIZED);
        expect(await hasRole(world, accessControl, ...grant)).toBe(false);
      },
    );

    it.each([
      { kind: 'key', circuit: 'grantRole', options: as(MANAGER) },
      {
        kind: 'contract',
        circuit: 'grantRoleAsContract',
        options: { caller: contractCaller(MANAGER_CONTRACT) },
      },
    ])(
      'admits in $circuit a $kind that holds the admin role',
      async ({ circuit, options }) => {
        await world.call(accessControl, circuit, grant, options);

        expect(await hasRole(world, accessControl, ...grant)).toBe(true);
      },
    );
  });

  it.each([
    ['key', ZERO_KEY_ACCOUNT],
    ['contract', ZERO_CONTRACT_ACCOUNT],
  ])('cannot be deployed with the zero %s as admin', async (_, admin) => {
    await expect(deployAccessControl(world, admin)).rejects.toThrow(
      INVALID_ACCOUNT,
    );
  });

  describe('the published surface', () => {
    const info = readContractInfo('integration/DualCallerAccessControl');

    it('has both entry points of every guarded circuit and the read of a role', () => {
      expect(info.circuits.map(({ name }) => name).sort()).toStrictEqual([
        'assertOnlyRole',
        'assertOnlyRoleAsContract',
        'grantRole',
        'grantRoleAsContract',
        'hasRole',
        'renounceRole',
        'renounceRoleAsContract',
        'revokeRole',
        'revokeRoleAsContract',
      ]);
    });

    it('takes no Caller as a parameter', () => {
      expect(circuitsTakingCaller(CONTRACT_TAKING_CALLER)).toStrictEqual([
        'open',
      ]);
      expect(circuitsTakingCaller(info)).toStrictEqual([]);
    });

    it.each(GUARDED_BY_KEY)(
      'takes the same parameters in both entry points of $circuit',
      ({ circuit, args }) => {
        const parametersOf = (name: string) =>
          info.circuits.find((entry) => entry.name === name)?.arguments;

        expect(parametersOf(circuit)).toHaveLength(args.length);
        expect(parametersOf(asContract(circuit))).toStrictEqual(
          parametersOf(circuit),
        );
      },
    );
  });
});
