import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  Contract as AuthenticatedOwnable,
  type Ledger,
  ledger,
} from '../../../artifacts/integration/AuthenticatedOwnable/contract/index.js';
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
 * Integration fixture for `test/integration/_mocks/AuthenticatedOwnable`:
 * Ownable behind the AuthPrfPseudonym authenticator. The caller is whoever
 * holds the secret key in the private state.
 */
type AuthenticatedOwnableArgs = readonly [
  callerSalt: Uint8Array,
  initialOwner: Identifier,
];

const Base = createSimulator<
  AuthPrfPseudonymPrivateState,
  Ledger,
  ReturnType<typeof AuthPrfPseudonymWitnesses>,
  AuthenticatedOwnable<AuthPrfPseudonymPrivateState>,
  AuthenticatedOwnableArgs
>({
  contractFactory: (witnesses) =>
    new AuthenticatedOwnable<AuthPrfPseudonymPrivateState>(witnesses),
  defaultPrivateState: () => AuthPrfPseudonymPrivateState.generate(),
  contractArgs: (callerSalt, initialOwner) => [callerSalt, initialOwner],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => AuthPrfPseudonymWitnesses<Ledger>(),
  artifactName: 'AuthenticatedOwnable',
});

export class AuthenticatedOwnableSimulator extends Base {
  static async create(
    callerSalt: Uint8Array,
    initialOwner: Identifier,
    options: SimulatorOptions<
      AuthPrfPseudonymPrivateState,
      ReturnType<typeof AuthPrfPseudonymWitnesses>
    > = {},
  ): Promise<AuthenticatedOwnableSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [callerSalt, initialOwner],
      options,
    ) as Promise<AuthenticatedOwnableSimulator>;
  }

  public owner(): Promise<Identifier> {
    return this.circuits.impure.owner();
  }

  public assertOnlyOwner(): Promise<[]> {
    return this.circuits.impure.assertOnlyOwner();
  }

  public transferOwnership(newOwner: Identifier): Promise<[]> {
    return this.circuits.impure.transferOwnership(newOwner);
  }

  public _unsafeTransferOwnership(newOwner: Identifier): Promise<[]> {
    return this.circuits.impure._unsafeTransferOwnership(newOwner);
  }

  public renounceOwnership(): Promise<[]> {
    return this.circuits.impure.renounceOwnership();
  }
}

/**
 * Deploys a contract owned by `initialOwner`, with `user` as the active
 * caller.
 */
export function deploy(
  initialOwner: Identifier,
  user: TestUser,
  callerSalt: Uint8Array = CALLER_SALT,
): Promise<AuthenticatedOwnableSimulator> {
  return AuthenticatedOwnableSimulator.create(callerSalt, initialOwner, {
    privateState: AuthPrfPseudonymPrivateState.withSecretKey(user.secretKey),
  });
}

/** Switches the active caller's secret key. */
export async function actAs(
  sim: AuthenticatedOwnableSimulator,
  user: TestUser,
): Promise<void> {
  await sim.updatePrivateState(
    AuthPrfPseudonymPrivateState.withSecretKey(user.secretKey),
  );
}
