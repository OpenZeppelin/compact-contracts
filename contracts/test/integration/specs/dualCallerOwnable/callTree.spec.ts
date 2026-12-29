import type { ContractAddress } from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CrossContractWorld,
  callTo,
  type Deployed,
} from '#test-utils/c2c/CrossContractWorld.js';
import * as OwnerContractCaller from '../../../../artifacts/integration/OwnerContractCaller/contract/index.js';
import {
  as,
  contractAccount,
  contractRef,
  type KeyHolder,
  NO_SECRET_KEY_IN_CALLEE,
  pinnedReads,
  readCaller,
  STRANGER_CONTRACT,
  ZERO_KEY_ACCOUNT,
} from '../../fixtures/crossContract.js';
import {
  deployOwnable,
  deployOwnedByContract,
  deployOwnerContract,
  NEW_OWNER,
  NOT_OWNER,
  OWNER,
  ownerOf,
} from '../../fixtures/dualCallerOwnable.js';

/** `DualCallerOwnable` called by another contract, through real call trees. */
describe.skipIf(isLiveBackend())('DualCallerOwnable: call tree', () => {
  let world: CrossContractWorld;
  let ownable: KeyHolder;
  let ownerContract: Deployed<undefined>;

  const assertThrough = (caller: Deployed<undefined>) =>
    world.call(caller, 'callAssertOnlyOwnerAsContract');

  describe('when a key owns the contract', () => {
    beforeEach(async () => {
      world = new CrossContractWorld();
      ownable = await deployOwnable(world);
      ownerContract = await deployOwnerContract(world, ownable.address);
    });

    it('admits a contract from the moment it receives ownership until it transfers it away', async () => {
      await expect(assertThrough(ownerContract)).rejects.toThrow(NOT_OWNER);

      await world.call(ownable, 'transferOwnership', [
        contractAccount(ownerContract.address),
      ]);
      expect(await assertThrough(ownerContract)).toStrictEqual([]);

      const next = contractAccount(STRANGER_CONTRACT);
      await world.call(ownerContract, 'callTransferOwnershipAsContract', [
        next,
      ]);
      expect(await ownerOf(world, ownable)).toStrictEqual(next);
      await expect(assertThrough(ownerContract)).rejects.toThrow(NOT_OWNER);
    });

    it('rejects a contract whose address has the bytes of the owner key account', async () => {
      const twin = await deployOwnerContract(
        world,
        ownable.address,
        Buffer.from(OWNER.identifier.left).toString('hex'),
      );

      await expect(assertThrough(twin)).rejects.toThrow(NOT_OWNER);
      expect(await world.call(ownable, 'assertOnlyOwner')).toStrictEqual([]);
    });
  });

  describe('when a contract owns the contract', () => {
    beforeEach(async () => {
      ({ world, ownable, ownerContract } = await deployOwnedByContract());
    });

    it('rejects another contract', async () => {
      const other = await deployOwnerContract(world, ownable.address);

      await expect(assertThrough(other)).rejects.toThrow(NOT_OWNER);
      expect(await assertThrough(ownerContract)).toStrictEqual([]);
    });

    it('lets the owner contract hand ownership back to a key', async () => {
      await world.call(ownerContract, 'callTransferOwnershipAsContract', [
        NEW_OWNER.identifier,
      ]);

      expect(await ownerOf(world, ownable)).toStrictEqual(NEW_OWNER.identifier);
      expect(
        await world.call(ownable, 'assertOnlyOwner', [], as(NEW_OWNER)),
      ).toStrictEqual([]);
      await expect(assertThrough(ownerContract)).rejects.toThrow(NOT_OWNER);
    });

    it('lets the owner contract renounce, and then admits nobody who owned it', async () => {
      await world.call(ownerContract, 'callRenounceOwnershipAsContract');

      expect(await ownerOf(world, ownable)).toStrictEqual(ZERO_KEY_ACCOUNT);
      await expect(assertThrough(ownerContract)).rejects.toThrow(NOT_OWNER);
      await expect(world.call(ownable, 'assertOnlyOwner')).rejects.toThrow(
        NOT_OWNER,
      );
    });

    it('fails on the witness when the owner contract calls the entry point for keys', async () => {
      await expect(
        world.call(ownerContract, 'callAssertOnlyOwner'),
      ).rejects.toThrow(NO_SECRET_KEY_IN_CALLEE);
    });
  });

  describe('through two contracts', () => {
    const MIDDLE = 'b1'.repeat(32);
    const ROOT = 'b2'.repeat(32);

    /** The tree ROOT to MIDDLE to the contract `owner` owns. */
    const relay = async (owner: ContractAddress) => {
      world = new CrossContractWorld();
      ownable = await deployOwnable(world, { contractOwner: owner });
      await deployOwnerContract(world, ownable.address, MIDDLE);
      const root = await world.deploy(OwnerContractCaller, {
        address: ROOT,
        args: [contractRef(MIDDLE)],
      });
      return world.build(root, 'relayAssertOnlyOwnerAsContract');
    };

    it('admits the contract that makes the call', async () => {
      const tree = await relay(MIDDLE);

      expect(tree.calls.map((call) => call.contractAddress)).toStrictEqual([
        ownable.address,
        MIDDLE,
        ROOT,
      ]);
      expect(pinnedReads(callTo(tree, ownable)).slice(0, 2)).toStrictEqual(
        readCaller(MIDDLE),
      );
    });

    it('rejects the contract the user calls, also as the owner', async () => {
      await expect(relay(ROOT)).rejects.toThrow(NOT_OWNER);
    });
  });
});
