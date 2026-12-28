import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockUint64,
} from '../../../../artifacts/math/test/mocks/MockUint64/contract/index.js';

// The Uint64 module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
export type Uint64PrivateState = Record<string, never>;
export const Uint64PrivateState: Uint64PrivateState = {};
export const Uint64Witnesses = () => ({});

/** `Uint64.DivRem` as the bindings pass it. */
export type DivRem = {
  quotient: bigint;
  remainder: bigint;
};

/**
 * Type constructor args
 */
type Uint64Args = readonly [];

const Uint64SimulatorBase = createSimulator<
  Uint64PrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof Uint64Witnesses>,
  MockUint64<Uint64PrivateState>,
  Uint64Args
>({
  contractFactory: (witnesses) => new MockUint64<Uint64PrivateState>(witnesses),
  defaultPrivateState: () => Uint64PrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Uint64Witnesses(),
  artifactName: 'MockUint64',
});

/**
 * @description A simulator implementation for testing the Uint64 module.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * The pure re-exports (`Uint64_divRem`, ...) are called through the
 * artifact's `pureCircuits`.
 */
export class Uint64Simulator extends Uint64SimulatorBase {
  static async create(
    options: SimulatorOptions<
      Uint64PrivateState,
      ReturnType<typeof Uint64Witnesses>
    > = {},
  ): Promise<Uint64Simulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<Uint64Simulator>;
  }

  /** @description `Uint64.divRem`. */
  public divRem(a: bigint, b: bigint): Promise<DivRem> {
    return this.circuits.impure.divRem(a, b);
  }

  /** @description `Uint64.verifyDivRem`. */
  public verifyDivRem(a: bigint, b: bigint, result: DivRem): Promise<[]> {
    return this.circuits.impure.verifyDivRem(a, b, result);
  }

  /** @description `Uint64.div`. */
  public div(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.div(a, b);
  }

  /** @description `Uint64.verifyDiv`. */
  public verifyDiv(a: bigint, b: bigint, quotient: bigint): Promise<[]> {
    return this.circuits.impure.verifyDiv(a, b, quotient);
  }

  /** @description `Uint64.rem`. */
  public rem(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.rem(a, b);
  }

  /** @description `Uint64.sqrt`. */
  public sqrt(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt(n);
  }

  /** @description `Uint64.verifySqrt`. */
  public verifySqrt(n: bigint, root: bigint): Promise<[]> {
    return this.circuits.impure.verifySqrt(n, root);
  }

  /** @description `Uint64.min`. */
  public min(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.min(a, b);
  }

  /** @description `Uint64.max`. */
  public max(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.max(a, b);
  }
}
