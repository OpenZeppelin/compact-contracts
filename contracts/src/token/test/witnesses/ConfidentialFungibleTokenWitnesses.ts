// TEST-ONLY WITNESS. NOT FOR PRODUCTION USE.
// Unaudited reference material that drives Compact circuits in
// off-chain tests. Not shipped as a consumable artifact. Production
// consumers must author and audit their own witnesses.
//
// SECURITY (randomness): `wit_RandomnessSeed` below returns a FIXED seed from
// private state so tests are reproducible. A production wallet MUST return a
// fresh, cryptographically-random, unpredictable 32-byte seed per circuit
// invocation. A fixed or predictable seed does NOT affect integrity (balances,
// allowances, and supply are still sound), but it destroys confidentiality:
// the seed -> randomness expansion is deterministic and public, so anyone who
// knows (or guesses) the seed can strip the ElGamal mask and read the exact
// delivered amount from a memo (any size; the ECDH memo channel removed the
// former 2^48 brute-force bound), and can recover balance/escrow amounts from
// the public ciphertexts. Reusing a seed across transactions also leaks
// plaintext differences on the debit path, which has no per-operation nonce
// (`_spendEscrow` does). Do not copy this seed behavior into a real wallet.

import { getRandomValues } from 'node:crypto';
import {
  type AlignedValue,
  type CircuitContext,
  type CircuitResults,
  CostModel,
  ecMulGenerator,
  type JubjubPoint,
  type Transcript,
  type WitnessContext,
} from '@midnight-ntwrk/compact-runtime';
import type { PrivateStateAccess } from '@openzeppelin/compact-simulator';

/**
 * @description Default deterministic randomness seed for tests. `wit_RandomnessSeed`
 * returns whatever seed is held in private state, and the module expands it
 * in-circuit with distinct tags, so a single fixed seed yields reproducible
 * ciphertexts across a run. Tests that need a fresh seed per transaction (e.g.
 * to avoid identical memo ciphertexts) can rotate it via the simulator's
 * `privateState.setRandomnessSeed`.
 */
export const DEFAULT_RANDOMNESS_SEED: Uint8Array = new Uint8Array(32).fill(
  0x2a,
);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * @description The Ciphertext type as represented by the Compact runtime in
 * TypeScript. Provided here for clarity; the actual type comes from the
 * compiled contract's index.d.ts.
 */
export type Ciphertext = {
  c1: JubjubPoint;
  c2: JubjubPoint;
};

/**
 * @description Canonical serialization of a Ciphertext to a string, used as
 * the lookup key in the plaintext cache. Concatenates the field elements of
 * both points in hex.
 *
 * @notice This is a private utility for the witness layer. If a canonical
 * Ciphertext serialization becomes available in the Compact runtime or a
 * project-wide utility, this should be replaced.
 */
function serializeCiphertext(ct: Ciphertext): string {
  return `${ct.c1.x.toString(16)}:${ct.c1.y.toString(16)}:${ct.c2.x.toString(16)}:${ct.c2.y.toString(16)}`;
}

/**
 * @description Serialized key of `encryptZero()` = (identity, identity), with
 * identity = `ecMulGenerator(0)`. A wallet knows this constant ciphertext
 * decrypts to 0 without a cache entry; the `approve` refund path reads it for a
 * freshly-created (encryptZero) escrow slot, so `wit_PlaintextBalance` returns 0
 * for it directly rather than requiring the caller to cache it. A production
 * wallet must do the same.
 */
const ZERO_CIPHERTEXT_KEY: string = (() => {
  const identity = ecMulGenerator(0n) as JubjubPoint;
  return serializeCiphertext({ c1: identity, c2: identity });
})();

// ---------------------------------------------------------------------------
// Witness interface
// ---------------------------------------------------------------------------

/**
 * @description Interface defining the witness methods required by the
 * ConfidentialFungibleToken module.
 *
 * @template L - The ledger type.
 * @template P - The private state type.
 */
export interface IConfidentialFungibleTokenWitnesses<L, P> {
  /**
   * Returns the user's account secret key. The contract's authenticator
   * derives the on-chain account identifier from it in-circuit.
   */
  wit_AuthPrfPseudonymSK(context: WitnessContext<L, P>): [P, Uint8Array];

  /**
   * Returns the user's ElGamal encryption secret. Verified in-circuit by
   * `ElGamal_assertDecryptsTo`, which re-derives the pk and asserts
   * equality with the on-chain stored pk.
   */
  wit_ConfidentialTokenEK(context: WitnessContext<L, P>): [P, Uint8Array];

