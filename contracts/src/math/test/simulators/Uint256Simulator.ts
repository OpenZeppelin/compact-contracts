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
 * @description A simulator implementation for testing the Uint256
 * conversion.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * The pure re-export (`Uint256_toBytes32`) is called through the artifact's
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

  public toBytes32(value: Uint256): Promise<Uint8Array> {
    return this.circuits.impure.toBytes32(value);
  }
}
