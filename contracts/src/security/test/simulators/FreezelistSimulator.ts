import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type ContractAddress,
  type Either,
  ledger,
  Contract as MockFreezelist,
} from '../../../../artifacts/security/test/mocks/MockFreezelist/contract/index.js';

/** `Identifier`: a `left` 32-byte id or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

// The mock declares no witnesses, so the private state and witness set are
// both empty.
type EmptyPrivateState = Record<string, never>;
const EmptyPrivateState: EmptyPrivateState = {};
const emptyWitnesses = () => ({});

type Ledger = ReturnType<typeof ledger>;
type Witnesses = ReturnType<typeof emptyWitnesses>;

const FreezelistSimulatorBase = createSimulator<
  EmptyPrivateState,
  Ledger,
  Witnesses,
  MockFreezelist<EmptyPrivateState>,
  readonly []
>({
  contractFactory: (witnesses) =>
    new MockFreezelist<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => EmptyPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => emptyWitnesses(),
  artifactName: 'MockFreezelist',
});

/** Freezelist simulator. `_freeze` and `_unfreeze` are ungated. */
export class FreezelistSimulator extends FreezelistSimulatorBase {
  static async create(
    options: SimulatorOptions<EmptyPrivateState, Witnesses> = {},
  ): Promise<FreezelistSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    return super.create([], options) as Promise<FreezelistSimulator>;
  }

  public isFrozen(id: Identifier): Promise<boolean> {
    return this.circuits.impure.isFrozen(id);
  }

  /** Throws if `id` is frozen. */
  public assertNotFrozen(id: Identifier): Promise<[]> {
    return this.circuits.impure.assertNotFrozen(id);
  }

  /** Freezes `id`. Ungated. */
  public _freeze(id: Identifier): Promise<[]> {
    return this.circuits.impure._freeze(id);
  }

  /** Unfreezes `id`. Ungated. */
  public _unfreeze(id: Identifier): Promise<[]> {
    return this.circuits.impure._unfreeze(id);
  }
}
