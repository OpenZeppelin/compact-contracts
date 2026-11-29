// TEST-ONLY WITNESS. NOT FOR PRODUCTION USE.
// Unaudited reference material that drives Compact circuits in
// off-chain tests. Not shipped as a consumable artifact. Production
// consumers must author and audit their own witnesses.

import { getRandomValues } from 'node:crypto';
import type {
  MerkleTreePath,
  WitnessContext,
} from '@midnight-ntwrk/compact-runtime';
import type { PrivateStateAccess } from '@openzeppelin/compact-simulator';

/**
 * @description Interface defining the witness methods for ShieldedAccessControl operations.
 * @template L - The ledger type.
 * @template P - The private state type.
 */
export interface IShieldedAccessControlWitnesses<L, P> {
  /**
   * Returns the user's secret key from the private state.
   * The same key is used across all roles within a contract instance.
   * @param context - The witness context containing the private state.
   * @returns A tuple of the private state and the secret key as a Uint8Array.
   */
  wit_AuthPrfPseudonymSK(context: WitnessContext<L, P>): [P, Uint8Array];

  /**
   * Returns the user's blinding factor from the private state.
   * The same blinding is used across all roles within a contract instance.
   * @param context - The witness context containing the private state.
   * @returns A tuple of the private state and the blinding factor as a Uint8Array.
   */
  wit_RandBlindingFactor(context: WitnessContext<L, P>): [P, Uint8Array];

  /**
   * Returns a Merkle tree path for a given role commitment.
   * @param context - The witness context containing the private state and ledger.
   * @param roleCommitment - The role commitment to find a path for.
   * @returns A tuple of the private state and the Merkle tree path.
   */
  wit_getRoleCommitmentPath(
    context: WitnessContext<L, P>,
    roleCommitment: Uint8Array,
  ): [P, MerkleTreePath<Uint8Array>];
}

/**
 * @description The blinding factor `withSecretKey` and the simulator's default
 * private state use, so a spec can precompute account commitments from a
 * secret key alone.
 */
export const TEST_BLINDING = Uint8Array.from(Buffer.alloc(32, 'TEST_BLINDING'));

/**
 * @description Represents the private state of a Shielded AccessControl contract.
 * Contains the secret key behind the user's account and the blinding factor of
 * the user's account commitment. Both are used across all roles within a
 * contract instance.
 */
export type ShieldedAccessControlPrivateState = {
  /** @description A 32-byte secret key used to derive the user's account. */
  secretKey: Uint8Array;
  /** @description A 32-byte blinding factor that hides the user's account in their account commitment. */
  blinding: Uint8Array;
};

/**
 * @description Utility object for managing the private state of a Shielded AccessControl contract.
 */
export const ShieldedAccessControlPrivateState = {
  /**
   * @description Generates a new private state with a cryptographically random
   * secret key and blinding factor.
   * @returns A fresh ShieldedAccessControlPrivateState instance.
   */
  generate: (): ShieldedAccessControlPrivateState => ({
    secretKey: new Uint8Array(getRandomValues(Buffer.alloc(32))),
    blinding: new Uint8Array(getRandomValues(Buffer.alloc(32))),
  }),

  /**
   * @description Creates a new private state with a user-defined secret key.
   * Useful for deterministic key generation in testing or advanced use cases.
   *
   * @param sk - The 32-byte secret key to use.
   * @param blinding - The 32-byte blinding factor to use. Defaults to `TEST_BLINDING`.
   * @returns A fresh ShieldedAccessControlPrivateState instance with the provided key.
   *
   * @example
   * ```typescript
   * const deterministicKey = myDeterministicScheme(...);
   * const privateState = ShieldedAccessControlPrivateState.withSecretKey(deterministicKey);
   * ```
   */
  withSecretKey: (
    sk: Uint8Array,
    blinding: Uint8Array = TEST_BLINDING,
  ): ShieldedAccessControlPrivateState => ({
    secretKey: sk,
    blinding,
  }),

  /**
   * @description Returns the Merkle tree path for a given role commitment, or a default
   * invalid path if the commitment is not found in the tree.
   *
   * @param ledger - The contract ledger containing the operator roles Merkle tree.
   * @param roleCommitment - The role commitment to search for.
   * @returns The Merkle tree path if found, otherwise a default invalid path.
   */
  getRoleCommitmentPath: <L>(
    ledger: L,
    roleCommitment: Uint8Array,
  ): MerkleTreePath<Uint8Array> => {
    const path =
      // cast ledger as any to avoid type gymnastics
      (ledger as any).ShieldedAccessControl__operatorRoles.findPathForLeaf(
        roleCommitment,
      );
    const defaultPath = {
      leaf: new Uint8Array(32),
      path: Array.from({ length: 20 }, () => ({
        sibling: { field: 0n },
        goes_left: false,
      })),
    };
    return path ? path : defaultPath;
  },
};

/**
 * @description Factory function creating witness implementations for Shielded AccessControl operations.
 * @returns An object implementing the Witnesses interface for ShieldedAccessControlPrivateState.
 */
export const ShieldedAccessControlWitnesses = <
  L,
