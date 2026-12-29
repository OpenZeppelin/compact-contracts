import type { JubjubPoint } from '@midnightntwrk/compact-runtime-v1';
import {
  type ContractAddress,
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  Choice,
  type DigestAndNonce,
  type EncodingSample,
  ledger,
  Contract as MockJubjubSchnorr,
  type JubjubSchnorr_Signature as Signature,
} from '../../../../../artifacts/crypto/signature/test/mocks/MockJubjubSchnorr/contract/index.js';

export type { DigestAndNonce, EncodingSample, Signature };
export { Choice };

/** The mock declares no witnesses, so it keeps no private state. */
export type JubjubSchnorrPrivateState = Record<string, never>;
export const JubjubSchnorrWitnesses = () => ({});

/**
 * Type constructor args
 */
type JubjubSchnorrArgs = readonly [];

const JubjubSchnorrSimulatorBase = createSimulator<
  JubjubSchnorrPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof JubjubSchnorrWitnesses>,
  MockJubjubSchnorr<JubjubSchnorrPrivateState>,
  JubjubSchnorrArgs
>({
  contractFactory: (witnesses) =>
    new MockJubjubSchnorr<JubjubSchnorrPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => JubjubSchnorrWitnesses(),
  artifactName: 'MockJubjubSchnorr',
});

/**
 * JubjubSchnorr Simulator
 *
 * Each method is a thin pass-through to the mock's matching circuit, one per
 * instantiation of a generic module circuit.
 */
export class JubjubSchnorrSimulator extends JubjubSchnorrSimulatorBase {
  static async create(
    options: SimulatorOptions<
      JubjubSchnorrPrivateState,
      ReturnType<typeof JubjubSchnorrWitnesses>
    > = {},
  ): Promise<JubjubSchnorrSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<JubjubSchnorrSimulator>;
  }

  /** @description `JubjubSchnorr.verify<Bytes<32>, Bytes<32>>`. */
  public verifyOfBytes32(
    domain: Uint8Array,
    pk: JubjubPoint,
    signature: Signature,
    message: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.verifyOfBytes32(domain, pk, signature, message);
  }

  /** @description `JubjubSchnorr.verify<Bytes<21>, Bytes<32>>`. */
  public verifyWithBytes21Domain(
    domain: Uint8Array,
    pk: JubjubPoint,
    signature: Signature,
    message: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.verifyWithBytes21Domain(
      domain,
      pk,
      signature,
      message,
    );
  }

  /** @description `JubjubSchnorr.verify` under a tag-then-address domain. */
  public verifyWithAddressDomain(
    tag: Uint8Array,
    contractAddress: ContractAddress,
    pk: JubjubPoint,
    signature: Signature,
    message: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.verifyWithAddressDomain(
      tag,
      contractAddress,
      pk,
      signature,
      message,
    );
  }

  /** @description `JubjubSchnorr.verify<[], Bytes<32>>`. */
  public verifyWithNoDomain(
    pk: JubjubPoint,
    signature: Signature,
    message: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.verifyWithNoDomain(pk, signature, message);
  }

  /**
   * @description `JubjubSchnorr.verify` with a `DigestAndNonce` message under
   * a tag-then-address domain.
   */
  public verifyOfDigestAndNonceWithAddressDomain(
    tag: Uint8Array,
    contractAddress: ContractAddress,
    pk: JubjubPoint,
    signature: Signature,
    message: DigestAndNonce,
  ): Promise<[]> {
    return this.circuits.impure.verifyOfDigestAndNonceWithAddressDomain(
      tag,
      contractAddress,
      pk,
      signature,
      message,
    );
  }

  /** @description `JubjubSchnorr.verify<Bytes<32>, EncodingSample>`. */
  public verifyOfEncodingSample(
    domain: Uint8Array,
    pk: JubjubPoint,
    signature: Signature,
    message: EncodingSample,
  ): Promise<[]> {
    return this.circuits.impure.verifyOfEncodingSample(
      domain,
      pk,
      signature,
      message,
    );
  }

  /** @description `JubjubSchnorr.challenge<Bytes<32>, Bytes<32>>`. */
  public challengeOfBytes32(
    domain: Uint8Array,
    r: JubjubPoint,
    pk: JubjubPoint,
    message: Uint8Array,
    grindNonce: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.pure.challengeOfBytes32(
      domain,
      r,
      pk,
      message,
      grindNonce,
    );
  }

  /** @description `JubjubSchnorr.challenge<Bytes<21>, Bytes<32>>`. */
  public challengeWithBytes21Domain(
    domain: Uint8Array,
    r: JubjubPoint,
    pk: JubjubPoint,
    message: Uint8Array,
    grindNonce: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.pure.challengeWithBytes21Domain(
      domain,
      r,
      pk,
      message,
      grindNonce,
    );
  }

  /** @description `JubjubSchnorr.challenge` under a tag-then-address domain. */
  public challengeWithAddressDomain(
    tag: Uint8Array,
    contractAddress: ContractAddress,
    r: JubjubPoint,
    pk: JubjubPoint,
    message: Uint8Array,
    grindNonce: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.pure.challengeWithAddressDomain(
      tag,
      contractAddress,
      r,
      pk,
      message,
      grindNonce,
    );
  }

  /** @description `JubjubSchnorr.challenge<[], Bytes<32>>`. */
  public challengeWithNoDomain(
    r: JubjubPoint,
    pk: JubjubPoint,
    message: Uint8Array,
    grindNonce: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.pure.challengeWithNoDomain(r, pk, message, grindNonce);
  }

  /**
   * @description `JubjubSchnorr.challenge` with a `DigestAndNonce` message
   * under a tag-then-address domain.
   */
  public challengeOfDigestAndNonceWithAddressDomain(
    tag: Uint8Array,
    contractAddress: ContractAddress,
    r: JubjubPoint,
    pk: JubjubPoint,
    message: DigestAndNonce,
    grindNonce: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.pure.challengeOfDigestAndNonceWithAddressDomain(
      tag,
      contractAddress,
      r,
      pk,
      message,
      grindNonce,
    );
  }

  /** @description `JubjubSchnorr.challenge<Bytes<32>, EncodingSample>`. */
  public challengeOfEncodingSample(
    domain: Uint8Array,
    r: JubjubPoint,
    pk: JubjubPoint,
    message: EncodingSample,
    grindNonce: bigint,
  ): Promise<Uint8Array> {
    return this.circuits.pure.challengeOfEncodingSample(
      domain,
      r,
      pk,
      message,
      grindNonce,
    );
  }

  /** @description `JubjubSchnorr.validatePublicKey`. */
  public validatePublicKey(pk: JubjubPoint): Promise<[]> {
    return this.circuits.impure.validatePublicKey(pk);
  }
}
