/**
 * Deploys several contracts in memory and runs calls between them.
 *
 * It drives the generated contracts directly: `compact-simulator` has no public
 * way to set a caller or to resolve a callee.
 *
 * TODO: remove once compact-simulator can set the caller and resolve
 * cross-contract calls.
 *
 * SCOPE. Circuits run, nothing is proved and no node checks the result. A test
 * picks the root call's caller with {@link CallOptions.caller}, also one that no
 * transaction could present. Guard every `describe` that uses this with
 * `describe.skipIf(isLiveBackend())`.
 *
 * Runs repeat: addresses, the block hash and the block time of a call are fixed.
 */

import {
  type CallProofData,
  type ChargedState,
  type CircuitContext,
  type CircuitId,
  type ConstructorContext,
  type ConstructorResult,
  type ContractAddress,
  type ContractInstance,
  type CrossContractInputs,
  createCircuitContext,
  createConstructorContext,
  type Module,
  type PublicAddress,
} from '@midnightntwrk/compact-runtime-v1';
import { setCaller } from './caller.js';
import { dryExpectedVk, dryKeyedState } from './dryVerifierKeys.js';

const COIN_PUBLIC_KEY = '0'.repeat(64);
const PARENT_BLOCK_HASH = '0'.repeat(64);
const BLOCK_TIME = 0;

/** A generated contract, as the world deploys it. */
type DeployableInstance = ContractInstance & {
  initialState(
    context: ConstructorContext,
    ...args: any[]
  ): Promise<ConstructorResult>;
};

/**
 * The namespace of a generated `contract/index.js`: `import * as Mock from …`.
 * Its `expectedVk` is unused, see `dryVerifierKeys.ts`.
 */
export type GeneratedModule = Omit<Module, 'Contract' | 'expectedVk'> & {
  readonly Contract: new (witnesses: any) => DeployableInstance;
};

/** What {@link CrossContractWorld.deploy} takes besides the module. */
export interface DeployOptions<P> {
  /** Omitted means the contract declares none. */
  readonly witnesses?: unknown;
  readonly privateState?: P;
  /** Constructor arguments. */
  readonly args?: readonly unknown[];
  /**
   * For two contracts that must know each other at deployment. Omitted means
   * the next free address.
   */
  readonly address?: ContractAddress;
}

/** A contract in the world, as of the last commit. */
export interface Deployed<P = unknown> {
  readonly address: ContractAddress;
  readonly module: GeneratedModule;
  /** Handed to every call to this contract that names no other. */
  readonly privateState: P;
  /** The ledger as last committed. */
  readonly state: ChargedState;
}

/** What a root call takes besides the circuit and its arguments. */
export interface CallOptions<P> {
  /** Caller of the root call. Omitted means none. */
  readonly caller?: PublicAddress;
  /** Private state for this call only, to act as another user. */
  readonly privateState?: P;
}

/** A root call and every call it made, built and not yet committed. */
export interface CallTree<R> {
  readonly result: R;
  /** Depth-first: callees first, the root call last. */
  readonly calls: readonly CallProofData[];
  readonly context: CircuitContext;
}

/** What the world keeps per contract. Specs see it as {@link Deployed}. */
interface Entry {
  readonly address: ContractAddress;
  readonly module: GeneratedModule;
  readonly privateState: unknown;
  readonly instance: DeployableInstance;
  state: ChargedState;
}

const provableCircuits = (module: GeneratedModule): CircuitId[] =>
  Object.entries(module.circuitSignatures)
    .filter(([, signature]) => signature.provable)
    .map(([circuitId]) => circuitId);

/** Contracts deployed in memory, each at its own address. */
export class CrossContractWorld {
  private readonly entries = new Map<ContractAddress, Entry>();

  private readonly crossContract: CrossContractInputs = {
    stateProvider: {
      getContractState: async (_blockHash, address) => {
        const entry = this.entries.get(address);
        return (
          entry &&
          dryKeyedState(address, entry.state, provableCircuits(entry.module))
        );
      },
    },
    moduleProvider: {
      resolve: (address) => {
        const entry = this.entries.get(address);
        return (
          entry &&
          (async () => ({
            ...entry.module,
            expectedVk: dryExpectedVk(address, provableCircuits(entry.module)),
          }))
        );
      },
    },
  };

