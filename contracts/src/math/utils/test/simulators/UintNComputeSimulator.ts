import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type C128_DivRem,
  ledger,
  Contract as MockUintNCompute,
} from '../../../../../artifacts/math/utils/test/mocks/MockUintNCompute/contract/index.js';

/** `UintNCompute.DivRem` as the bindings pass it, the same at every width. */
export type DivRem = C128_DivRem;

// The UintNCompute module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
export type UintNComputePrivateState = Record<string, never>;
export const UintNComputePrivateState: UintNComputePrivateState = {};
export const UintNComputeWitnesses = () => ({});

/**
 * Type constructor args
 */
type UintNComputeArgs = readonly [];

const UintNComputeSimulatorBase = createSimulator<
  UintNComputePrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof UintNComputeWitnesses>,
  MockUintNCompute<UintNComputePrivateState>,
  UintNComputeArgs
>({
  contractFactory: (witnesses) =>
    new MockUintNCompute<UintNComputePrivateState>(witnesses),
  defaultPrivateState: () => UintNComputePrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => UintNComputeWitnesses(),
  artifactName: 'MockUintNCompute',
});

/**
 * @description A simulator implementation for testing the UintNCompute
 * module at N = 2, 8, 64, 128 and 164, and at sizes whose H is not N / 2:
 * `sqrt8H3` is `UintNCompute<8, 3>.sqrt`.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * The pure re-exports (`C8_divRem`, ...) are called through the artifact's
 * `pureCircuits`.
 */
export class UintNComputeSimulator extends UintNComputeSimulatorBase {
  static async create(
    options: SimulatorOptions<
      UintNComputePrivateState,
      ReturnType<typeof UintNComputeWitnesses>
    > = {},
  ): Promise<UintNComputeSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<UintNComputeSimulator>;
  }

  public divRem2(a: bigint, b: bigint): Promise<DivRem> {
    return this.circuits.impure.divRem2(a, b);
  }

  public sqrt2(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt2(n);
  }

  public divRem8(a: bigint, b: bigint): Promise<DivRem> {
    return this.circuits.impure.divRem8(a, b);
  }

  public sqrt8(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt8(n);
  }

  public divRem64(a: bigint, b: bigint): Promise<DivRem> {
    return this.circuits.impure.divRem64(a, b);
  }

  public sqrt64(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt64(n);
  }

  public divRem128(a: bigint, b: bigint): Promise<DivRem> {
    return this.circuits.impure.divRem128(a, b);
  }

  public sqrt128(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt128(n);
  }

  public divRem164(a: bigint, b: bigint): Promise<DivRem> {
    return this.circuits.impure.divRem164(a, b);
  }

  public sqrt164(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt164(n);
  }

  public divRem8H0(a: bigint, b: bigint): Promise<DivRem> {
    return this.circuits.impure.divRem8H0(a, b);
  }

  public sqrt8H0(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt8H0(n);
  }

  public sqrt8H3(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt8H3(n);
  }

  public sqrt8H5(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt8H5(n);
  }

  public sqrt9H4(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt9H4(n);
  }
}
