import type { JubjubPoint } from '@midnight-ntwrk/compact-runtime';
import {
  type ContractAddress,
  createSimulator,
  type Either,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockAuthJubjubSchnorr,
  type JubjubSchnorr_Signature as Signature,
} from '../../../../../artifacts/crypto/authentication/test/mocks/MockAuthJubjubSchnorr/contract/index.js';

/** `Identifier`: `left` for a key, `right` for a contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

/** `Caller`: a caller an authenticator produced. */
export type Caller = { identifier: Identifier };

/** The mock declares no witnesses, so it keeps no private state. */
export type AuthJubjubSchnorrPrivateState = Record<string, never>;

export const AuthJubjubSchnorrWitnesses = () => ({});

type AuthJubjubSchnorrArgs = readonly [];

const AuthJubjubSchnorrSimulatorBase = createSimulator<
  AuthJubjubSchnorrPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof AuthJubjubSchnorrWitnesses>,
  MockAuthJubjubSchnorr<AuthJubjubSchnorrPrivateState>,
  AuthJubjubSchnorrArgs
>({
  contractFactory: (witnesses) =>
    new MockAuthJubjubSchnorr<AuthJubjubSchnorrPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => AuthJubjubSchnorrWitnesses(),
  artifactName: 'MockAuthJubjubSchnorr',
});

/** Thin pass-throughs to the mock's circuits. */
export class AuthJubjubSchnorrSimulator extends AuthJubjubSchnorrSimulatorBase {
  static async create(
    options: SimulatorOptions<
      AuthJubjubSchnorrPrivateState,
      ReturnType<typeof AuthJubjubSchnorrWitnesses>
    > = {},
  ): Promise<AuthJubjubSchnorrSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<AuthJubjubSchnorrSimulator>;
  }

  /** @description `AuthJubjubSchnorr.authenticate<Bytes<32>>`. */
  public authenticate(
    salt: Uint8Array,
    pk: JubjubPoint,
    signature: Signature,
    message: Uint8Array,
  ): Promise<Caller> {
    return this.circuits.impure.authenticate(salt, pk, signature, message);
  }

  /** @description `AuthJubjubSchnorr.authenticate<Split>`, `Split { half, amount }`. */
  public authenticateOfSplit(
    salt: Uint8Array,
    pk: JubjubPoint,
    signature: Signature,
    half: Uint8Array,
    amount: bigint,
  ): Promise<Caller> {
    return this.circuits.impure.authenticateOfSplit(
      salt,
      pk,
      signature,
      half,
      amount,
    );
  }

  /** @description `AuthJubjubSchnorr.authenticate<Tagged>` under the tag `MockAuthJubjubSchnorr:a`. */
  public authenticateOfTaggedA(
    salt: Uint8Array,
    pk: JubjubPoint,
    signature: Signature,
    body: Uint8Array,
  ): Promise<Caller> {
    return this.circuits.impure.authenticateOfTaggedA(
      salt,
      pk,
      signature,
      body,
    );
  }

  /** @description `AuthJubjubSchnorr.authenticate<Tagged>` under the tag `MockAuthJubjubSchnorr:b`. */
  public authenticateOfTaggedB(
    salt: Uint8Array,
    pk: JubjubPoint,
    signature: Signature,
    body: Uint8Array,
  ): Promise<Caller> {
    return this.circuits.impure.authenticateOfTaggedB(
      salt,
      pk,
      signature,
      body,
    );
  }

  /** @description `AuthJubjubSchnorr.authenticateForThisContract<Bytes<32>>`. */
  public authenticateForThisContract(
    pk: JubjubPoint,
    signature: Signature,
    message: Uint8Array,
  ): Promise<Caller> {
    return this.circuits.impure.authenticateForThisContract(
      pk,
      signature,
      message,
    );
  }

  /** @description `AuthJubjubSchnorr.challenge<Bytes<32>>`. */
  public challenge(
    contractAddress: ContractAddress,
    r: JubjubPoint,
    pk: JubjubPoint,
    message: Uint8Array,
    grindNonce: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.pure.challenge(
      contractAddress,
      r,
      pk,
      message,
      grindNonce,
    );
  }

  /** @description `AuthJubjubSchnorr.deriveIdentifier`. */
  public deriveIdentifier(
    salt: Uint8Array,
    pk: JubjubPoint,
  ): Promise<Identifier> {
    return this.circuits.pure.AuthJubjubSchnorr_deriveIdentifier(salt, pk);
  }
}