  /** Runs the constructor of `module` and adds the contract to the world. */
  async deploy<P>(
    module: GeneratedModule,
    options: DeployOptions<P> = {},
  ): Promise<Deployed<P>> {
    const address = options.address ?? this.nextAddress();
    if (this.entries.has(address)) {
      throw new Error(`cross-contract world: address '${address}' is taken`);
    }
    const instance = new module.Contract(options.witnesses ?? {});
    const { currentContractState, currentPrivateState } =
      await instance.initialState(
        createConstructorContext(options.privateState, COIN_PUBLIC_KEY),
        ...(options.args ?? []),
      );
    const entry: Entry = {
      address,
      module,
      instance,
      privateState: currentPrivateState,
      state: currentContractState.data,
    };
    this.entries.set(address, entry);
    return entry as Deployed<P>;
  }

  /**
   * Runs the tree against the committed state without committing it. Rejects
   * if any circuit in the tree does.
   */
  async build<R = unknown, P = unknown>(
    target: Deployed<P>,
    circuitId: CircuitId,
    args: readonly unknown[] = [],
    options: CallOptions<P> = {},
  ): Promise<CallTree<R>> {
    const { address, instance, state, privateState } = this.entryAt(
      target.address,
    );
    const circuit = instance.provableCircuits[circuitId];
    if (circuit === undefined) {
      throw new Error(
        `cross-contract world: no provable circuit '${circuitId}' at '${address}'`,
      );
    }
    const context = createCircuitContext({
      circuitId,
      contractAddress: address,
      coinPublicKeyOrZswapState: COIN_PUBLIC_KEY,
      contractState: state,
      privateState: options.privateState ?? privateState,
      time: BLOCK_TIME,
      parentBlockHash: PARENT_BLOCK_HASH,
      crossContract: this.crossContract,
    });
    setCaller(context.callContext.currentQueryContext, options.caller);
    const results = await circuit(context, ...args);
    return {
      result: results.result as R,
      calls: results.context.callProofDataTrace,
      context: results.context,
    };
  }

  /**
   * Writes the final ledger state of every contract in the tree. It overwrites:
   * a tree built before another commit loses that commit. To land a stale call
   * the way a node does, use `replayTranscript`.
   */
  commit(tree: CallTree<unknown>): void {
    for (const [address, { state }] of Object.entries(
      tree.context.queryContexts,
    )) {
      this.entryAt(address).state = state;
    }
  }

  /** `build`, then `commit`. A failed call commits nothing. */
  async call<R = unknown, P = unknown>(
    target: Deployed<P>,
    circuitId: CircuitId,
    args: readonly unknown[] = [],
    options: CallOptions<P> = {},
  ): Promise<R> {
    const tree = await this.build<R, P>(target, circuitId, args, options);
    this.commit(tree);
    return tree.result;
  }

  private entryAt(address: ContractAddress): Entry {
    const entry = this.entries.get(address);
    if (entry === undefined) {
      throw new Error(`cross-contract world: no contract at '${address}'`);
    }
    return entry;
  }

  /** One byte repeated, from 1: the runtime refuses the all-zero address. */
  private nextAddress(): ContractAddress {
    let byte = this.entries.size + 1;
    while (this.entries.has(repeatedByte(byte))) {
      byte += 1;
    }
    if (byte > 0xff) {
      throw new Error(
        "cross-contract world: no default address is left, pass 'address'",
      );
    }
    return repeatedByte(byte);
  }
}

const repeatedByte = (byte: number): ContractAddress =>
  byte.toString(16).padStart(2, '0').repeat(32);

/** The single call `tree` made to `target`. Throws on none or several. */
export function callTo(
  tree: CallTree<unknown>,
  target: Deployed,
): CallProofData {
  const calls = tree.calls.filter(
    ({ contractAddress }) => contractAddress === target.address,
  );
  const [call] = calls;
  if (call === undefined || calls.length > 1) {
    throw new Error(
      `cross-contract world: expected one call to '${target.address}', found ${calls.length}`,
    );
  }
  return call;
}
