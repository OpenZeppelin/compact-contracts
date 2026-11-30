// TEST-ONLY WITNESS. NOT FOR PRODUCTION USE.
// Unaudited reference material that drives Compact circuits in
// off-chain tests. Not shipped as a consumable artifact. Production
// consumers must author and audit their own witnesses.

import { getRandomValues } from 'node:crypto';
import {
  CompactTypeBytes,
  CompactTypeVector,
  convertBigintToBytes,
  persistentHash,
  type WitnessContext,
} from '@midnight-ntwrk/compact-runtime';
import type { PrivateStateAccess } from '@openzeppelin/compact-simulator';

/**
 * @description Interface defining the witness methods for ZOwnablePK operations.
 * @template L - The ledger type.
 * @template P - The private state type.
 */
export interface IZOwnablePKWitnesses<L, P> {
  /**
   * Retrieves the secret nonce from the private state.
   * @param context - The witness context containing the ledger and private state.
   * @returns A tuple of the private state and the secret nonce as a Uint8Array.
   */
  wit_secretNonce(context: WitnessContext<L, P>): [P, Uint8Array];
}

/**
 * @description Represents the private state of an ownable contract, storing a secret nonce.
 */
export type ZOwnablePKPrivateState = {
  /** @description A 32-byte secret nonce used as a privacy additive. */
  secretNonce: Buffer;
};

/**
 * @description Utility object for managing the private state of an Ownable contract.
 */
export const ZOwnablePKPrivateState = {
  /**
   * @description Generates a new private state with a random secret nonce.
   * @returns A fresh ZOwnablePKPrivateState instance.
   */
  generate: (): ZOwnablePKPrivateState => {
    return { secretNonce: getRandomValues(Buffer.alloc(32)) };
  },

  /**
   * @description Generates a new private state with a user-defined secret nonce.
   * Useful for deterministic nonce generation or advanced use cases.
   *
   * @param nonce - The 32-byte secret nonce to use.
   * @returns A fresh ZOwnablePKPrivateState instance with the provided nonce.
   *
   * @example
   * ```typescript
   * // For deterministic nonces (user-defined scheme)
   * const deterministicNonce = myDeterministicScheme(...);
   * const privateState = ZOwnablePKPrivateState.withNonce(deterministicNonce);
   * ```
   */
  withNonce: (nonce: Buffer): ZOwnablePKPrivateState => {
    if (nonce.length !== 32) {
      throw new Error(
        `withNonce: expected 32-byte nonce, received ${nonce.length} bytes`,
      );
    }
    return { secretNonce: Buffer.from(nonce) };
  },
};

/**
 * @description Factory function creating witness implementations for Ownable operations.
 * @template L - The ledger type, supplied by the simulator.
 * @returns An object implementing the Witnesses interface for ZOwnablePKPrivateState.
 */
export const ZOwnablePKWitnesses = <L>(): IZOwnablePKWitnesses<
  L,
  ZOwnablePKPrivateState
> => ({
  wit_secretNonce(
    context: WitnessContext<L, ZOwnablePKPrivateState>,
  ): [ZOwnablePKPrivateState, Uint8Array] {
    return [context.privateState, context.privateState.secretNonce];
  },
});

/**
 * @description Members `defineSimulator`'s `extend` adds: `sim.privateState` helpers.
 */
export const ZOwnablePKHelpers = (
  sim: PrivateStateAccess<ZOwnablePKPrivateState>,
) => ({
  privateState: {
    /**
     * @description Contextually sets a new nonce into the private state.
     * @param newNonce The secret nonce.
     * @returns The ZOwnablePK private state after setting the new nonce.
     */
    injectSecretNonce: (
      newNonce: Buffer<ArrayBufferLike>,
    ): Promise<ZOwnablePKPrivateState> =>
      sim.updatePrivateState({ secretNonce: newNonce }),

    /**
     * @description Returns the secret nonce given the context.
     * @returns The secret nonce.
     */
    getCurrentSecretNonce: async (): Promise<Uint8Array> => {
      return (await sim.getPrivateState()).secretNonce;
    },
  },
});

const OWNER_DOMAIN = 'ZOwnablePK:shield:';

/** Off-chain `SHA256(pk, nonce)`, the id ZOwnablePK commits to. */
export const createIdHash = (
  pk: { bytes: Uint8Array },
  nonce: Uint8Array,
): Uint8Array =>
  persistentHash(new CompactTypeVector(2, new CompactTypeBytes(32)), [
    pk.bytes,
    nonce,
  ]);

/** Off-chain owner commitment for `id` at `counter`. */
export const buildCommitmentFromId = (
  id: Uint8Array,
  instanceSalt: Uint8Array,
  counter: bigint,
): Uint8Array =>
  persistentHash(new CompactTypeVector(4, new CompactTypeBytes(32)), [
    id,
    instanceSalt,
    convertBigintToBytes(32, counter, ''),
    new TextEncoder().encode(OWNER_DOMAIN),
  ]);
