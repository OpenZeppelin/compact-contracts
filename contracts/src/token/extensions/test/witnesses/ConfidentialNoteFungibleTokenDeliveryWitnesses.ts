// TEST-ONLY WITNESS. NOT FOR PRODUCTION USE.
// Drives the ConfidentialNoteFungibleTokenDelivery extension in off-chain
// tests.

import { getRandomValues } from 'node:crypto';
import type {
  JubjubPoint,
  WitnessContext,
} from '@midnight-ntwrk/compact-runtime';
import {
  composeWitnesses,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ConfidentialNoteFungibleTokenWitnesses,
  createNoteWallet,
  INSTANCE_SALT,
  type NoteTokenOptions,
  type NoteWallet,
} from '../../../test/witnesses/ConfidentialNoteFungibleTokenWitnesses.js';

/**
 * The delivery witness's private input. The extension has one witness and no
 * private state, so this holds only the knob a spec may turn.
 */
export type DeliveryWallet = {
  /**
   * Fixed delivery-randomness seed. Leave undefined for the production-correct
   * behavior (a fresh secret seed per witness call); set one only to test what
   * a reused seed does.
   */
  deliverySeed?: Uint8Array;
};

export const createDeliveryWallet = (): DeliveryWallet => ({});

/** The extension declares no private state. */
export type ConfidentialNoteFungibleTokenDeliveryPrivateState = Record<
  string,
  never
>;
export const ConfidentialNoteFungibleTokenDeliveryPrivateState = {
  generate: (): ConfidentialNoteFungibleTokenDeliveryPrivateState => ({}),
};

export interface IConfidentialNoteFungibleTokenDeliveryWitnesses<L, P> {
  wit_ConfidentialNoteDeliveryRandomness(
    context: WitnessContext<L, P>,
  ): [P, Uint8Array];
}

/**
 * `L` and `P` are the composing contract's ledger and private state, so the
 * same factory serves the standalone mock and a core + delivery composition
 * (spread it next to the core's witnesses).
 */
export const ConfidentialNoteFungibleTokenDeliveryWitnesses = <
  L,
  P = ConfidentialNoteFungibleTokenDeliveryPrivateState,
>(
  wallet: DeliveryWallet,
): IConfidentialNoteFungibleTokenDeliveryWitnesses<L, P> => ({
  // Fresh and secret per call, as the module requires; a fixed seed is only
  // honored when a spec explicitly plants one.
  wit_ConfidentialNoteDeliveryRandomness(context) {
    return [
      context.privateState,
      wallet.deliverySeed ?? new Uint8Array(getRandomValues(Buffer.alloc(32))),
    ];
  },
});

/** @description The core and delivery witnesses over their two wallets. */
export const ConfidentialNoteFungibleTokenDeliveredWitnesses = (
  wallet: NoteWallet,
  deliveryWallet: DeliveryWallet,
) =>
  composeWitnesses(
    () => ConfidentialNoteFungibleTokenWitnesses(wallet),
    () => ConfidentialNoteFungibleTokenDeliveryWitnesses(deliveryWallet),
  )();

/**
 * @description `defineSimulator`'s `prepare` for the delivery mock: binds the
 * wallet to the witnesses and exposes it as `sim.wallet`.
 */
export const prepareDelivery = ({
  wallet = createDeliveryWallet(),
  ...options
}: SimulatorOptions<
  ConfidentialNoteFungibleTokenDeliveryPrivateState,
  IConfidentialNoteFungibleTokenDeliveryWitnesses<
    unknown,
    ConfidentialNoteFungibleTokenDeliveryPrivateState
  >
> & { wallet?: DeliveryWallet } = {}) => ({
  args: [] as const,
  options: {
    ...options,
    witnesses:
      options.witnesses ??
      ConfidentialNoteFungibleTokenDeliveryWitnesses(wallet),
  },
  fields: { wallet },
});

/**
 * @description `prepare` for the core + delivery mock: the constructor's note
 * by name, the core and delivery witnesses merged over two wallets, exposed as
 * `sim.wallet` and `sim.deliveryWallet`.
 */
export const prepareDelivered = ({
  ownerPk,
  ownerEncPk,
  value,
  wallet = createNoteWallet(),
  deliveryWallet = createDeliveryWallet(),
  instanceSalt = INSTANCE_SALT,
  ...options
}: Omit<NoteTokenOptions, 'witnesses'> & {
  witnesses?: ReturnType<
    typeof ConfidentialNoteFungibleTokenDeliveredWitnesses
  >;
  ownerPk: bigint;
  ownerEncPk: JubjubPoint;
  value: bigint;
  wallet?: NoteWallet;
  deliveryWallet?: DeliveryWallet;
}) => ({
  args: [instanceSalt, ownerPk, ownerEncPk, value] as const,
  options: {
    ...options,
    witnesses:
      options.witnesses ??
      ConfidentialNoteFungibleTokenDeliveredWitnesses(wallet, deliveryWallet),
  },
  fields: { wallet, deliveryWallet },
});
