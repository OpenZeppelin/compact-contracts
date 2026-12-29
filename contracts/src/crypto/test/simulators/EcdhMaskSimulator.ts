import type { JubjubPoint } from '@midnightntwrk/compact-runtime-v1';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type EcdhMask_Ciphertext as Ciphertext,
  ledger,
  Contract as MockEcdhMask,
} from '../../../../artifacts/crypto/test/mocks/MockEcdhMask/contract/index.js';

export type { Ciphertext };

// The EcdhMask module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
export type EcdhMaskPrivateState = Record<string, never>;
export const EcdhMaskPrivateState: EcdhMaskPrivateState = {};
export const EcdhMaskWitnesses = () => ({});

/**
 * Type constructor args
 */
type EcdhMaskArgs = readonly [];

const EcdhMaskSimulatorBase = createSimulator<
  EcdhMaskPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof EcdhMaskWitnesses>,
  MockEcdhMask<EcdhMaskPrivateState>,
  EcdhMaskArgs
>({
  contractFactory: (witnesses) =>
    new MockEcdhMask<EcdhMaskPrivateState>(witnesses),
  defaultPrivateState: () => EcdhMaskPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => EcdhMaskWitnesses(),
  artifactName: 'MockEcdhMask',
});

/**
 * EcdhMask Simulator
 *
 * Each method is a thin pass-through to the mock's matching circuit.
 */
export class EcdhMaskSimulator extends EcdhMaskSimulatorBase {
  static async create(
    options: SimulatorOptions<
      EcdhMaskPrivateState,
      ReturnType<typeof EcdhMaskWitnesses>
    > = {},
  ): Promise<EcdhMaskSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<EcdhMaskSimulator>;
  }

  /**
   * @description Derives the masking field element from the ECDH shared point
   * and a domain-separation tag.
   */
  public kdf(sShared: JubjubPoint, domain: Uint8Array): Promise<bigint> {
    return this.circuits.impure.kdf(sShared, domain);
  }

  /** @description Digests the shared point, the secret input of `kdf`. */
  public pointDigest(sShared: JubjubPoint): Promise<Uint8Array> {
    return this.circuits.impure.pointDigest(sShared);
  }

  /** @description Derives the mask for `domain` from a point digest. */
  public kdfFromDigest(
    digest: Uint8Array,
    domain: Uint8Array,
  ): Promise<bigint> {
    return this.circuits.impure.kdfFromDigest(digest, domain);
  }

  /**
   * @description Masks `value` for `recipientPk` under ephemeral scalar `e`.
   * `e` must be fresh per ciphertext.
   */
  public encrypt(
    recipientPk: JubjubPoint,
    value: bigint,
    e: bigint,
    domain: Uint8Array,
  ): Promise<Ciphertext> {
    return this.circuits.impure.encrypt(recipientPk, value, e, domain);
  }

  /**
   * @description Recovers the masked value using the recipient's secret scalar.
   * `domain` must match the one used to encrypt.
   */
  public decrypt(
    ciphertext: Ciphertext,
    ekScalar: bigint,
    domain: Uint8Array,
  ): Promise<bigint> {
    return this.circuits.impure.decrypt(ciphertext, ekScalar, domain);
  }

  /** @description `encrypt<2>`: two values under one ephemeral. */
  public encrypt2(
    recipientPk: JubjubPoint,
    values: bigint[],
    e: bigint,
    domains: Uint8Array[],
  ): Promise<Ciphertext> {
    return this.circuits.impure.encrypt2(recipientPk, values, e, domains);
  }

  /** @description `decrypt<2>`: recovers both values of an `encrypt2` output. */
  public decrypt2(
    ciphertext: Ciphertext,
    ekScalar: bigint,
    domains: Uint8Array[],
  ): Promise<bigint[]> {
    return this.circuits.impure.decrypt2(ciphertext, ekScalar, domains);
  }

  /** @description `encrypt<4>`: four values under one ephemeral. */
  public encrypt4(
    recipientPk: JubjubPoint,
    values: bigint[],
    e: bigint,
    domains: Uint8Array[],
  ): Promise<Ciphertext> {
    return this.circuits.impure.encrypt4(recipientPk, values, e, domains);
  }

  /** @description `decrypt<4>`: recovers all four values of an `encrypt4` output. */
  public decrypt4(
    ciphertext: Ciphertext,
    ekScalar: bigint,
    domains: Uint8Array[],
  ): Promise<bigint[]> {
    return this.circuits.impure.decrypt4(ciphertext, ekScalar, domains);
  }
}
