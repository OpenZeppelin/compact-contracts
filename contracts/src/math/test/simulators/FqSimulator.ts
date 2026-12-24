import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockFq,
} from '../../../../artifacts/math/test/mocks/MockFq/contract/index.js';

// The Fq module is stateless and declares no witnesses, so the private state
// and witness set are both empty.
export type FqPrivateState = Record<string, never>;
export const FqPrivateState: FqPrivateState = {};
export const FqWitnesses = () => ({});

/**
 * Type constructor args
 */
type FqArgs = readonly [];

const FqSimulatorBase = createSimulator<
  FqPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof FqWitnesses>,
  MockFq<FqPrivateState>,
  FqArgs
>({
  contractFactory: (witnesses) => new MockFq<FqPrivateState>(witnesses),
  defaultPrivateState: () => FqPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => FqWitnesses(),
  artifactName: 'MockFq',
});

/**
 * @description A simulator implementation for testing the Fq module.
 * `pow_<e>` and `exp2_<e>` fix the exponent that `pow` and `exp2` take at run
 * time.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * The mock's re-exports (`Fq_pow`, ...) are called through the artifact's
 * `pureCircuits`.
 */
export class FqSimulator extends FqSimulatorBase {
  static async create(
    options: SimulatorOptions<
      FqPrivateState,
      ReturnType<typeof FqWitnesses>
    > = {},
  ): Promise<FqSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<FqSimulator>;
  }

  public TWO_INV(): Promise<bigint> {
    return this.circuits.impure.TWO_INV();
  }

  public pow(base: bigint, exponent: bigint): Promise<bigint> {
    return this.circuits.impure.pow(base, exponent);
  }

  public pow_0(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow_0(base);
  }

  public pow_1(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow_1(base);
  }

  public pow_5(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow_5(base);
  }

  public pow_255(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow_255(base);
  }

  public exp2(exponent: bigint): Promise<bigint> {
    return this.circuits.impure.exp2(exponent);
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
