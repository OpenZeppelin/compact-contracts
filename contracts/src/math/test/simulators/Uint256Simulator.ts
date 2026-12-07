import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockUint256,
} from '../../../../artifacts/math/test/mocks/MockUint256/contract/index.js';

// The Uint256 module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
export type Uint256PrivateState = Record<string, never>;
export const Uint256PrivateState: Uint256PrivateState = {};
export const Uint256Witnesses = () => ({});

/** `Uint256.Uint256` as the bindings pass it: `hi * 2^128 + lo`. */
export type Uint256 = {
  lo: bigint;
  hi: bigint;
};

/** `Uint256.DivRem` as the bindings pass it. */
export type DivRem = {
  quotient: Uint256;
  remainder: Uint256;
};

/**
 * Type constructor args
 */
type Uint256Args = readonly [];

const Uint256SimulatorBase = createSimulator<
  Uint256PrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof Uint256Witnesses>,
  MockUint256<Uint256PrivateState>,
  Uint256Args
>({
  contractFactory: (witnesses) =>
    new MockUint256<Uint256PrivateState>(witnesses),
  defaultPrivateState: () => Uint256PrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Uint256Witnesses(),
  artifactName: 'MockUint256',
});

/**
 * @description A simulator implementation for testing the Uint256 module.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * The pure re-exports (`Uint256_add`, ...) are called through the artifact's
 * `pureCircuits`.
 */
export class Uint256Simulator extends Uint256SimulatorBase {
  static async create(
    options: SimulatorOptions<
      Uint256PrivateState,
      ReturnType<typeof Uint256Witnesses>
    > = {},
  ): Promise<Uint256Simulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<Uint256Simulator>;
  }

  /** @description `Uint256.fromUint128`. */
  public fromUint128(x: bigint): Promise<Uint256> {
    return this.circuits.impure.fromUint128(x);
  }

  /** @description `Uint256.isZero`. */
  public isZero(x: Uint256): Promise<boolean> {
    return this.circuits.impure.isZero(x);
  }

  /** @description `Uint256.eq`. */
  public eq(a: Uint256, b: Uint256): Promise<boolean> {
    return this.circuits.impure.eq(a, b);
  }

  /** @description `Uint256.lt`. */
  public lt(a: Uint256, b: Uint256): Promise<boolean> {
    return this.circuits.impure.lt(a, b);
  }

  /** @description `Uint256.lte`. */
  public lte(a: Uint256, b: Uint256): Promise<boolean> {
    return this.circuits.impure.lte(a, b);
  }

  /** @description `Uint256.gt`. */
  public gt(a: Uint256, b: Uint256): Promise<boolean> {
    return this.circuits.impure.gt(a, b);
  }

  /** @description `Uint256.gte`. */
  public gte(a: Uint256, b: Uint256): Promise<boolean> {
    return this.circuits.impure.gte(a, b);
  }

  /** @description `Uint256.min`. */
  public min(a: Uint256, b: Uint256): Promise<Uint256> {
    return this.circuits.impure.min(a, b);
  }

  /** @description `Uint256.max`. */
  public max(a: Uint256, b: Uint256): Promise<Uint256> {
    return this.circuits.impure.max(a, b);
  }

  /** @description `Uint256.add`. */
  public add(a: Uint256, b: Uint256): Promise<Uint256> {
    return this.circuits.impure.add(a, b);
  }

  /** @description `Uint256.sub`. */
  public sub(a: Uint256, b: Uint256): Promise<Uint256> {
    return this.circuits.impure.sub(a, b);
  }

  /** @description `Uint256.mulWide`. */
  public mulWide(a: bigint, b: bigint): Promise<Uint256> {
    return this.circuits.impure.mulWide(a, b);
  }

  /** @description `Uint256.verifyMulWide`. */
  public verifyMulWide(a: bigint, b: bigint, product: Uint256): Promise<[]> {
    return this.circuits.impure.verifyMulWide(a, b, product);
  }

  /** @description `Uint256.mul`. */
  public mul(a: Uint256, b: Uint256): Promise<Uint256> {
    return this.circuits.impure.mul(a, b);
  }

  /** @description `Uint256.verifyMul`. */
  public verifyMul(a: Uint256, b: Uint256, product: Uint256): Promise<[]> {
    return this.circuits.impure.verifyMul(a, b, product);
  }

  /** @description `Uint256.verifyDivRem`. */
  public verifyDivRem(a: Uint256, b: Uint256, result: DivRem): Promise<[]> {
    return this.circuits.impure.verifyDivRem(a, b, result);
  }

  /** @description `Uint256.verifySqrt`. */
  public verifySqrt(n: Uint256, root: bigint, square: Uint256): Promise<[]> {
    return this.circuits.impure.verifySqrt(n, root, square);
  }

  /** @description `Uint256.toField`. */
  public toField(x: Uint256): Promise<bigint> {
    return this.circuits.impure.toField(x);
  }

  /** @description `Uint256.fromField`. */
  public fromField(f: bigint): Promise<Uint256> {
    return this.circuits.impure.fromField(f);
  }

  /** @description `Uint256.verifyFromField`. */
  public verifyFromField(f: bigint, x: Uint256): Promise<[]> {
    return this.circuits.impure.verifyFromField(f, x);
  }

  /** @description `Uint256.fromBytes`. */
  public fromBytes(bytes: Uint8Array): Promise<Uint256> {
    return this.circuits.impure.fromBytes(bytes);
  }

  /** @description `Uint256.toBytes`. */
  public toBytes(x: Uint256): Promise<Uint8Array> {
    return this.circuits.impure.toBytes(x);
  }

  /** @description `Uint256.verifyToBytes`. */
  public verifyToBytes(x: Uint256, bytes: Uint8Array): Promise<[]> {
    return this.circuits.impure.verifyToBytes(x, bytes);
  }
}
