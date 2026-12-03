import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type Caller,
  type ContractAddress,
  type Either,
  ledger,
  Contract as MockAccessControl,
} from '../../../../artifacts/access/test/mocks/MockAccessControl/contract/index.js';

// The mock declares no witnesses, so the private state and witness set are
// both empty.
export type AccessControlPrivateState = Record<string, never>;
export const AccessControlPrivateState: AccessControlPrivateState = {};
export const AccessControlWitnesses = () => ({});

/**
 * Type constructor args
 */
type AccessControlArgs = readonly [];

const AccessControlSimulatorBase = createSimulator<
  AccessControlPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof AccessControlWitnesses>,
  MockAccessControl<AccessControlPrivateState>,
  AccessControlArgs
>({
  contractFactory: (witnesses) =>
    new MockAccessControl<AccessControlPrivateState>(witnesses),
  defaultPrivateState: () => AccessControlPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => AccessControlWitnesses(),
  artifactName: 'MockAccessControl',
});

/**
 * AccessControl Simulator
 *
 * Each method is a thin pass-through to the mock's matching circuit. The
 * caller is an argument: a spec acts as any account by passing it.
 */
export class AccessControlSimulator extends AccessControlSimulatorBase {
  static async create(
    options: SimulatorOptions<
      AccessControlPrivateState,
      ReturnType<typeof AccessControlWitnesses>
    > = {},
  ): Promise<AccessControlSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<AccessControlSimulator>;
  }

  /**
   * @description Returns the default admin role identifier.
   * @returns The default admin role identifier (zero bytes).
   */
  public DEFAULT_ADMIN_ROLE(): Promise<Uint8Array> {
    return this.circuits.pure.DEFAULT_ADMIN_ROLE();
  }

  /**
   * @description Retrieves an account's permission for `roleId`.
   * @param roleId - The role identifier.
   * @param account - An Either wrapping a Bytes<32> identity commitment (left) or a ContractAddress (right).
   * @returns Whether an account has a specified role.
   */
  public hasRole(
    roleId: Uint8Array,
    account: Either<Uint8Array, ContractAddress>,
  ): Promise<boolean> {
    return this.circuits.impure.hasRole(roleId, account);
  }

  /**
   * @description Throws if `caller` does not hold `roleId`.
   * @param caller - The caller to act as.
   * @param roleId - The role identifier.
   */
  public assertOnlyRole(caller: Caller, roleId: Uint8Array): Promise<[]> {
    return this.circuits.impure.assertOnlyRole(caller, roleId);
  }

  /**
   * @description Retrieves an account's permission for `roleId`.
   * @param roleId - The role identifier.
   * @param account - An Either wrapping a Bytes<32> identity commitment (left) or a ContractAddress (right).
   */
  public _checkRole(
    roleId: Uint8Array,
    account: Either<Uint8Array, ContractAddress>,
  ): Promise<[]> {
    return this.circuits.impure._checkRole(roleId, account);
  }

  /**
   * @description Retrieves `roleId`'s admin identifier.
   * @param roleId - The role identifier.
   * @returns The admin identifier for `roleId`.
   */
  public getRoleAdmin(roleId: Uint8Array): Promise<Uint8Array> {
    return this.circuits.impure.getRoleAdmin(roleId);
  }

  /**
   * @description Grants an account permissions to use `roleId`.
   * @param caller - The caller to act as.
   * @param roleId - The role identifier.
   * @param account - An Either wrapping a Bytes<32> identity commitment (left) or a ContractAddress (right).
   */
  public grantRole(
    caller: Caller,
    roleId: Uint8Array,
    account: Either<Uint8Array, ContractAddress>,
  ): Promise<[]> {
    return this.circuits.impure.grantRole(caller, roleId, account);
  }

  /**
   * @description Revokes an account's permission to use `roleId`.
   * @param caller - The caller to act as.
   * @param roleId - The role identifier.
   * @param account - An Either wrapping a Bytes<32> identity commitment (left) or a ContractAddress (right).
   */
  public revokeRole(
    caller: Caller,
    roleId: Uint8Array,
    account: Either<Uint8Array, ContractAddress>,
  ): Promise<[]> {
    return this.circuits.impure.revokeRole(caller, roleId, account);
  }

  /**
   * @description Revokes `roleId` from the calling account.
   * @param caller - The caller to act as.
   * @param roleId - The role identifier.
   * @param callerConfirmation - The caller's own account, as confirmation.
   */
  public renounceRole(
    caller: Caller,
    roleId: Uint8Array,
    callerConfirmation: Either<Uint8Array, ContractAddress>,
  ): Promise<[]> {
    return this.circuits.impure.renounceRole(
      caller,
      roleId,
      callerConfirmation,
    );
  }

  /**
   * @description Sets the admin identifier for `roleId`.
   * @param roleId - The role identifier.
   * @param adminId - The admin role identifier.
   */
  public _setRoleAdmin(roleId: Uint8Array, adminId: Uint8Array): Promise<[]> {
    return this.circuits.impure._setRoleAdmin(roleId, adminId);
  }

  /**
   * @description Grants an account permissions to use `roleId`. Internal function without access restriction.
   * @param roleId - The role identifier.
   * @param account - An Either wrapping a Bytes<32> identity commitment (left) or a ContractAddress (right).
   */
  public _grantRole(
    roleId: Uint8Array,
    account: Either<Uint8Array, ContractAddress>,
  ): Promise<boolean> {
    return this.circuits.impure._grantRole(roleId, account);
  }

  /**
   * @description Grants an account permissions to use `roleId`. Internal function without access restriction.
   * DOES NOT restrict sending to a ContractAddress.
   * @param roleId - The role identifier.
   * @param account - An Either wrapping a Bytes<32> identity commitment (left) or a ContractAddress (right).
   */
  public _unsafeGrantRole(
    roleId: Uint8Array,
    account: Either<Uint8Array, ContractAddress>,
  ): Promise<boolean> {
    return this.circuits.impure._unsafeGrantRole(roleId, account);
  }

  /**
   * @description Revokes an account's permission to use `roleId`. Internal function without access restriction.
   * @param roleId - The role identifier.
   * @param account - An Either wrapping a Bytes<32> identity commitment (left) or a ContractAddress (right).
   */
  public _revokeRole(
    roleId: Uint8Array,
    account: Either<Uint8Array, ContractAddress>,
  ): Promise<boolean> {
    return this.circuits.impure._revokeRole(roleId, account);
  }
}

export type { Caller, ContractAddress, Either };
