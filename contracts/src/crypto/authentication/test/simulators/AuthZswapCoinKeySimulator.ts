import {
  type ContractAddress,
  createSimulator,
  type Either,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockAuthZswapCoinKey,
  type ZswapCoinPublicKey,
} from '../../../../../artifacts/crypto/authentication/test/mocks/MockAuthZswapCoinKey/contract/index.js';

/** `Identifier`: a `left` public key or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

/** `Caller`: a caller an authenticator produced. */
export type Caller = { identifier: Identifier };

/** The mock declares no witnesses, so it keeps no private state. */
export type AuthZswapCoinKeyPrivateState = Record<string, never>;
export const AuthZswapCoinKeyWitnesses = () => ({});

type AuthZswapCoinKeyArgs = readonly [];

const AuthZswapCoinKeySimulatorBase = createSimulator<
  AuthZswapCoinKeyPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof AuthZswapCoinKeyWitnesses>,
  MockAuthZswapCoinKey<AuthZswapCoinKeyPrivateState>,
  AuthZswapCoinKeyArgs
>({
  contractFactory: (witnesses) =>
    new MockAuthZswapCoinKey<AuthZswapCoinKeyPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => AuthZswapCoinKeyWitnesses(),
  artifactName: 'MockAuthZswapCoinKey',
});

/** Thin pass-throughs to the mock's circuits. The secret key is an argument. */
export class AuthZswapCoinKeySimulator extends AuthZswapCoinKeySimulatorBase {
  static async create(
    options: SimulatorOptions<
      AuthZswapCoinKeyPrivateState,
      ReturnType<typeof AuthZswapCoinKeyWitnesses>
    > = {},
  ): Promise<AuthZswapCoinKeySimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<AuthZswapCoinKeySimulator>;
  }

  /** @description `AuthZswapCoinKey.authenticate`. */
  public authenticate(secretKey: Uint8Array): Promise<Caller> {
    return this.circuits.impure.authenticate(secretKey);
  }

  /** @description `AuthZswapCoinKey.deriveIdentifier`. */
  public deriveIdentifier(secretKey: Uint8Array): Promise<Identifier> {
    return this.circuits.pure.deriveIdentifier(secretKey);
  }

  /** @description `AuthZswapCoinKey.deriveCoinPublicKey`. */
  public deriveCoinPublicKey(
    secretKey: Uint8Array,
  ): Promise<ZswapCoinPublicKey> {
    return this.circuits.pure.deriveCoinPublicKey(secretKey);
  }

  /** @description `AuthZswapCoinKey.identifierOf`. */
  public identifierOf(coinPublicKey: ZswapCoinPublicKey): Promise<Identifier> {
    return this.circuits.pure.identifierOf(coinPublicKey);
  }
}
