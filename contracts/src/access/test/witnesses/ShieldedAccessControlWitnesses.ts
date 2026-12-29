// TEST-ONLY WITNESS. NOT FOR PRODUCTION USE.
// Unaudited reference material that drives Compact circuits in
// off-chain tests. Not shipped as a consumable artifact. Production
// consumers must author and audit their own witnesses.

import type {
  MerkleTreePath,
  WitnessContext,
} from '@midnightntwrk/compact-runtime-v1';

/**
 * @description Interface defining the witness methods for ShieldedAccessControl operations.
 * @template L - The ledger type.
 * @template P - The private state type.
 */
export interface IShieldedAccessControlWitnesses<L, P> {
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
 * @description The private state of a Shielded AccessControl contract. The
 * module's one witness reads the public ledger, so the module keeps none. A
 * contract that composes it with an authenticator supplies its own.
 */
export type ShieldedAccessControlPrivateState = Record<string, never>;

/**
 * @description Utility object for managing the private state of a Shielded AccessControl contract.
 */
export const ShieldedAccessControlPrivateState = {
  /**
   * @description Generates a new, empty private state.
   * @returns A fresh ShieldedAccessControlPrivateState instance.
   */
  generate: (): ShieldedAccessControlPrivateState => ({}),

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
 * @template L - The ledger type.
 * @template P - The private state type. The witness passes it through
 * untouched, so a composing contract can use its own.
 * @returns An object implementing the Witnesses interface.
 */
export const ShieldedAccessControlWitnesses = <
  L,
  P = ShieldedAccessControlPrivateState,
>(): IShieldedAccessControlWitnesses<L, P> => ({
  wit_getRoleCommitmentPath(
    context: WitnessContext<L, P>,
    roleCommitment: Uint8Array,
  ): [P, MerkleTreePath<Uint8Array>] {
    return [
      context.privateState,
      ShieldedAccessControlPrivateState.getRoleCommitmentPath<L>(
        context.ledger,
        roleCommitment,
      ),
    ];
  },
});
