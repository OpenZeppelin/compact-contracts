import {
  type AlignedValue,
  type CircuitContext,
  type CircuitResults,
  CostModel,
  type JubjubPoint,
  type Transcript,
} from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import { deriveEncryptionPk } from '#test-utils/fixtures/elgamal.js';
import {
  type Caller,
  type CFT_EscrowEntry,
  type ContractAddress,
  type Either,
  type ElGamal_Ciphertext,
  ledger,
  Contract as MockCFT,
} from '../../../../artifacts/token/test/mocks/MockConfidentialFungibleToken/contract/index.js';
import {
  ConfidentialFungibleTokenPrivateState,
  ConfidentialFungibleTokenWitnesses,
  DEFAULT_RANDOMNESS_SEED,
} from '../witnesses/ConfidentialFungibleTokenWitnesses.js';

/**
 * The backend internals `captureTranscript` reaches through
 * @dev tmp solution. This is a fragile workaround until
 * the simulator provides a better approach
 */
type SimulatorInternals = {
  _backend: {
    sim: {
      contract: {
        impureCircuits: Record<
          string,
          (ctx: unknown, ...args: unknown[]) => Promise<CircuitResults>
        >;
      };
      circuitContext: CircuitContext;
    };
  };
};

/**
 * Type constructor args
 */
type ConfidentialFungibleTokenArgs = readonly [
  name: string,
  symbol: string,
  decimals: bigint,
  init: boolean,
];

const ConfidentialFungibleTokenSimulatorBase = createSimulator<
  ConfidentialFungibleTokenPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof ConfidentialFungibleTokenWitnesses>,
  MockCFT<ConfidentialFungibleTokenPrivateState>,
  ConfidentialFungibleTokenArgs
