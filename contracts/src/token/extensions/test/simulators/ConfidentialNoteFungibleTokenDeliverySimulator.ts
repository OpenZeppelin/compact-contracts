import type { JubjubPoint } from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type Delivery_Delivery as Delivery,
  ledger,
  Contract as MockDelivery,
  type Delivery_RecoveredNote as RecoveredNote,
} from '../../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenDelivery/contract/index.js';

export type { Delivery, RecoveredNote };

// The mock declares no witnesses, so the private state and witness set are
// both empty.
export type ConfidentialNoteFungibleTokenDeliveryPrivateState = Record<
  string,
  never
>;
export const ConfidentialNoteFungibleTokenDeliveryPrivateState: ConfidentialNoteFungibleTokenDeliveryPrivateState =
  {};
export const ConfidentialNoteFungibleTokenDeliveryWitnesses = () => ({});

type Witnesses = ReturnType<
  typeof ConfidentialNoteFungibleTokenDeliveryWitnesses
>;

const ConfidentialNoteFungibleTokenDeliverySimulatorBase = createSimulator<
  ConfidentialNoteFungibleTokenDeliveryPrivateState,
  ReturnType<typeof ledger>,
  Witnesses,
  MockDelivery<ConfidentialNoteFungibleTokenDeliveryPrivateState>,
  readonly []
>({
  contractFactory: (witnesses) =>
    new MockDelivery<ConfidentialNoteFungibleTokenDeliveryPrivateState>(
      witnesses,
    ),
  defaultPrivateState: () => ConfidentialNoteFungibleTokenDeliveryPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ConfidentialNoteFungibleTokenDeliveryWitnesses(),
  artifactName: 'MockConfidentialNoteFungibleTokenDelivery',
});

/**
 * ConfidentialNoteFungibleTokenDelivery (standalone) simulator.
 *
 * Drives the extension with nothing committed. Each method is a thin
 * pass-through to the mock's matching circuit. `recoverNote` is pure: call it
 * through the artifact's `pureCircuits`, as the core specs do for `commitOf`.
 */
export class ConfidentialNoteFungibleTokenDeliverySimulator extends ConfidentialNoteFungibleTokenDeliverySimulatorBase {
  static async create(
    options: SimulatorOptions<
      ConfidentialNoteFungibleTokenDeliveryPrivateState,
      Witnesses
    > = {},
  ): Promise<ConfidentialNoteFungibleTokenDeliverySimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    return super.create(
      [],
      options,
    ) as Promise<ConfidentialNoteFungibleTokenDeliverySimulator>;
  }

  /** Publishes `(value, nonce)` encrypted to `encPk`. Ungated. */
  public _deliver(
    encPk: JubjubPoint,
    value: bigint,
    nonce: bigint,
    slot: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure._deliver(encPk, value, nonce, slot, secretSeed);
  }
}
