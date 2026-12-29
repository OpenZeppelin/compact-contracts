import type { ContractAddress } from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CrossContractWorld,
  callTo,
} from '#test-utils/c2c/CrossContractWorld.js';
import { contractCaller } from '#test-utils/c2c/caller.js';
import { readContractInfo } from '#test-utils/compiler/contractInfo.js';
import {
  as,
  asContract,
  CONTRACT_TAKING_CALLER,
  callersOtherThan,
  circuitsTakingCaller,
  contractAccount,
  type KeyHolder,
  MISMATCH,
  NOT_A_CONTRACT,
  replay,
  STRANGER_CONTRACT,
  TOP_LEVEL_CALLERS,
  ZERO_CALLER,
  ZERO_CONTRACT_ACCOUNT,
  ZERO_CONTRACT_ADDRESS,
  ZERO_KEY_ACCOUNT,
} from '../../fixtures/crossContract.js';
import {
  deployOwnable,
  GUARDED,
  NEW_OWNER,
  NOT_OWNER,
  OWNER,
  OWNER_CONTRACT,
  ownerOf,
  STRANGER,
} from '../../fixtures/dualCallerOwnable.js';

/**
 * `DualCallerOwnable` called directly: which caller each entry point admits,
 * by who owns the contract. Calls from a contract are in `callTree.spec.ts`.
 */

/** Every guarded circuit against every way to call one without being a contract. */
const GUARDED_AT_TOP_LEVEL = GUARDED.flatMap(({ circuit, args }) =>
  TOP_LEVEL_CALLERS.map(([name, caller]) => ({ circuit, args, name, caller })),
);

describe.skipIf(isLiveBackend())('DualCallerOwnable: composition', () => {
  let world: CrossContractWorld;
  let ownable: KeyHolder;

  beforeEach(() => {
    world = new CrossContractWorld();
  });

  /** Calls the entry point for contracts of `circuit` as the contract `caller`. */
  const callAsContract = (
    circuit: string,
    args: readonly unknown[],
    caller: ContractAddress,
  ) =>
    world.call(ownable, asContract(circuit), args, {
      caller: contractCaller(caller),
    });

  describe('when a key owns the contract', () => {
    beforeEach(async () => {
      ownable = await deployOwnable(world);
    });

    it.each([
      ['assertOnlyOwner', [], OWNER.identifier],
      ['transferOwnership', [NEW_OWNER.identifier], NEW_OWNER.identifier],
      ['renounceOwnership', [], ZERO_KEY_ACCOUNT],
    ])('admits the owner key in %s', async (circuit, args, ownerAfter) => {
      await world.call(ownable, circuit, args);

      expect(await ownerOf(world, ownable)).toStrictEqual(ownerAfter);
    });

    it.each(GUARDED_AT_TOP_LEVEL)(
      'rejects the owner key in the entry point for contracts of $circuit under $name',
      async ({ circuit, args, caller }) => {
        await expect(
          world.call(ownable, asContract(circuit), args, { caller }),
        ).rejects.toThrow(NOT_A_CONTRACT);
      },
    );
  });

  describe('when the constructor sets a contract owner', () => {
    beforeEach(async () => {
      ownable = await deployOwnable(world, { contractOwner: OWNER_CONTRACT });
    });

    it('stores the contract and admits it', async () => {
      expect(await ownerOf(world, ownable)).toStrictEqual(
        contractAccount(OWNER_CONTRACT),
      );
      expect(
        await callAsContract('assertOnlyOwner', [], OWNER_CONTRACT),
      ).toStrictEqual([]);
    });

    it.each(
      GUARDED.flatMap((guarded) => [
        { ...guarded, name: 'the initial owner', user: OWNER },
        { ...guarded, name: 'a stranger', user: STRANGER },
      ]),
    )(
      'rejects the key of $name in $circuit',
      async ({ circuit, args, user }) => {
        await expect(
          world.call(ownable, circuit, args, as(user)),
        ).rejects.toThrow(NOT_OWNER);
      },
    );
  });

  describe('when the contract owns itself', () => {
    const SELF = '5e'.repeat(32);

    beforeEach(async () => {
      ownable = await deployOwnable(world, {
        address: SELF,
        contractOwner: SELF,
      });
    });

    it.each(GUARDED)(
      'rejects the initial key in $circuit',
      async ({ circuit, args }) => {
        await expect(world.call(ownable, circuit, args)).rejects.toThrow(
          NOT_OWNER,
        );
      },
    );

    it.each(GUARDED_AT_TOP_LEVEL)(
      'rejects $name in the entry point for contracts of $circuit',
      async ({ circuit, args, caller }) => {
        await expect(
          world.call(ownable, asContract(circuit), args, { caller }),
        ).rejects.toThrow(NOT_A_CONTRACT);
      },
    );

    it.each(GUARDED)(
      'rejects another contract in the entry point for contracts of $circuit',
      async ({ circuit, args }) => {
        await expect(
          callAsContract(circuit, args, STRANGER_CONTRACT),
        ).rejects.toThrow(NOT_OWNER);
      },
    );

    it.each(GUARDED)(
      'replays $circuit built with its own address as the caller under that caller only',
      async ({ circuit, args }) => {
        const forged = await world.build(ownable, asContract(circuit), args, {
          caller: contractCaller(SELF),
        });
        const call = callTo(forged, ownable);

        expect(() =>
          replay(call, ownable.state, contractCaller(SELF)),
        ).not.toThrow();
        for (const [name, caller] of callersOtherThan(SELF)) {
          expect(() => replay(call, ownable.state, caller), name).toThrow(
            MISMATCH,
          );
        }
      },
    );
  });

  describe('when the constructor sets the zero contract as owner', () => {
    beforeEach(async () => {
      ownable = await deployOwnable(world, {
        contractOwner: ZERO_CONTRACT_ADDRESS,
      });
    });

    it('stores the zero contract', async () => {
      expect(await ownerOf(world, ownable)).toStrictEqual(
        ZERO_CONTRACT_ACCOUNT,
      );
    });

    it.each(GUARDED)('admits nobody in $circuit', async ({ circuit, args }) => {
      await expect(world.call(ownable, circuit, args)).rejects.toThrow(
        NOT_OWNER,
      );
      await expect(
        callAsContract(circuit, args, STRANGER_CONTRACT),
      ).rejects.toThrow(NOT_OWNER);
      await expect(
        callAsContract(circuit, args, ZERO_CONTRACT_ADDRESS),
      ).rejects.toThrow(ZERO_CALLER);
    });
  });

  describe('the published surface', () => {
    const info = readContractInfo('integration/DualCallerOwnable');

    it('has both entry points of every guarded circuit and the read of the owner', () => {
      expect(info.circuits.map(({ name }) => name).sort()).toStrictEqual([
        'assertOnlyOwner',
        'assertOnlyOwnerAsContract',
        'owner',
        'renounceOwnership',
        'renounceOwnershipAsContract',
        'transferOwnership',
        'transferOwnershipAsContract',
      ]);
    });

    it('takes no Caller as a parameter', () => {
      expect(circuitsTakingCaller(CONTRACT_TAKING_CALLER)).toStrictEqual([
        'open',
      ]);
      expect(circuitsTakingCaller(info)).toStrictEqual([]);
    });

    it.each(GUARDED)(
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