  /**
   * Returns the wallet's cached plaintext for the given ciphertext.
   * Verified in-circuit by `ElGamal_assertDecryptsTo`.
   *
   * @param ct - The ciphertext whose plaintext is being requested.
   */
  wit_PlaintextBalance(
    context: WitnessContext<L, P>,
    ct: Ciphertext,
  ): [P, bigint];

  /**
   * Returns the 32-byte randomness seed for the circuit invocation. The seed
   * is held in private state and returned unchanged on every call, so it is
   * stable within (and across) invocations; the module relies on a single
   * seed per invocation, expanded in-circuit with distinct tags. Holding it in
   * state also keeps it predictable to the wallet, which is required for flows
   * that re-query a ciphertext the same circuit just produced (e.g. `approve`
   * after a prior-escrow refund).
   */
  wit_RandomnessSeed(context: WitnessContext<L, P>): [P, Uint8Array];
}

// ---------------------------------------------------------------------------
// Private state
// ---------------------------------------------------------------------------

/**
 * @description Private state for a ConfidentialFungibleToken wallet.
 *
 * Holds the two secrets (SK for account identity, EK for ElGamal
 * encryption) and a local cache mapping ciphertexts to their plaintext
 * values. The cache is populated by the wallet whenever:
 *   - it constructs a ciphertext locally (sending), in which case the
 *     plaintext is known directly;
 *   - it decrypts an incoming memo (receiving), in which case the plaintext
 *     is recovered by directly decrypting the EcdhMask one-time-pad memo (no
 *     discrete-log search) and cached against the balance ciphertext.
 *
 * The cache is keyed by a canonical serialization of the ciphertext, not
 * by call order or position. This matches the circuit-side witness
 * signature `wit_PlaintextBalance(ct)` which passes the ciphertext
 * explicitly.
 */
export type ConfidentialFungibleTokenPrivateState = {
  /** 32-byte account secret. Derives accountId. */
  secretKey: Uint8Array;

  /** 32-byte ElGamal encryption secret. Derives the encryption pk. */
  encryptionKey: Uint8Array;

  /**
   * Cached plaintexts for ciphertexts the wallet knows the value of.
   * Keyed by canonical ciphertext serialization.
   */
  plaintextCache: Map<string, bigint>;

  /** 32-byte seed returned by `wit_RandomnessSeed`. */
  randomnessSeed: Uint8Array;
};

/**
 * @description Utilities for constructing and managing
 * ConfidentialFungibleTokenPrivateState.
 */
export const ConfidentialFungibleTokenPrivateState = {
  /**
   * @description Generates a fresh private state with cryptographically
   * random SK and EK and an empty plaintext cache.
   */
  generate: (): ConfidentialFungibleTokenPrivateState => ({
    secretKey: new Uint8Array(getRandomValues(Buffer.alloc(32))),
    encryptionKey: new Uint8Array(getRandomValues(Buffer.alloc(32))),
    plaintextCache: new Map(),
    randomnessSeed: DEFAULT_RANDOMNESS_SEED,
  }),

  /**
   * @description Creates a private state with user-supplied SK and EK and
   * an empty plaintext cache. Useful for deterministic tests. The randomness
   * seed defaults to `DEFAULT_RANDOMNESS_SEED` unless overridden.
   */
  withSecrets: (
    sk: Uint8Array,
    ek: Uint8Array,
    randomnessSeed: Uint8Array = DEFAULT_RANDOMNESS_SEED,
  ): ConfidentialFungibleTokenPrivateState => ({
    secretKey: sk,
    encryptionKey: ek,
    plaintextCache: new Map(),
    randomnessSeed,
  }),

  /**
   * @description Records a known plaintext for a ciphertext in the cache.
   * Called by the wallet whenever it learns a ciphertext's plaintext:
   * either by constructing the ciphertext locally or by decrypting an
   * incoming memo.
   */
  cachePlaintext: (
    state: ConfidentialFungibleTokenPrivateState,
    ct: Ciphertext,
    plaintext: bigint,
  ): ConfidentialFungibleTokenPrivateState => {
    const newCache = new Map(state.plaintextCache);
    newCache.set(serializeCiphertext(ct), plaintext);
    return { ...state, plaintextCache: newCache };
  },

  /**
   * @description Returns the cached plaintext for a ciphertext, or
   * undefined if the cache has no entry. Used directly by
   * `wit_PlaintextBalance`.
   */
  lookupPlaintext: (
    state: ConfidentialFungibleTokenPrivateState,
    ct: Ciphertext,
  ): bigint | undefined => {
    return state.plaintextCache.get(serializeCiphertext(ct));
  },
};

// ---------------------------------------------------------------------------
// Witness factory
// ---------------------------------------------------------------------------

