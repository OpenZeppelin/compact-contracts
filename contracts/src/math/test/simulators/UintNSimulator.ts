import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockUintN,
} from '../../../../artifacts/math/test/mocks/MockUintN/contract/index.js';

// The UintN module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
export type UintNPrivateState = Record<string, never>;
export const UintNPrivateState: UintNPrivateState = {};
export const UintNWitnesses = () => ({});

/**
 * Type constructor args
 */
type UintNArgs = readonly [];

const UintNSimulatorBase = createSimulator<
  UintNPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof UintNWitnesses>,
  MockUintN<UintNPrivateState>,
  UintNArgs
>({
  contractFactory: (witnesses) => new MockUintN<UintNPrivateState>(witnesses),
  defaultPrivateState: () => UintNPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => UintNWitnesses(),
  artifactName: 'MockUintN',
});

/**
 * @description A simulator implementation for testing UintN's sums, `MAX`,
 * `min` and `max` (N = 0, 1, 7, 8, 64, 247, 248) and `pow` (N = 0, 7, 8, 64,
 * 84, 85, 248). The simulators in `UintNFixedWidthSimulators.ts` cover the rest of the
 * module.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * `pow<N>_<e>` fixes the exponent, `pow<N>` takes it at run time. The pure
 * re-exports (`U8_wrappingAdd`, `U8_mul`, ...) are called through the
 * artifact's `pureCircuits`, which also hold the products, divisions and roots
 * at the narrow widths and at 129 bits.
 */
export class UintNSimulator extends UintNSimulatorBase {
  static async create(
    options: SimulatorOptions<
      UintNPrivateState,
      ReturnType<typeof UintNWitnesses>
    > = {},
  ): Promise<UintNSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<UintNSimulator>;
  }

  ////////////////////////////////////////////////////////////////
  // N = 0
  ////////////////////////////////////////////////////////////////

  public MAX_0(): Promise<bigint> {
    return this.circuits.impure.MAX_0();
  }

  public add0(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.add0(a, b);
  }

  public sub0(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.sub0(a, b);
  }

  public wrappingAdd0(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingAdd0(a, b);
  }

  public wrappingSub0(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingSub0(a, b);
  }

  public min0(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.min0(a, b);
  }

  public max0(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.max0(a, b);
  }

  public pow0_0(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow0_0(base);
  }

  public pow0_3(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow0_3(base);
  }

  ////////////////////////////////////////////////////////////////
  // N = 1
  ////////////////////////////////////////////////////////////////

  public MAX_1(): Promise<bigint> {
    return this.circuits.impure.MAX_1();
  }

  public add1(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.add1(a, b);
  }

  public sub1(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.sub1(a, b);
  }

  public wrappingAdd1(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingAdd1(a, b);
  }

  public wrappingSub1(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingSub1(a, b);
  }

  public min1(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.min1(a, b);
  }

  public max1(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.max1(a, b);
  }

  ////////////////////////////////////////////////////////////////
  // N = 7
  ////////////////////////////////////////////////////////////////

  public MAX_7(): Promise<bigint> {
    return this.circuits.impure.MAX_7();
  }

  public add7(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.add7(a, b);
  }

  public sub7(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.sub7(a, b);
  }

  public wrappingAdd7(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingAdd7(a, b);
  }

  public wrappingSub7(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingSub7(a, b);
  }

  public min7(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.min7(a, b);
  }

  public max7(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.max7(a, b);
  }

  public pow7_3(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow7_3(base);
  }

  ////////////////////////////////////////////////////////////////
  // N = 8
  ////////////////////////////////////////////////////////////////

  public MAX_8(): Promise<bigint> {
    return this.circuits.impure.MAX_8();
  }

  public add8(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.add8(a, b);
  }

  public sub8(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.sub8(a, b);
  }

  public wrappingAdd8(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingAdd8(a, b);
  }

  public wrappingSub8(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingSub8(a, b);
  }

  public min8(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.min8(a, b);
  }

  public max8(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.max8(a, b);
  }

  public pow8_0(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow8_0(base);
  }

  public pow8_1(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow8_1(base);
  }

  public pow8_2(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow8_2(base);
  }

  public pow8_5(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow8_5(base);
  }

  public pow8(base: bigint, exponent: bigint): Promise<bigint> {
    return this.circuits.impure.pow8(base, exponent);
  }

  ////////////////////////////////////////////////////////////////
  // N = 64
  ////////////////////////////////////////////////////////////////

  public MAX_64(): Promise<bigint> {
    return this.circuits.impure.MAX_64();
  }

  public add64(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.add64(a, b);
  }

  public sub64(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.sub64(a, b);
  }

  public wrappingAdd64(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingAdd64(a, b);
  }

  public wrappingSub64(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingSub64(a, b);
  }

  public min64(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.min64(a, b);
  }

  public max64(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.max64(a, b);
  }

  public pow64_2(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow64_2(base);
  }

  public pow64_3(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow64_3(base);
  }

  public pow64_18(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow64_18(base);
  }

  ////////////////////////////////////////////////////////////////
  // N = 84
  ////////////////////////////////////////////////////////////////

  public pow84_3(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow84_3(base);
  }

  ////////////////////////////////////////////////////////////////
  // N = 85
  ////////////////////////////////////////////////////////////////

  public pow85_3(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow85_3(base);
  }

  ////////////////////////////////////////////////////////////////
  // N = 247
  ////////////////////////////////////////////////////////////////

  public MAX_247(): Promise<bigint> {
    return this.circuits.impure.MAX_247();
  }

  public add247(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.add247(a, b);
  }

  public sub247(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.sub247(a, b);
  }

  public wrappingAdd247(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingAdd247(a, b);
  }

  public wrappingSub247(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingSub247(a, b);
  }

  public min247(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.min247(a, b);
  }

  public max247(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.max247(a, b);
  }

  ////////////////////////////////////////////////////////////////
  // N = 248
  ////////////////////////////////////////////////////////////////

  public MAX_248(): Promise<bigint> {
    return this.circuits.impure.MAX_248();
  }

  public add248(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.add248(a, b);
  }

  public sub248(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.sub248(a, b);
  }

  public wrappingAdd248(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingAdd248(a, b);
  }

  public wrappingSub248(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.wrappingSub248(a, b);
  }

  public min248(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.min248(a, b);
  }

  public max248(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.max248(a, b);
  }

  public pow248_1(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow248_1(base);
  }

  public pow248_2(base: bigint): Promise<bigint> {
    return this.circuits.impure.pow248_2(base);
  }
}
