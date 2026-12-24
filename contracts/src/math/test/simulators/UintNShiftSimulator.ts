import { createSimulator } from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockUintNShift,
} from '../../../../artifacts/math/test/mocks/MockUintNShift/contract/index.js';

// The UintN module is stateless and declares no witnesses, so the private
// state and witness set are both empty.
type PrivateState = Record<string, never>;
type Witnesses = Record<string, never>;

/**
 * Simulator for UintN's shifts (N = 0, 8, 64, 128, 248).
 *
 * `circuits.impure` holds the wrappers a live run proves: `shr<N>_<k>` fixes
 * `k`, `shr<N>` takes it at run time, and `unboundedShr` is named the same way.
 * `circuits.pure` holds the module's own circuits, `U<N>_<circuit>`.
 */
export const UintNShiftSimulator = createSimulator<
  PrivateState,
  ReturnType<typeof ledger>,
  Witnesses,
  MockUintNShift<PrivateState>,
  readonly []
>({
  contractFactory: (witnesses) => new MockUintNShift<PrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ({}),
  artifactName: 'MockUintNShift',
});
