/**
 * What `CrossContractWorld` guarantees by itself, on a stub module.
 *
 * `test:harness` does not depend on the `compile` task, so no compiled artifact
 * is imported here. Real call trees run in the integration specs.
 */

import {
  ChargedState,
  type CircuitContext,
  CompactTypeUnsignedInteger,
  type ContractAddress,
  ContractState,
  dummyContractAddress,
  type PublicAddress,
  QueryContext,
  StateValue,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import {
  type CallTree,
  CrossContractWorld,
  callTo,
  type Deployed,
  type GeneratedModule,
} from '../CrossContractWorld.js';
import { contractCaller, userCaller } from '../caller.js';

const uint8 = new CompactTypeUnsignedInteger(255n, 1);

/** A ledger of one field. */
const ledgerHolding = (value: bigint): ChargedState =>
  new ChargedState(
    StateValue.newArray().arrayPush(
      StateValue.newCell({
        value: uint8.toValue(value),
        alignment: uint8.alignment(),
      }),
    ),
  );

const encoded = (state: ChargedState) => state.state.encode();

const INITIAL = 0n;

const stubModule = {
  Contract: class {
    readonly provableCircuits = {
      caller: async (context: CircuitContext) => ({
        result: context.callContext.currentQueryContext.block.caller,
        context,
      }),
      stored: async (context: CircuitContext) => ({
        result: encoded(context.callContext.currentQueryContext.state),
        context,
      }),
      /** Leaves `value` in this contract and in each of `callees`, as a call to them would. */
      store: async (
        context: CircuitContext,
        value: bigint,
        ...callees: ContractAddress[]
      ) => {
        for (const address of [
          context.callContext.contractAddress,
          ...callees,
        ]) {
          context.queryContexts[address] = new QueryContext(
            ledgerHolding(value),
            address,
          );
        }
        return { result: undefined, context };
      },
    };

    async initialState() {
      const state = new ContractState();
      state.data = ledgerHolding(INITIAL);
      return { currentContractState: state, currentPrivateState: undefined };
    }
  },
  circuitSignatures: {},
} as unknown as GeneratedModule;

const VAULT = 'c7'.repeat(32);
const USER = '3b'.repeat(32);

const deployMany = async (
  world: CrossContractWorld,
  count: number,
): Promise<Deployed[]> => {
  const deployed: Deployed[] = [];
  for (let i = 0; i < count; i++) {
    deployed.push(await world.deploy(stubModule));
  }
  return deployed;
};

/** A tree that made one call to each of `addresses`, in order. */
const treeOf = (...addresses: string[]): CallTree<unknown> =>
  ({
    result: undefined,
    calls: addresses.map((contractAddress, index) => ({
      contractAddress,
      circuitId: `call${index}`,
    })),
  }) as unknown as CallTree<unknown>;

describe.skipIf(isLiveBackend())('CrossContractWorld', () => {
  describe('addresses', () => {
    it('are the same in every world and distinct within one', async () => {
      const expected = ['01', '02', '03'].map((byte) => byte.repeat(32));

      for (const world of [
        new CrossContractWorld(),
        new CrossContractWorld(),
      ]) {
        expect(
          (await deployMany(world, 3)).map(({ address }) => address),
        ).toStrictEqual(expected);
      }
    });

    it('are 32 bytes and never the default address, for every number one byte holds', async () => {
      const deployed = await deployMany(new CrossContractWorld(), 255);
      const addresses = new Set(deployed.map(({ address }) => address));

      expect(addresses.size).toBe(255);
      expect(addresses.has(dummyContractAddress())).toBe(false);
      for (const address of addresses) {
        expect(address).toMatch(/^[0-9a-f]{64}$/);
      }
    });

    it('run out after 255, and a chosen one still deploys', async () => {
      const world = new CrossContractWorld();
      await deployMany(world, 255);
      const chosen = `${'01'.repeat(31)}02`;

      await expect(world.deploy(stubModule)).rejects.toThrow(
        "cross-contract world: no default address is left, pass 'address'",
      );
      await expect(
        world.deploy(stubModule, { address: chosen }),
      ).resolves.toMatchObject({ address: chosen });
    });

    it('skip one a test chose', async () => {
      const world = new CrossContractWorld();
      const chosen = await world.deploy(stubModule, {
        address: '02'.repeat(32),
      });
      const next = await world.deploy(stubModule);

      expect([chosen.address, next.address]).toStrictEqual([
        '02'.repeat(32),
        '03'.repeat(32),
      ]);
    });

    it('cannot be taken twice', async () => {
      const world = new CrossContractWorld();
      const { address } = await world.deploy(stubModule);

      await expect(world.deploy(stubModule, { address })).rejects.toThrow(
        `cross-contract world: address '${address}' is taken`,
      );
    });
  });

  describe('build', () => {
    it('rejects a circuit the contract does not have', async () => {
      const world = new CrossContractWorld();
      const deployed = await world.deploy(stubModule);

      await expect(world.build(deployed, 'notACircuit')).rejects.toThrow(
        `cross-contract world: no provable circuit 'notACircuit' at '${deployed.address}'`,
      );
    });

    it('rejects a contract of another world', async () => {
      const foreign = await new CrossContractWorld().deploy(stubModule);

      await expect(
        new CrossContractWorld().build(foreign, 'anything'),
      ).rejects.toThrow(
        `cross-contract world: no contract at '${foreign.address}'`,
      );
    });

    it('gives the root call the caller it names, and none when it names none', async () => {
      const world = new CrossContractWorld();
      const deployed = await world.deploy(stubModule);
      const callerSeenUnder = async (caller?: PublicAddress) =>
        (await world.build(deployed, 'caller', [], { caller })).result;

      for (const caller of [contractCaller(VAULT), userCaller(USER)]) {
        expect(await callerSeenUnder(caller)).toStrictEqual(caller);
        expect(await callerSeenUnder()).toBeUndefined();
      }
    });

    it('runs against the committed state and commits nothing', async () => {
      const world = new CrossContractWorld();
      const deployed = await world.deploy(stubModule);
      await world.call(deployed, 'store', [5n]);

      const tree = await world.build(deployed, 'store', [9n]);

      expect(
        encoded(tree.context.queryContexts[deployed.address].state),
      ).toStrictEqual(encoded(ledgerHolding(9n)));
      expect(await world.call(deployed, 'stored')).toStrictEqual(
        encoded(ledgerHolding(5n)),
      );
      expect(encoded(deployed.state)).toStrictEqual(encoded(ledgerHolding(5n)));
    });
  });

  describe('commit', () => {
    it('writes the state of every contract in the tree, and of no other', async () => {
      const world = new CrossContractWorld();
      const [root, callee, bystander] = await deployMany(world, 3);

      await world.call(root, 'store', [5n, callee.address]);

      expect(
        [root, callee, bystander].map(({ state }) => encoded(state)),
      ).toStrictEqual([5n, 5n, INITIAL].map((v) => encoded(ledgerHolding(v))));
    });

    it('overwrites a commit made after the tree was built', async () => {
      const world = new CrossContractWorld();
      const deployed = await world.deploy(stubModule);
      const stale = await world.build(deployed, 'store', [5n]);
      await world.call(deployed, 'store', [9n]);

      world.commit(stale);

      expect(encoded(deployed.state)).toStrictEqual(encoded(ledgerHolding(5n)));
    });
  });

  describe('callTo', () => {
    it('returns the single call to a contract', async () => {
      const [first, second] = await deployMany(new CrossContractWorld(), 2);
      const tree = treeOf(first.address, second.address);

      expect(callTo(tree, first)).toBe(tree.calls[0]);
      expect(callTo(tree, second)).toBe(tree.calls[1]);
    });

    it('throws when the tree made no call to it', async () => {
      const [first, second] = await deployMany(new CrossContractWorld(), 2);

      expect(() => callTo(treeOf(first.address), second)).toThrow(
        `cross-contract world: expected one call to '${second.address}', found 0`,
      );
    });

    it('throws when the tree made several calls to it', async () => {
      const [first] = await deployMany(new CrossContractWorld(), 1);

      expect(() => callTo(treeOf(first.address, first.address), first)).toThrow(
        `cross-contract world: expected one call to '${first.address}', found 2`,
      );
    });
  });
});
