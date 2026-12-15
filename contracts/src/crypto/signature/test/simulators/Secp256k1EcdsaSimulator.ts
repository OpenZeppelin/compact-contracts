import type { Secp256k1Point } from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import type { EcdsaSignature } from '#test-utils/fixtures/ecdsa.js';
import {
  ledger,
  Contract as MockSecp256k1Ecdsa,
} from '../../../../../artifacts/crypto/signature/test/mocks/MockSecp256k1Ecdsa/contract/index.js';

// The Secp256k1Ecdsa module is stateless and declares no witnesses, so the
// private state and witness set are both empty.
export type Secp256k1EcdsaPrivateState = Record<string, never>;
export const Secp256k1EcdsaPrivateState: Secp256k1EcdsaPrivateState = {};
export const Secp256k1EcdsaWitnesses = () => ({});

/**
 * Type constructor args
 */
type Secp256k1EcdsaArgs = readonly [];

const Secp256k1EcdsaSimulatorBase = createSimulator<
  Secp256k1EcdsaPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof Secp256k1EcdsaWitnesses>,
  MockSecp256k1Ecdsa<Secp256k1EcdsaPrivateState>,
  Secp256k1EcdsaArgs
>({
  contractFactory: (witnesses) =>
    new MockSecp256k1Ecdsa<Secp256k1EcdsaPrivateState>(witnesses),
  defaultPrivateState: () => Secp256k1EcdsaPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Secp256k1EcdsaWitnesses(),
  artifactName: 'MockSecp256k1Ecdsa',
});

/**
 * Secp256k1Ecdsa Simulator
 */
export class Secp256k1EcdsaSimulator extends Secp256k1EcdsaSimulatorBase {
  static async create(
    options: SimulatorOptions<
      Secp256k1EcdsaPrivateState,
      ReturnType<typeof Secp256k1EcdsaWitnesses>
    > = {},
  ): Promise<Secp256k1EcdsaSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<Secp256k1EcdsaSimulator>;
  }

  /**
   * @description Whether `s <= n/2`, the canonical half of the scalar range.
   */
  public isLowS(s: bigint): Promise<boolean> {
    return this.circuits.impure.isLowS(s);
  }

  /**
   * @description Asserts `sig` is in canonical low-s form. Throws otherwise.
   */
  public assertLowS(sig: EcdsaSignature): Promise<[]> {
    return this.circuits.impure.assertLowS(sig);
  }

  /**
   * @description Verifies `sig` over `msgHash` under `pk` and rejects the
   * high-s encoding. Returns false rather than throwing.
   */
  public verifyLowS(
    msgHash: Uint8Array,
    sig: EcdsaSignature,
    pk: Secp256k1Point,
  ): Promise<boolean> {
    return this.circuits.impure.verifyLowS(msgHash, sig, pk);
  }
}
