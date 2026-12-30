import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  Contract as CallDigestAtConstruction,
  ledger,
} from '../../../artifacts/integration/CallDigestAtConstruction/contract/index.js';

type EmptyPrivateState = Record<string, never>;

// biome-ignore lint/complexity/noBannedTypes: the contract declares no witnesses
type NoWitnesses = {};

const CallDigestAtConstructionSimulatorBase = createSimulator<
  EmptyPrivateState,
  ReturnType<typeof ledger>,
  NoWitnesses,
  CallDigestAtConstruction<EmptyPrivateState>,
  readonly []
>({
  contractFactory: (witnesses) =>
    new CallDigestAtConstruction<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ({}),
});

/**
 * Drives the CallDigestAtConstruction contract, which stores
 * `CallDigest.digestForThisContract` once from its constructor and once from
 * `record`.
 */
export class CallDigestAtConstructionSimulator extends CallDigestAtConstructionSimulatorBase {
  static async create(
    options: SimulatorOptions<EmptyPrivateState, NoWitnesses> = {},
  ): Promise<CallDigestAtConstructionSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [],
      options,
    ) as Promise<CallDigestAtConstructionSimulator>;
  }

  /** Stores the digest taken inside a circuit in `_digestAtCall`. */
  public record(): Promise<[]> {
    return this.circuits.impure.record();
  }
}