/**
 * @description Factory function producing witness implementations for the
 * ConfidentialFungibleToken module.
 *
 * @notice The plaintext balance witness throws if the requested ciphertext
 * is not in the cache. In production this would indicate a wallet bug;
 * the wallet should always know the plaintext of any ciphertext the
 * contract asks it about, because every such ciphertext is either:
 *   (a) one the wallet constructed (and so knows by construction), or
 *   (b) one the wallet received via memo (and so decrypted and cached).
 *
 * In tests, throwing surfaces cache-population bugs immediately rather
 * than silently returning a wrong value.
 */

export const ConfidentialFungibleTokenWitnesses = <
  L,
>(): IConfidentialFungibleTokenWitnesses<
  L,
  ConfidentialFungibleTokenPrivateState
> => ({
  wit_AuthPrfPseudonymSK(
    context: WitnessContext<L, ConfidentialFungibleTokenPrivateState>,
  ): [ConfidentialFungibleTokenPrivateState, Uint8Array] {
    return [context.privateState, context.privateState.secretKey];
  },

  wit_ConfidentialTokenEK(
    context: WitnessContext<L, ConfidentialFungibleTokenPrivateState>,
  ): [ConfidentialFungibleTokenPrivateState, Uint8Array] {
    return [context.privateState, context.privateState.encryptionKey];
  },

  wit_PlaintextBalance(
    context: WitnessContext<L, ConfidentialFungibleTokenPrivateState>,
    ct: Ciphertext,
  ): [ConfidentialFungibleTokenPrivateState, bigint] {
    // encryptZero() decrypts to 0 under any consistent key; the wallet knows
    // this without caching it. The `approve` refund path reads it for a
    // freshly-created escrow slot (see `_refundPriorEscrow`).
    if (serializeCiphertext(ct) === ZERO_CIPHERTEXT_KEY) {
      return [context.privateState, 0n];
    }
    const plaintext = ConfidentialFungibleTokenPrivateState.lookupPlaintext(
      context.privateState,
      ct,
    );
    if (plaintext === undefined) {
      throw new Error(
        `wit_PlaintextBalance: no cached plaintext for ciphertext ${serializeCiphertext(ct)}. ` +
          'The wallet should cache plaintexts for all ciphertexts the contract may query.',
      );
    }
    return [context.privateState, plaintext];
  },

  wit_RandomnessSeed(
    context: WitnessContext<L, ConfidentialFungibleTokenPrivateState>,
  ): [ConfidentialFungibleTokenPrivateState, Uint8Array] {
    return [context.privateState, context.privateState.randomnessSeed];
  },
});

/**
 * @description Builds `defineSimulator`'s `extend` from the encryption-key derivation: `sim.privateState` helpers and `register` for the caller-argument mock.
 */
export const ConfidentialFungibleTokenCallerHelpers =
  (derivePk: (ek: Uint8Array) => JubjubPoint) =>
  <C>(
    sim: PrivateStateAccess<ConfidentialFungibleTokenPrivateState> & {
      registerWithKey(caller: C, pk: JubjubPoint): Promise<Uint8Array>;
    },
  ) => ({
    privateState: {
      /**
       * @description Replaces the encryption key and clears the plaintext cache.
       * @param ek - The new encryption key.
       */
      switchEncryptionKey: (
        ek: Uint8Array,
      ): Promise<ConfidentialFungibleTokenPrivateState> =>
        sim.updatePrivateState({
          encryptionKey: ek,
          plaintextCache: new Map<string, bigint>(),
        }),

      /**
       * @description Records the plaintext of `ct` in the cache.
       * @param ct - The ciphertext.
       * @param plaintext - Its plaintext.
       */
      cachePlaintext: (
        ct: Ciphertext,
        plaintext: bigint,
      ): Promise<ConfidentialFungibleTokenPrivateState> =>
        sim.updatePrivateState((current) =>
          ConfidentialFungibleTokenPrivateState.cachePlaintext(
            current,
            ct,
            plaintext,
          ),
        ),
    },
    /**
     * @description Registers the caller under the key derived from the private
     * state's encryption key.
     * @param caller - The caller to act as.
     * @returns The registered account id.
     */
    register: async (caller: C): Promise<Uint8Array> => {
      const ek = (await sim.getPrivateState()).encryptionKey;
      return sim.registerWithKey(caller, derivePk(ek));
    },
  });

/**
 * The dry backend internals `captureTranscript` reaches through.
 * @dev Fragile: replace once the simulator exposes transcripts.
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
 * @description Builds `defineSimulator`'s `extend` from the encryption-key derivation: `sim.privateState` helpers, `register`, and the transcript capture and replay.
 */
