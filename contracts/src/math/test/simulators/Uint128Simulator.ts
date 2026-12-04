import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockUint128,
} from '../../../../artifacts/math/test/mocks/MockUint128/contract/index.js';
import {
  type DivRem,
  type Halves,
  Uint128PrivateState,
  Uint128Witnesses,
} from '../witnesses/Uint128Witnesses.js';

/**
 * Type constructor args
 */
type Uint128Args = readonly [];

const Uint128SimulatorBase = createSimulator<
  Uint128PrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof Uint128Witnesses>,
  MockUint128<Uint128PrivateState>,
  Uint128Args
>({
  contractFactory: (witnesses) =>
    new MockUint128<Uint128PrivateState>(witnesses),
  defaultPrivateState: () => Uint128PrivateState.honest(),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Uint128Witnesses(),
  artifactName: 'MockUint128',
});

/**
 * @description A simulator implementation for testing the Uint128 module.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * The pure re-exports (`Uint128_min`, `Uint128_max`) are called through the
 * artifact's `pureCircuits`. The witness answers come from the private
 * state: honest by default, forced through the `lie*` helpers.
 */
export class Uint128Simulator extends Uint128SimulatorBase {
  static async create(
    options: SimulatorOptions<
      Uint128PrivateState,
      ReturnType<typeof Uint128Witnesses>
    > = {},
  ): Promise<Uint128Simulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<Uint128Simulator>;
  }

  /** @description Makes every witness compute its answer again. */
  public async beHonest(): Promise<void> {
    await this.setPrivateState(Uint128PrivateState.honest());
  }

  /** @description Makes `wit_Uint128Halves` return `halves` on its next calls. */
  public async lieHalves(halves: Halves): Promise<void> {
    await this.setPrivateState(Uint128PrivateState.withHalves(halves));
  }

  /** @description Makes `wit_Uint128DivRem` return `divRem` on its next calls. */
  public async lieDivRem(divRem: DivRem): Promise<void> {
    await this.setPrivateState(Uint128PrivateState.withDivRem(divRem));
  }

  /** @description Makes `wit_Uint128Sqrt` return `root` on its next calls. */
  public async lieSqrt(root: bigint): Promise<void> {
    await this.setPrivateState(Uint128PrivateState.withSqrt(root));
  }

  /** @description `Uint128.halves`. */
  public halves(x: bigint): Promise<Halves> {
    return this.circuits.impure.halves(x);
  }

  /** @description `Uint128.mulChecked`. */
  public mulChecked(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.mulChecked(a, b);
  }

  /** @description `Uint128.divRem`. */
  public divRem(a: bigint, b: bigint): Promise<DivRem> {
    return this.circuits.impure.divRem(a, b);
  }

  /** @description `Uint128.div`. */
  public div(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.div(a, b);
  }

  /** @description `Uint128.rem`. */
  public rem(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.rem(a, b);
  }

  /** @description `Uint128.isMultiple`. */
  public isMultiple(a: bigint, b: bigint): Promise<boolean> {
    return this.circuits.impure.isMultiple(a, b);
  }

  /** @description `Uint128.sqrt`. */
  public sqrt(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt(n);
  }

  /** @description `Uint128.min`. */
  public min(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.min(a, b);
  }

  /** @description `Uint128.max`. */
  public max(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.max(a, b);
  }
}
