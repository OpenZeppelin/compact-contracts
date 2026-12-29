// TEST-ONLY WITNESS. NOT FOR PRODUCTION USE.
// Unaudited reference material that drives Compact circuits in
// off-chain tests. Not shipped as a consumable artifact. Production
// consumers must author and audit their own witnesses.

import { getRandomValues } from 'node:crypto';
import type { WitnessContext } from '@midnightntwrk/compact-runtime-v1';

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
