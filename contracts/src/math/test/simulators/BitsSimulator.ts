import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockBits,
} from '../../../../artifacts/math/test/mocks/MockBits/contract/index.js';

// The Bits module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
export type BitsPrivateState = Record<string, never>;
export const BitsPrivateState: BitsPrivateState = {};
export const BitsWitnesses = () => ({});

/**
 * Type constructor args
 */
type BitsArgs = readonly [];

const BitsSimulatorBase = createSimulator<
  BitsPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof BitsWitnesses>,
  MockBits<BitsPrivateState>,
  BitsArgs
>({
  contractFactory: (witnesses) => new MockBits<BitsPrivateState>(witnesses),
  defaultPrivateState: () => BitsPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => BitsWitnesses(),
  artifactName: 'MockBits',
});

/**
 * @description A simulator implementation for testing the Bits module
 * (N = 0, 8, 64, 128, 248). `shr<N>_<k>` fixes `k` and returns the narrowest
 * result, `shr<N>To<R>` takes `k` at run time, and `exp2_<k>` fixes the
 * exponent that `exp2` takes at run time.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * The mock's pure wrappers (`Bits_shr128_126`, ...) and re-exports
 * (`Bits128_exp2`, ...) are called through the artifact's `pureCircuits`.
 */
export class BitsSimulator extends BitsSimulatorBase {
  static async create(
    options: SimulatorOptions<
      BitsPrivateState,
      ReturnType<typeof BitsWitnesses>
    > = {},
  ): Promise<BitsSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<BitsSimulator>;
  }

  public shr0_0(x: bigint): Promise<bigint> {
    return this.circuits.impure.shr0_0(x);
  }

  public shr8_8(x: bigint): Promise<bigint> {
    return this.circuits.impure.shr8_8(x);
  }

  public shr8_7(x: bigint): Promise<bigint> {
    return this.circuits.impure.shr8_7(x);
  }

  public shr8_0(x: bigint): Promise<bigint> {
    return this.circuits.impure.shr8_0(x);
  }

  public shr64_61(x: bigint): Promise<bigint> {
    return this.circuits.impure.shr64_61(x);
  }

  public shr128_126(x: bigint): Promise<bigint> {
    return this.circuits.impure.shr128_126(x);
  }

  public shr128_64(x: bigint): Promise<bigint> {
    return this.circuits.impure.shr128_64(x);
  }

  public shr248_240(x: bigint): Promise<bigint> {
    return this.circuits.impure.shr248_240(x);
  }

  public shr8To8(x: bigint, k: bigint): Promise<bigint> {
    return this.circuits.impure.shr8To8(x, k);
  }

  public shr8To3(x: bigint, k: bigint): Promise<bigint> {
    return this.circuits.impure.shr8To3(x, k);
  }

  public shr128To128(x: bigint, k: bigint): Promise<bigint> {
    return this.circuits.impure.shr128To128(x, k);
  }

  public shrMismatch(x: bigint): Promise<bigint> {
    return this.circuits.impure.shrMismatch(x);
  }

  public HALF(): Promise<bigint> {
    return this.circuits.impure.HALF();
  }

  public exp2(k: bigint): Promise<bigint> {
    return this.circuits.impure.exp2(k);
  }

  public exp2_0(): Promise<bigint> {
    return this.circuits.impure.exp2_0();
  }

  public exp2_1(): Promise<bigint> {
    return this.circuits.impure.exp2_1();
  }

  public exp2_64(): Promise<bigint> {
    return this.circuits.impure.exp2_64();
  }

  public exp2_248(): Promise<bigint> {
    return this.circuits.impure.exp2_248();
  }

  public exp2_254(): Promise<bigint> {
    return this.circuits.impure.exp2_254();
  }

  public exp2_255(): Promise<bigint> {
    return this.circuits.impure.exp2_255();
  }
}
