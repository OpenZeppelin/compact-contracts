import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  Contract as AuthenticatedAccessControl,
  type Ledger,
  ledger,
} from '../../../artifacts/integration/AuthenticatedAccessControl/contract/index.js';
import {
  AuthPrfPseudonymPrivateState,
  AuthPrfPseudonymWitnesses,
} from '../../../src/crypto/authentication/test/witnesses/AuthPrfPseudonymWitnesses.js';
import {
  CALLER_SALT,
  type Identifier,
  type TestUser,
} from './authentication.js';

/**
 * Integration fixture for `test/integration/_mocks/AuthenticatedAccessControl`:
 * AccessControl behind the AuthPrfPseudonym authenticator. The caller is
 * whoever holds the secret key in the private state.
 */
type AuthenticatedAccessControlArgs = readonly [
  callerSalt: Uint8Array,
  admin: Identifier,
];

const Base = createSimulator<
  AuthPrfPseudonymPrivateState,
  Ledger,
  ReturnType<typeof AuthPrfPseudonymWitnesses>,
  AuthenticatedAccessControl<AuthPrfPseudonymPrivateState>,
  AuthenticatedAccessControlArgs
>({
  contractFactory: (witnesses) =>
    new AuthenticatedAccessControl<AuthPrfPseudonymPrivateState>(witnesses),
  defaultPrivateState: () => AuthPrfPseudonymPrivateState.generate(),
  contractArgs: (callerSalt, admin) => [callerSalt, admin],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => AuthPrfPseudonymWitnesses<Ledger>(),
  artifactName: 'AuthenticatedAccessControl',
});

export class AuthenticatedAccessControlSimulator extends Base {
  static async create(
    callerSalt: Uint8Array,
    admin: Identifier,
    options: SimulatorOptions<
      AuthPrfPseudonymPrivateState,
      ReturnType<typeof AuthPrfPseudonymWitnesses>
    > = {},
  ): Promise<AuthenticatedAccessControlSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [callerSalt, admin],
      options,
    ) as Promise<AuthenticatedAccessControlSimulator>;
  }

  public hasRole(roleId: Uint8Array, account: Identifier): Promise<boolean> {
    return this.circuits.impure.hasRole(roleId, account);
  }

  public assertOnlyRole(roleId: Uint8Array): Promise<[]> {
    return this.circuits.impure.assertOnlyRole(roleId);
  }

  public grantRole(roleId: Uint8Array, account: Identifier): Promise<[]> {
    return this.circuits.impure.grantRole(roleId, account);
  }

  public revokeRole(roleId: Uint8Array, account: Identifier): Promise<[]> {
    return this.circuits.impure.revokeRole(roleId, account);
  }

  public renounceRole(
    roleId: Uint8Array,
    callerConfirmation: Identifier,
  ): Promise<[]> {
    return this.circuits.impure.renounceRole(roleId, callerConfirmation);
  }
}

/**
 * Deploys a contract whose default admin is `admin`, with `user` as the
 * active caller.
 */
export function deploy(
  admin: Identifier,
  user: TestUser,
  callerSalt: Uint8Array = CALLER_SALT,
): Promise<AuthenticatedAccessControlSimulator> {
  return AuthenticatedAccessControlSimulator.create(callerSalt, admin, {
    privateState: AuthPrfPseudonymPrivateState.withSecretKey(user.secretKey),
  });
}

/** Switches the active caller's secret key. */
export async function actAs(
  sim: AuthenticatedAccessControlSimulator,
  user: TestUser,
): Promise<void> {
  await sim.updatePrivateState(
    AuthPrfPseudonymPrivateState.withSecretKey(user.secretKey),
  );
}
