import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type Caller,
  ledger,
  Contract as MockAuthContractCaller,
} from '../../../../../artifacts/crypto/authentication/test/mocks/MockAuthContractCaller/contract/index.js';

/** The mock declares no witnesses, so it keeps no private state. */
export type AuthContractCallerPrivateState = Record<string, never>;
export const AuthContractCallerWitnesses = () => ({});

/**
 * Type constructor args
 */
type AuthContractCallerArgs = readonly [];

const AuthContractCallerSimulatorBase = createSimulator<
  AuthContractCallerPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof AuthContractCallerWitnesses>,
  MockAuthContractCaller<AuthContractCallerPrivateState>,
  AuthContractCallerArgs
>({
  contractFactory: (witnesses) =>
    new MockAuthContractCaller<AuthContractCallerPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => AuthContractCallerWitnesses(),
  artifactName: 'MockAuthContractCaller',
});

/**
 * AuthContractCaller Simulator
 *
 * It calls as a client does, with no caller. For any other caller use
 * `CrossContractWorld`.
 */
export class AuthContractCallerSimulator extends AuthContractCallerSimulatorBase {
  static async create(
    options: SimulatorOptions<
      AuthContractCallerPrivateState,
      ReturnType<typeof AuthContractCallerWitnesses>
    > = {},
  ): Promise<AuthContractCallerSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<AuthContractCallerSimulator>;
  }

  /** @description `AuthContractCaller.authenticate`. */
  public authenticate(): Promise<Caller> {
    return this.circuits.impure.authenticate();
  }
}

export type { Caller };
