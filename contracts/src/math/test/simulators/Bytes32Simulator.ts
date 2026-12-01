import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockBytes32,
  type Uint256,
} from '../../../../artifacts/math/test/mocks/MockBytes32/contract/index.js';

// The Bytes32 module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
export type Bytes32PrivateState = Record<string, never>;
export const Bytes32PrivateState: Bytes32PrivateState = {};
export const Bytes32Witnesses = () => ({});

/**
 * Type constructor args
 */
type Bytes32Args = readonly [];

const Bytes32SimulatorBase = createSimulator<
  Bytes32PrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof Bytes32Witnesses>,
  MockBytes32<Bytes32PrivateState>,
  Bytes32Args
>({
  contractFactory: (witnesses) =>
    new MockBytes32<Bytes32PrivateState>(witnesses),
  defaultPrivateState: () => Bytes32PrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Bytes32Witnesses(),
  artifactName: 'MockBytes32',
});

/**
 * @description A simulator implementation for testing the Bytes32
 * conversion.
 *
 * Each method calls the mock's impure wrapper, the circuit a live run proves.
 * The pure re-export (`Bytes32_toUint256`) is called through the artifact's
 * `pureCircuits`.
 */
export class Bytes32Simulator extends Bytes32SimulatorBase {
  static async create(
    options: SimulatorOptions<
      Bytes32PrivateState,
      ReturnType<typeof Bytes32Witnesses>
    > = {},
  ): Promise<Bytes32Simulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<Bytes32Simulator>;
  }

  public toUint256(bytes: Uint8Array): Promise<Uint256> {
    return this.circuits.impure.toUint256(bytes);
  }
}
