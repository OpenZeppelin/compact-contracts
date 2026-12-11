import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import { padTag } from '#test-utils/fixtures/elgamal.js';
import {
  Contract as AuthenticatedShieldedAccessControl,
  type Ledger,
  ledger,
} from '../../../artifacts/integration/AuthenticatedShieldedAccessControl/contract/index.js';
import {
  CALLER_SALT,
  generateShieldedCallerPrivateState,
  type ShieldedCallerPrivateState,
  type ShieldedTestUser,
  shieldedCallerWitnesses,
} from './authentication.js';

/**
 * Integration fixture for
 * `test/integration/_mocks/AuthenticatedShieldedAccessControl`:
 * ShieldedAccessControl behind the AuthPrfPseudonym authenticator. The caller
 * is whoever holds the secret key and the blinding factor in the private
 * state.
 */
type AuthenticatedShieldedAccessControlArgs = readonly [
  callerSalt: Uint8Array,
  instanceSalt: Uint8Array,
  admin: Uint8Array,
];

const Base = createSimulator<
  ShieldedCallerPrivateState,
  Ledger,
  ReturnType<typeof shieldedCallerWitnesses<Ledger>>,
  AuthenticatedShieldedAccessControl<ShieldedCallerPrivateState>,
  AuthenticatedShieldedAccessControlArgs
>({
  contractFactory: (witnesses) =>
    new AuthenticatedShieldedAccessControl<ShieldedCallerPrivateState>(
      witnesses,
    ),
  defaultPrivateState: () => generateShieldedCallerPrivateState(),
  contractArgs: (callerSalt, instanceSalt, admin) => [
    callerSalt,
    instanceSalt,
    admin,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => shieldedCallerWitnesses<Ledger>(),
  artifactName: 'AuthenticatedShieldedAccessControl',
});

export class AuthenticatedShieldedAccessControlSimulator extends Base {
  static async create(
    callerSalt: Uint8Array,
    instanceSalt: Uint8Array,
    admin: Uint8Array,
    options: SimulatorOptions<
      ShieldedCallerPrivateState,
      ReturnType<typeof shieldedCallerWitnesses<Ledger>>
    > = {},
  ): Promise<AuthenticatedShieldedAccessControlSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [callerSalt, instanceSalt, admin],
      options,
    ) as Promise<AuthenticatedShieldedAccessControlSimulator>;
  }

  public assertOnlyRole(role: Uint8Array): Promise<[]> {
    return this.circuits.impure.assertOnlyRole(role);
  }

  public canProveRole(role: Uint8Array): Promise<boolean> {
    return this.circuits.impure.canProveRole(role);
  }

  public grantRole(
    role: Uint8Array,
    accountCommitment: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.grantRole(role, accountCommitment);
  }

  public revokeRole(
    role: Uint8Array,
    accountCommitment: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.revokeRole(role, accountCommitment);
  }

  public revokeRoleByNullifier(roleNullifier: Uint8Array): Promise<[]> {
    return this.circuits.impure.revokeRoleByNullifier(roleNullifier);
  }

  public renounceRole(
    role: Uint8Array,
    accountCommitmentConfirmation: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.renounceRole(
      role,
      accountCommitmentConfirmation,
    );
  }
}

export const INSTANCE_SALT = padTag('INSTANCE_SALT');

/**
 * Deploys a contract whose default admin is the account commitment `admin`,
 * with `user` as the active caller.
 */
export function deploy(
  admin: Uint8Array,
  user: ShieldedTestUser,
  callerSalt: Uint8Array = CALLER_SALT,
): Promise<AuthenticatedShieldedAccessControlSimulator> {
  return AuthenticatedShieldedAccessControlSimulator.create(
    callerSalt,
    INSTANCE_SALT,
    admin,
    {
      privateState: { secretKey: user.secretKey, blinding: user.blinding },
    },
  );
}

/**
 * Switches the active caller's secret key and blinding together. Pass
 * `blinding` to act under another one than the user's own.
 */
export async function actAs(
  sim: AuthenticatedShieldedAccessControlSimulator,
  user: ShieldedTestUser,
  blinding: Uint8Array = user.blinding,
): Promise<void> {
  await sim.updatePrivateState({ secretKey: user.secretKey, blinding });
}
