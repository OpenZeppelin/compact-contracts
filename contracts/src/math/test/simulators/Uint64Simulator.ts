import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockUint64,
} from '../../../../artifacts/math/test/mocks/MockUint64/contract/index.js';
import {
  type DivRem,
  Uint64PrivateState,
  Uint64Witnesses,
} from '../witnesses/Uint64Witnesses.js';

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
  defaultPrivateState: () => Uint64PrivateState.honest(),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Uint64Witnesses(),
  artifactName: 'MockUint64',
});

/**
 * @description A simulator implementation for testing the Uint64 module.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * The pure re-exports (`Uint64_min`, `Uint64_max`) are called through the
 * artifact's `pureCircuits`. The witness answers come from the private
 * state: honest by default, forced through `lieDivRem` and `lieSqrt`.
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

  /** @description Makes both witnesses compute their answers again. */
  public async beHonest(): Promise<void> {
    await this.setPrivateState(Uint64PrivateState.honest());
  }

  /** @description Makes `wit_Uint64DivRem` return `divRem` on its next calls. */
  public async lieDivRem(divRem: DivRem): Promise<void> {
    await this.setPrivateState(Uint64PrivateState.withDivRem(divRem));
  }

  /** @description Makes `wit_Uint64Sqrt` return `root` on its next calls. */
  public async lieSqrt(root: bigint): Promise<void> {
    await this.setPrivateState(Uint64PrivateState.withSqrt(root));
  }

  /** @description `Uint64.divRem`. */
  public divRem(a: bigint, b: bigint): Promise<DivRem> {
    return this.circuits.impure.divRem(a, b);
  }

  /** @description `Uint64.div`. */
  public div(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.div(a, b);
  }

  /** @description `Uint64.rem`. */
  public rem(a: bigint, b: bigint): Promise<bigint> {
    return this.circuits.impure.rem(a, b);
  }

  /** @description `Uint64.isMultiple`. */
  public isMultiple(a: bigint, b: bigint): Promise<boolean> {
    return this.circuits.impure.isMultiple(a, b);
  }

  /** @description `Uint64.sqrt`. */
  public sqrt(n: bigint): Promise<bigint> {
    return this.circuits.impure.sqrt(n);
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
