import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockUint256,
  type Uint256,
} from '../../../../artifacts/math/test/mocks/MockUint256/contract/index.js';

// The Uint256 module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
export type Uint256PrivateState = Record<string, never>;
export const Uint256PrivateState: Uint256PrivateState = {};
export const Uint256Witnesses = () => ({});

export type { Uint256 };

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

  /** @description `Uint256.MAX`. */
  public maxValue(): Promise<Uint256> {
    return this.circuits.impure.maxValue();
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

  /** @description `Uint256.sqrt`. */
  public sqrt(n: Uint256): Promise<bigint> {
    return this.circuits.impure.sqrt(n);
  }

  /** @description `Uint256.verifySqrt`. */
  public verifySqrt(n: Uint256, root: bigint, square: Uint256): Promise<[]> {
    return this.circuits.impure.verifySqrt(n, root, square);
  }

  /** @description `Uint256.into` on a `Uint<128>`. */
  public intoFromUint128(x: bigint): Promise<Uint256> {
    return this.circuits.impure.intoFromUint128(x);
  }

  /** @description `Uint256.into` on a `Field`. */
  public intoFromField(f: bigint): Promise<Uint256> {
    return this.circuits.impure.intoFromField(f);
  }

  /** @description `Uint256.verifyFromField`. */
  public verifyFromField(f: bigint, x: Uint256): Promise<[]> {
    return this.circuits.impure.verifyFromField(f, x);
  }

  /** @description `Uint256.toField`. */
  public toField(x: Uint256): Promise<bigint> {
    return this.circuits.impure.toField(x);
  }

  /** @description `Uint256.toLeBytes32`. */
  public toLeBytes32(value: Uint256): Promise<Uint8Array> {
    return this.circuits.impure.toLeBytes32(value);
  }

  /** @description `Uint256.verifyLeBytes32`. */
  public verifyLeBytes32(x: Uint256, bytes: Uint8Array): Promise<[]> {
    return this.circuits.impure.verifyLeBytes32(x, bytes);
  }

  /** @description `Uint256.toBeBytes32`. */
  public toBeBytes32(value: Uint256): Promise<Uint8Array> {
    return this.circuits.impure.toBeBytes32(value);
  }

  /** @description `Uint256.verifyBeBytes32`. */
  public verifyBeBytes32(x: Uint256, bytes: bigint[]): Promise<[]> {
    return this.circuits.impure.verifyBeBytes32(x, bytes);
  }

  /** @description `Uint256.fromLeBytes32`. */
  public fromLeBytes32(bytes: Uint8Array): Promise<Uint256> {
    return this.circuits.impure.fromLeBytes32(bytes);
  }

  /** @description `Uint256.fromBeBytes32`. */
  public fromBeBytes32(bytes: Uint8Array): Promise<Uint256> {
    return this.circuits.impure.fromBeBytes32(bytes);
  }
}
