import type {
  MerkleTreePath,
  WitnessContext,
} from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type Caller,
  ledger,
  Contract as MockShieldedAccessControl,
} from '../../../../artifacts/access/test/mocks/MockShieldedAccessControl/contract/index.js';
import {
  type IShieldedAccessControlWitnesses,
  ShieldedAccessControlPrivateState,
  ShieldedAccessControlWitnesses,
} from '../witnesses/ShieldedAccessControlWitnesses.js';

type ShieldedAccessControlLedger = ReturnType<typeof ledger>;

type Witnesses = IShieldedAccessControlWitnesses<
  ShieldedAccessControlLedger,
  ShieldedAccessControlPrivateState
>;

/**
 * Type constructor args
 */
type ShieldedAccessControlArgs = readonly [
  instanceSalt: Uint8Array,
  isInit: boolean,
];

const ShieldedAccessControlSimulatorBase = createSimulator<
  ShieldedAccessControlPrivateState,
  ReturnType<typeof ledger>,
  Witnesses,
  MockShieldedAccessControl<ShieldedAccessControlPrivateState>,
  ShieldedAccessControlArgs
>({
  contractFactory: (witnesses) =>
    new MockShieldedAccessControl<ShieldedAccessControlPrivateState>(witnesses),
  defaultPrivateState: () => ShieldedAccessControlPrivateState.generate(),
  contractArgs: (instanceSalt, isInit) => {
    return [instanceSalt, isInit];
  },
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () =>
    ShieldedAccessControlWitnesses<ShieldedAccessControlLedger>(),
  artifactName: 'MockShieldedAccessControl',
});

/**
 * ShieldedAccessControlSimulator
 *
 * Each method is a thin pass-through to the mock's matching circuit. The
 * caller and its blinding factor are arguments: a spec acts as any account
 * under any blinding by passing them.
 */
export class ShieldedAccessControlSimulator extends ShieldedAccessControlSimulatorBase {
  static async create(
    instanceSalt: Uint8Array,
    isInit: boolean,
    options: SimulatorOptions<
      ShieldedAccessControlPrivateState,
      Witnesses
    > = {},
  ): Promise<ShieldedAccessControlSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [instanceSalt, isInit],
      options,
    ) as Promise<ShieldedAccessControlSimulator>;
  }

  public DEFAULT_ADMIN_ROLE(): Promise<Uint8Array> {
    return this.circuits.pure.DEFAULT_ADMIN_ROLE();
  }

  public assertOnlyRole(
    caller: Caller,
    blinding: Uint8Array,
    role: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.assertOnlyRole(caller, blinding, role);
  }

  public canProveRole(
    caller: Caller,
    blinding: Uint8Array,
    role: Uint8Array,
  ): Promise<boolean> {
    return this.circuits.impure.canProveRole(caller, blinding, role);
  }

  public grantRole(
    caller: Caller,
    blinding: Uint8Array,
    role: Uint8Array,
    accountId: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.grantRole(caller, blinding, role, accountId);
  }

  public _grantRole(role: Uint8Array, accountId: Uint8Array): Promise<[]> {
    return this.circuits.impure._grantRole(role, accountId);
  }

  public renounceRole(
    caller: Caller,
    blinding: Uint8Array,
    role: Uint8Array,
    callerConfirmation: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.renounceRole(
      caller,
      blinding,
      role,
      callerConfirmation,
    );
  }

  public revokeRole(
    caller: Caller,
    blinding: Uint8Array,
    role: Uint8Array,
    accountId: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.revokeRole(caller, blinding, role, accountId);
  }

  public _revokeRole(role: Uint8Array, accountId: Uint8Array): Promise<[]> {
    return this.circuits.impure._revokeRole(role, accountId);
  }

  public getRoleAdmin(role: Uint8Array): Promise<Uint8Array> {
    return this.circuits.impure.getRoleAdmin(role);
  }

  public _setRoleAdmin(role: Uint8Array, adminRole: Uint8Array): Promise<[]> {
    return this.circuits.impure._setRoleAdmin(role, adminRole);
  }

  public computeRoleCommitment(
    role: Uint8Array,
    accountId: Uint8Array,
  ): Promise<Uint8Array> {
    return this.circuits.impure.computeRoleCommitment(role, accountId);
  }

  public computeNullifier(roleCommitment: Uint8Array): Promise<Uint8Array> {
    return this.circuits.pure.computeNullifier(roleCommitment);
  }

  public computeAccountCommitment(
    account: Uint8Array,
    blinding: Uint8Array,
  ): Promise<Uint8Array> {
    return this.circuits.pure.computeAccountCommitment(account, blinding);
  }

  public readonly privateState = {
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
        await this.getPublicState()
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
      const context: WitnessContext<
        ShieldedAccessControlLedger,
        ShieldedAccessControlPrivateState
      > = {
        ledger: await this.getPublicState(),
        privateState: await this.getPrivateState(),
        contractAddress: '',
      };
      return this.witnesses.wit_getRoleCommitmentPath(
        context,
        roleCommitment,
      )[1];
    },
  };
}

export type { Caller };
