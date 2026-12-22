import {
  createSimulator,
  type SimulatorConfig,
} from '@openzeppelin/compact-simulator';
import {
  ledger as ledger64,
  Contract as MockUintN64,
} from '../../../../artifacts/math/test/mocks/MockUintN64/contract/index.js';
import {
  ledger as ledger128,
  Contract as MockUintN128,
} from '../../../../artifacts/math/test/mocks/MockUintN128/contract/index.js';
import {
  ledger as ledger248,
  Contract as MockUintN248,
} from '../../../../artifacts/math/test/mocks/MockUintN248/contract/index.js';

// The UintN module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
type PrivateState = Record<string, never>;
type Witnesses = Record<string, never>;

/** The settings the three mocks share. */
const BASE = {
  defaultPrivateState: (): PrivateState => ({}),
  contractArgs: () => [],
  witnessesFactory: (): Witnesses => ({}),
} satisfies Partial<
  SimulatorConfig<PrivateState, unknown, Witnesses, never, readonly []>
>;

/**
 * Simulators for the mocks that expose the whole UintN module at one width.
 *
 * `circuits.impure` holds the wrappers a live run proves, under the module's
 * own names and the same at every width, so one spec covers the three:
 * `mul` and `tryMul` return a `Uint<N>`, `sqrt` a `Uint<N / 2>`. `circuits.pure`
 * holds the pure re-exports, `UintN_<circuit>`, and one wrapper per result
 * size of a generic circuit, `UintN_mul_<R>`.
 */
export const UintN64Simulator = createSimulator<
  PrivateState,
  ReturnType<typeof ledger64>,
  Witnesses,
  MockUintN64<PrivateState>,
  readonly []
>({
  ...BASE,
  contractFactory: (witnesses) => new MockUintN64<PrivateState>(witnesses),
  ledgerExtractor: (state) => ledger64(state),
  artifactName: 'MockUintN64',
});

export const UintN128Simulator = createSimulator<
  PrivateState,
  ReturnType<typeof ledger128>,
  Witnesses,
  MockUintN128<PrivateState>,
  readonly []
>({
  ...BASE,
  contractFactory: (witnesses) => new MockUintN128<PrivateState>(witnesses),
  ledgerExtractor: (state) => ledger128(state),
  artifactName: 'MockUintN128',
});

export const UintN248Simulator = createSimulator<
  PrivateState,
  ReturnType<typeof ledger248>,
  Witnesses,
  MockUintN248<PrivateState>,
  readonly []
>({
  ...BASE,
  contractFactory: (witnesses) => new MockUintN248<PrivateState>(witnesses),
  ledgerExtractor: (state) => ledger248(state),
  artifactName: 'MockUintN248',
});