export const ConfidentialFungibleTokenHelpers =
  (derivePk: (ek: Uint8Array) => JubjubPoint) =>
  (
    sim: PrivateStateAccess<ConfidentialFungibleTokenPrivateState> & {
      registerWithKey(pk: JubjubPoint): Promise<Uint8Array>;
    },
  ) => ({
    privateState: {
      /**
       * @description Replaces SK in the private state. Used in tests to switch
       * between different user identities or inject incorrect keys to test
       * failure paths.
       */
      injectSecretKey: (
        newSK: Uint8Array,
      ): Promise<ConfidentialFungibleTokenPrivateState> =>
        sim.updatePrivateState({ secretKey: newSK }),

      /**
       * @description Replaces EK in the private state. Used in tests to inject
       * a wrong EK and verify the decryption-consistency assertion catches it.
       */
      injectEncryptionKey: (
        newEK: Uint8Array,
      ): Promise<ConfidentialFungibleTokenPrivateState> =>
        sim.updatePrivateState({ encryptionKey: newEK }),

      /**
       * @description Replaces SK, EK, and clears the plaintext cache atomically.
       * Used to switch between user identities mid-test (e.g., Alice -> Bob)
       * without leaving Alice's cached plaintexts in Bob's state.
       */
      switchIdentity: (
        newSK: Uint8Array,
        newEK: Uint8Array,
      ): Promise<ConfidentialFungibleTokenPrivateState> =>
        sim.updatePrivateState((current) => ({
          secretKey: newSK,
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
        sim.updatePrivateState({ randomnessSeed: seed }),

      /**
       * @description Returns the current SK.
       */
      getCurrentSecretKey: async (): Promise<Uint8Array> => {
        const sk = (await sim.getPrivateState()).secretKey;
        if (typeof sk === 'undefined') {
          throw new Error('Missing secret key');
        }
        return sk;
      },

      /**
       * @description Records a known plaintext for a ciphertext in the wallet's
       * cache. Tests call sim after any operation that changes a balance
       * ciphertext, since the wallet would normally do sim automatically as
       * part of constructing the transaction.
       */
      cachePlaintext: (
        ct: Ciphertext,
        plaintext: bigint,
      ): Promise<ConfidentialFungibleTokenPrivateState> =>
        sim.updatePrivateState((current) =>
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
      lookupPlaintext: async (ct: Ciphertext): Promise<bigint | undefined> => {
        return ConfidentialFungibleTokenPrivateState.lookupPlaintext(
          await sim.getPrivateState(),
          ct,
        );
      },
    },
    /**
     * @description Registers the active identity, deriving the key the circuit
     * expects from the private state's EK, as a wallet would off-chain.
     */
    register: async (): Promise<Uint8Array> => {
      const ek = (await sim.getPrivateState()).encryptionKey;
      return sim.registerWithKey(derivePk(ek));
    },
    /**
     * @description Builds a circuit call against the CURRENT state and returns the
     * public transcript it would submit, WITHOUT committing it. Pair with
     * `replayTranscript` to check what the node does when state moves underneath a
     * built-but-unapplied tx: a pinned read that no longer matches is
     * rejected at replay, which is a different mechanism from an in-circuit assert
     * and is not otherwise reachable from a dry test.
     */
    captureTranscript: async (
      circuit: string,
      ...args: unknown[]
    ): Promise<Transcript<AlignedValue>> => {
      const dry = (sim as unknown as SimulatorInternals)._backend.sim;
      const built = await dry.contract.impureCircuits[circuit](
        dry.circuitContext,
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
        // compared, which would look like a rejection for the wrong reason
        gas: {
          readTime: g.readTime * 100n,
          computeTime: g.computeTime * 100n,
          bytesWritten: g.bytesWritten * 100n,
          bytesDeleted: g.bytesDeleted * 100n,
        },
      };
    },
    /**
     * @description Replays a captured transcript against the current state in
     * verifying mode, exactly as a node does when applying a transaction. Throws
     * if a pinned read no longer matches.
     */
    replayTranscript: (t: Transcript<AlignedValue>): void => {
      const dry = (sim as unknown as SimulatorInternals)._backend.sim;
      dry.circuitContext.callContext.currentQueryContext.runTranscript(
        t,
        CostModel.initialCostModel(),
      );
    },
  });

/**
 * @description Builds `defineSimulator`'s `extend` from the encryption-key derivation: `register` for the registration mock.
 */
export const ConfidentialFungibleTokenRegisterHelpers =
  (derivePk: (ek: Uint8Array) => JubjubPoint) =>
  (
    sim: PrivateStateAccess<ConfidentialFungibleTokenPrivateState> & {
      registerWithKey(pk: JubjubPoint): Promise<Uint8Array>;
    },
  ) => ({
    /** Registers the active identity with the key derived from its EK. */
    register: async (): Promise<Uint8Array> => {
      const ek = (await sim.getPrivateState()).encryptionKey;
      return sim.registerWithKey(derivePk(ek));
    },
  });