>({
  contractFactory: (witnesses) =>
    new MockCFT<ConfidentialFungibleTokenPrivateState>(witnesses),
  defaultPrivateState: () => ConfidentialFungibleTokenPrivateState.generate(),
  contractArgs: (name, symbol, decimals, init) => [
    name,
    symbol,
    decimals,
    init,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ConfidentialFungibleTokenWitnesses(),
  artifactName: 'MockConfidentialFungibleToken',
});

/**
 * ConfidentialFungibleToken Simulator
 *
 * Each circuit method is a thin pass-through to the mock's matching circuit.
 * The caller is an argument; the EK, plaintext cache and randomness seed stay
 * in the private state.
 */
export class ConfidentialFungibleTokenSimulator extends ConfidentialFungibleTokenSimulatorBase {
  static async create(
    name: string,
    symbol: string,
    decimals: bigint,
    init: boolean,
    options: SimulatorOptions<
      ConfidentialFungibleTokenPrivateState,
      ReturnType<typeof ConfidentialFungibleTokenWitnesses>
    > = {},
  ): Promise<ConfidentialFungibleTokenSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [name, symbol, decimals, init],
      options,
    ) as Promise<ConfidentialFungibleTokenSimulator>;
  }
  /**
   * @description Returns the spendable balance ciphertext of `account`.
   * @param account - The account id to query.
   * @returns The spendable balance ciphertext.
   */
  public balanceOf(account: Uint8Array): Promise<ElGamal_Ciphertext> {
    return this.circuits.impure.balanceOf(account);
  }

  /**
   * @description Returns the pending balance ciphertext of `account`. A
   * wallet's total is `balanceOf` (spendable) plus `pendingOf`.
   * @param account - The account id to query.
   * @returns The pending balance ciphertext.
   */
  public pendingOf(account: Uint8Array): Promise<ElGamal_Ciphertext> {
    return this.circuits.impure.pendingOf(account);
  }

  /**
   * @description Sweeps the caller's pending balance into its spendable balance.
   * @param caller - The caller to act as.
   * @returns The caller's account id.
   */
  public sweep(caller: Caller): Promise<Uint8Array> {
    return this.circuits.impure.sweep(caller);
  }

  /**
   * @description Returns the escrow entry `owner` granted `spender`.
   * @param owner - The account that granted the allowance.
   * @param spender - The approved spender.
   * @returns The escrow entry.
   */
  public allowance(
    owner: Uint8Array,
    spender: Uint8Array,
  ): Promise<CFT_EscrowEntry> {
    return this.circuits.impure.allowance(owner, spender);
  }

  /**
   * @description Transfers `value` from the caller to `to`.
   * @param caller - The caller to act as.
   * @param to - The recipient account id.
   * @param value - The amount to transfer.
   * @returns The caller's account id.
   */
  public transfer(
    caller: Caller,
    to: Uint8Array,
    value: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.impure.transfer(caller, to, value);
  }

  /**
   * @description Debits the caller and credits `to` by `value`, net zero,
   * never touching supply.
   * @param caller - The caller to act as.
   * @param to - The recipient account id.
   * @param value - The amount to move.
   * @returns The caller's account id.
   */
  public _move(
    caller: Caller,
    to: Uint8Array,
    value: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.impure._move(caller, to, value);
  }

  /**
   * @description Spends `value` from the escrow `fromAddress` granted the
   * caller and credits it to `to`.
   * @param caller - The caller to act as.
   * @param fromAddress - The owner of the escrow.
   * @param to - The recipient account id.
   * @param value - The amount to transfer.
   * @returns The caller's account id.
   */
  public transferFrom(
    caller: Caller,
    fromAddress: Uint8Array,
    to: Uint8Array,
    value: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.impure.transferFrom(caller, fromAddress, to, value);
  }

  /**
   * @description Escrows `value` of the caller's balance for `spender`.
   * @param caller - The caller to act as.
   * @param spender - The spender account id.
   * @param value - The allowance.
   * @returns The caller's account id.
   */
  public approve(
    caller: Caller,
    spender: Uint8Array,
    value: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.impure.approve(caller, spender, value);
  }

  /**
   * @description Credits `value` to the pending balance of `account`, with no
   * supply bookkeeping. Sweep before spending it.
   * @param account - The recipient account id.
   * @param value - The amount to mint.
   */
  public _mint(account: Uint8Array, value: bigint): Promise<[]> {
    return this.circuits.impure._mint(account, value);
  }

  /**
   * @description Burns `value` from the caller's spendable balance. Succeeds
   * only if the balance encrypts at least `value`, so it doubles as a balance
   * check.
   * @param caller - The caller to act as.
   * @param value - The amount to burn.
   * @returns The caller's account id.
   */
  public _burn(caller: Caller, value: bigint): Promise<Uint8Array> {
    return this.circuits.impure._burn(caller, value);
  }

  /**
   * @description Burns `value` from the escrow `fromAddress` granted the
   * caller, with no recipient credit.
   * @param caller - The caller to act as.
   * @param fromAddress - The owner of the escrow.
   * @param value - The amount to burn.
   * @returns The caller's account id.
   */
  public _burnFrom(
    caller: Caller,
    fromAddress: Uint8Array,
    value: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.impure._burnFrom(caller, fromAddress, value);
  }

  /**
   * @description Clears the caller's memo list.
   * @param caller - The caller to act as.
   * @param expectedEpoch - The caller's view of its credit epoch.
   */
  public clearMemos(
    caller: Caller,
    expectedEpoch: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.impure.clearMemos(caller, expectedEpoch);
  }

  /**
   * @description Registers the caller under the key derived from the private
   * state's EK, as a wallet would off-chain.
   * @param caller - The caller to act as.
   * @returns The registered account id.
   */
  public async register(caller: Caller): Promise<Uint8Array> {
    const ek = (await this.getPrivateState()).encryptionKey;
    return this.registerWithKey(caller, deriveEncryptionPk(ek));
  }

  /**
   * @description Registers the caller under `pk`.
   * @param caller - The caller to act as.
   * @param pk - The caller's encryption public key.
   * @returns The registered account id.
   */
  public registerWithKey(caller: Caller, pk: JubjubPoint): Promise<Uint8Array> {
    return this.circuits.impure.registerWithKey(caller, pk);
  }

  public isRegistered(account: Uint8Array): Promise<boolean> {
    return this.circuits.impure.isRegistered(account);
  }

  /**
   * @description Builds a circuit call against the CURRENT state and returns the
   * public transcript it would submit, WITHOUT committing it. Pair with
   * `replayTranscript` to check what the node does when state moves underneath a
   * built-but-unapplied tx: a pinned read that no longer matches is
   * rejected at replay, which is a different mechanism from an in-circuit assert
   * and is not otherwise reachable from a dry test.
   */
  public async captureTranscript(
    circuit: string,
    ...args: unknown[]
  ): Promise<Transcript<AlignedValue>> {
    const sim = (this as unknown as SimulatorInternals)._backend.sim;
    const built = await sim.contract.impureCircuits[circuit](
      sim.circuitContext,
      ...args,
    );
    // The root call is the last entry of the trace; the transcript no longer
    // rides on the result itself since compact-runtime 0.18
    const trace = built.context.callProofDataTrace;
    const call = trace[trace.length - 1];
    const g = built.gasCost;
    return {
      program: call.publicTranscript,
      effects: built.context.callContext.currentQueryContext.effects,
      // A budget, not a measurement: replay costs differ slightly from the build,
      // and an exact figure fails with "ran out of gas budget" before any read is
      // compared, which would look like a rejection for the wrong reason.
      // `bytesDeleted` is the exception: it is a floor the replay must reach,
      // and the build's figure overstates what one replay deletes, so claim none
      gas: {
        readTime: g.readTime * 100n,
        computeTime: g.computeTime * 100n,
        bytesWritten: g.bytesWritten * 100n,
        bytesDeleted: 0n,
      },
    };
  }

  /**
   * @description Replays a captured transcript against the current state in
   * verifying mode, exactly as a node does when applying a transaction. Throws
   * if a pinned read no longer matches.
   */
  public replayTranscript(t: Transcript<AlignedValue>): void {
    const sim = (this as unknown as SimulatorInternals)._backend.sim;
    sim.circuitContext.callContext.currentQueryContext.runTranscript(
      t,
      CostModel.initialCostModel(),
    );
  }

  public readonly privateState = {
    /**
     * @description Replaces EK in the private state. Used in tests to inject
     * a wrong EK and verify the decryption-consistency assertion catches it.
     */
    injectEncryptionKey: (
      newEK: Uint8Array,
    ): Promise<ConfidentialFungibleTokenPrivateState> =>
      this.updatePrivateState({ encryptionKey: newEK }),

    /**
     * @description Replaces EK and clears the plaintext cache, keeping the
     * randomness seed. Switches the secrets to another user's; the spec
     * passes that same user's caller.
     */
    switchEncryptionKey: (
      newEK: Uint8Array,
    ): Promise<ConfidentialFungibleTokenPrivateState> =>
      this.updatePrivateState((current) => ({
        encryptionKey: newEK,
        plaintextCache: new Map<string, bigint>(),
        randomnessSeed: current.randomnessSeed ?? DEFAULT_RANDOMNESS_SEED,
      })),

    /**
     * @description Sets the randomness seed returned by `wit_RandomnessSeed`.
     * Use to vary randomness between transactions (e.g. to avoid producing
     * identical ciphertexts when repeating the same operation).
     */
    setRandomnessSeed: (
      seed: Uint8Array,
    ): Promise<ConfidentialFungibleTokenPrivateState> =>
      this.updatePrivateState({ randomnessSeed: seed }),

    /**
     * @description Returns the current EK.
     */
    getCurrentEncryptionKey: async (): Promise<Uint8Array> => {
      const ek = (await this.getPrivateState()).encryptionKey;
      if (typeof ek === 'undefined') {
        throw new Error('Missing encryption key');
      }
      return ek;
    },

    /**
     * @description Records a known plaintext for a ciphertext in the wallet's
     * cache. Tests call this after any operation that changes a balance
     * ciphertext, since the wallet would normally do this automatically as
     * part of constructing the transaction.
     */
    cachePlaintext: (
      ct: ElGamal_Ciphertext,
      plaintext: bigint,
    ): Promise<ConfidentialFungibleTokenPrivateState> =>
      this.updatePrivateState((current) =>
        ConfidentialFungibleTokenPrivateState.cachePlaintext(
          current,
          ct,
          plaintext,
        ),
      ),

    /**
     * @description Looks up a cached plaintext by ciphertext. Returns
     * undefined if not cached.
     */
    lookupPlaintext: async (
      ct: ElGamal_Ciphertext,
    ): Promise<bigint | undefined> => {
      return ConfidentialFungibleTokenPrivateState.lookupPlaintext(
        await this.getPrivateState(),
        ct,
      );
    },

    /**
     * @description Returns the entire plaintext cache. Useful for assertions
     * about cache contents in tests.
     */
    getCache: async (): Promise<Map<string, bigint>> => {
      return new Map((await this.getPrivateState()).plaintextCache);
    },

    /**
     * @description Clears the plaintext cache without changing the EK. Used in
     * tests that simulate cache loss while preserving identity.
     */
    clearCache: (): Promise<ConfidentialFungibleTokenPrivateState> =>
      this.updatePrivateState({ plaintextCache: new Map<string, bigint>() }),
  };
}

export type {
  Caller,
  CFT_EscrowEntry,
  ContractAddress,
  Either,
  ElGamal_Ciphertext,
};
