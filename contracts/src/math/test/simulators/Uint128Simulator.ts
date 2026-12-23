import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockUint128,
} from '../../../../artifacts/math/test/mocks/MockUint128/contract/index.js';

// The Uint128 module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
export type Uint128PrivateState = Record<string, never>;
export const Uint128PrivateState: Uint128PrivateState = {};
export const Uint128Witnesses = () => ({});

/** `Uint128.Limbs` as the bindings pass it. */
export type Limbs = {
  low: bigint;
  high: bigint;
};

/** `Uint128.Uint256` as the bindings pass it. */
export type Uint256 = {
  low: bigint;
  high: bigint;
};

/** `Uint128.DivRem` as the bindings pass it. */
export type DivRem = {
  quotient: bigint;
  remainder: bigint;
};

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
  defaultPrivateState: () => Uint128PrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Uint128Witnesses(),
  artifactName: 'MockUint128',
});

/**
 * @description A simulator implementation for testing the Uint128 module.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * The pure re-exports (`Uint128_divRem`, ...) are called through the
 * artifact's `pureCircuits`.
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

  /** @description `Uint128.toLimbs`. */
  public toLimbs(x: bigint): Promise<Limbs> {
    return this.circuits.impure.toLimbs(x);
  }

  /** @description `Uint128.verifyLimbs`. */
  public verifyLimbs(x: bigint, limbs: Limbs): Promise<[]> {
    return this.circuits.impure.verifyLimbs(x, limbs);
  }

  /** @description `Uint128.mul`. */
  public mul(a: bigint, b: bigint): Promise<Uint256> {
    return this.circuits.impure.mul(a, b);
  }

  /** @description `Uint128.verifyMul`. */
  public verifyMul(a: bigint, b: bigint, product: Uint256): Promise<[]> {
    return this.circuits.impure.verifyMul(a, b, product);
  }

  /** @description `Uint128.mulChecked`. */
  public mulChecked(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.mulChecked(a, b);
  }

  /** @description `Uint128.divRem`. */
  public divRem(a: bigint, b: bigint): Promise<DivRem> {
    return this.circuits.impure.divRem(a, b);
  }

  /** @description `Uint128.verifyDivRem`. */
  public verifyDivRem(a: bigint, b: bigint, result: DivRem): Promise<[]> {
    return this.circuits.impure.verifyDivRem(a, b, result);
  }

  /** @description `Uint128.div`. */
  public div(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.div(a, b);
  }

  /** @description `Uint128.verifyDiv`. */
  public verifyDiv(a: bigint, b: bigint, quotient: bigint): Promise<[]> {
    return this.circuits.impure.verifyDiv(a, b, quotient);
  }

  /** @description `Uint128.rem`. */
  public rem(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.rem(a, b);
  }

  /** @description `Uint128.sqrt`. */
  public sqrt(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt(n);
  }

  /** @description `Uint128.verifySqrt`. */
  public verifySqrt(n: bigint, root: bigint): Promise<[]> {
    return this.circuits.impure.verifySqrt(n, root);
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