>(): IShieldedAccessControlWitnesses<L, ShieldedAccessControlPrivateState> => ({
  wit_AuthPrfPseudonymSK(
    context: WitnessContext<L, ShieldedAccessControlPrivateState>,
  ): [ShieldedAccessControlPrivateState, Uint8Array] {
    return [context.privateState, context.privateState.secretKey];
  },

  wit_RandBlindingFactor(
    context: WitnessContext<L, ShieldedAccessControlPrivateState>,
  ): [ShieldedAccessControlPrivateState, Uint8Array] {
    return [context.privateState, context.privateState.blinding];
  },

  wit_getRoleCommitmentPath(
    context: WitnessContext<L, ShieldedAccessControlPrivateState>,
    roleCommitment: Uint8Array,
  ): [ShieldedAccessControlPrivateState, MerkleTreePath<Uint8Array>] {
    return [
      context.privateState,
      ShieldedAccessControlPrivateState.getRoleCommitmentPath<L>(
        context.ledger,
        roleCommitment,
      ),
    ];
  },
});

/**
 * @description Witnesses of the caller-argument mock: the role-commitment path
 * only, over an empty private state.
 */
export const ShieldedAccessControlCallerWitnesses = <L>() => ({
  wit_getRoleCommitmentPath(
    context: WitnessContext<L, Record<string, never>>,
    roleCommitment: Uint8Array,
  ): [Record<string, never>, MerkleTreePath<Uint8Array>] {
    return [
      context.privateState,
      ShieldedAccessControlPrivateState.getRoleCommitmentPath(
        context.ledger,
        roleCommitment,
      ),
    ];
  },
});

/** The ledger field the commitment-path helpers read. */
type OperatorRolesLedger = {
  ShieldedAccessControl__operatorRoles: {
    findPathForLeaf(leaf: Uint8Array): MerkleTreePath<Uint8Array> | undefined;
  };
};

/**
 * @description Members `defineSimulator`'s `extend` adds: `sim.privateState` helpers.
 */
export const ShieldedAccessControlHelpers = <L extends OperatorRolesLedger>(
  sim: PrivateStateAccess<ShieldedAccessControlPrivateState> & {
    getPublicState(): Promise<L>;
    readonly witnesses: IShieldedAccessControlWitnesses<
      L,
      ShieldedAccessControlPrivateState
    >;
  },
) => ({
  privateState: {
    /**
     * @description Replaces the secret key in the private state. Used in tests to
     * simulate switching between different user identities or injecting incorrect
     * keys to test failure paths.
     * @param newSK - The new secret key to set.
     * @returns The updated private state.
     */
    injectSecretKey: (
      newSK: Buffer<ArrayBufferLike>,
    ): Promise<ShieldedAccessControlPrivateState> =>
      sim.updatePrivateState({ secretKey: newSK }),

    /**
     * @description Replaces the blinding factor in the private state. Used in tests
     * to simulate a holder drawing a new blinding or supplying a wrong one.
     * @param newBlinding - The new blinding factor to set.
     * @returns The updated private state.
     */
    injectBlinding: (
      newBlinding: Uint8Array,
    ): Promise<ShieldedAccessControlPrivateState> =>
      sim.updatePrivateState({ blinding: newBlinding }),

    /**
     * @description Returns the current secret key from the private state.
     * @returns The secret key.
     * @throws If the secret key is undefined.
     */
    getCurrentSecretKey: async (): Promise<Uint8Array> => {
      const sk = (await sim.getPrivateState()).secretKey;
      if (typeof sk === 'undefined') {
        throw new Error('Missing secret key');
      }
      return sk;
    },

    /**
     * @description Searches the `_operatorRoles` Merkle tree for a leaf matching
     * the given role commitment using the ledger's `findPathForLeaf` method.
     * Returns the path if found, undefined otherwise.
     * @param roleCommitment - The role commitment to search for.
     * @returns The Merkle tree path if the commitment exists, undefined otherwise.
     */
    getCommitmentPathWithFindForLeaf: async (
      roleCommitment: Uint8Array,
    ): Promise<MerkleTreePath<Uint8Array> | undefined> => {
      return (
        await sim.getPublicState()
      ).ShieldedAccessControl__operatorRoles.findPathForLeaf(roleCommitment);
    },

    /**
     * @description Returns the Merkle tree path for a given role commitment using
     * the witness implementation. Used to verify that the witness produces the
     * expected path, or to compare against `getCommitmentPathWithFindForLeaf`
     * to detect witness overrides or mismatches.
     * @param roleCommitment - The role commitment to find a path for.
     * @returns The Merkle tree path as returned by the witness.
     */
    getCommitmentPathWithWitnessImpl: async (
      roleCommitment: Uint8Array,
    ): Promise<MerkleTreePath<Uint8Array>> => {
      const context: WitnessContext<L, ShieldedAccessControlPrivateState> = {
        ledger: await sim.getPublicState(),
        privateState: await sim.getPrivateState(),
        contractAddress: '',
      };
      return sim.witnesses.wit_getRoleCommitmentPath(
        context,
        roleCommitment,
      )[1];
    },
  },
});
