import type {
  JubjubPoint,
  MerkleTreePathEntry,
} from '@midnightntwrk/compact-runtime-v1';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockDelivered,
  type Core_Note as Note,
  pureCircuits,
} from '../../../artifacts/integration/ConfidentialNoteFungibleTokenDelivered/contract/index.js';

export type { Note };

/** The `_instanceSalt` every test deployment is initialized with. */
export const INSTANCE_SALT: Uint8Array = (() => {
  const salt = new Uint8Array(32);
  salt.set(new TextEncoder().encode('SALT'));
  return salt;
})();

// The mock declares no witnesses, so the private state and witness set are
// both empty.
export type ConfidentialNoteFungibleTokenDeliveredPrivateState = Record<
  string,
  never
>;
export const ConfidentialNoteFungibleTokenDeliveredPrivateState: ConfidentialNoteFungibleTokenDeliveredPrivateState =
  {};
export const ConfidentialNoteFungibleTokenDeliveredWitnesses = () => ({});

type PrivateState = ConfidentialNoteFungibleTokenDeliveredPrivateState;
type Witnesses = ReturnType<
  typeof ConfidentialNoteFungibleTokenDeliveredWitnesses
>;

type DeliveredArgs = readonly [
  instanceSalt: Uint8Array,
  ownerPk: bigint,
  ownerEncPk: JubjubPoint,
  value: bigint,
  secretSeed: Uint8Array,
  deliverySecretSeed: Uint8Array,
];

const ConfidentialNoteFungibleTokenDeliveredSimulatorBase = createSimulator<
  PrivateState,
  ReturnType<typeof ledger>,
  Witnesses,
  MockDelivered<PrivateState>,
  DeliveredArgs
>({
  contractFactory: (witnesses) => new MockDelivered<PrivateState>(witnesses),
  defaultPrivateState: () => ConfidentialNoteFungibleTokenDeliveredPrivateState,
  contractArgs: (
    instanceSalt,
    ownerPk,
    ownerEncPk,
    value,
    secretSeed,
    deliverySecretSeed,
  ) => [
    instanceSalt,
    ownerPk,
    ownerEncPk,
    value,
    secretSeed,
    deliverySecretSeed,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ConfidentialNoteFungibleTokenDeliveredWitnesses(),
  artifactName: 'ConfidentialNoteFungibleTokenDelivered',
});

/**
 * Integration fixture for
 * `test/integration/_mocks/ConfidentialNoteFungibleTokenDelivered`: the core +
 * delivery composition. The constructor mints one
 * note and delivers it, so a deployment already has one leaf and one entry.
 * Each method is a thin pass-through to the mock's matching circuit. Every
 * circuit returns nothing: a spec learns the notes it created the way a wallet
 * does, by opening `Delivery__deliveries` with `pureCircuits.read`.
 */
export class ConfidentialNoteFungibleTokenDeliveredSimulator extends ConfidentialNoteFungibleTokenDeliveredSimulatorBase {
  static async create(
    instanceSalt: Uint8Array,
    ownerPk: bigint,
    ownerEncPk: JubjubPoint,
    value: bigint,
    secretSeed: Uint8Array,
    deliverySecretSeed: Uint8Array,
    options: SimulatorOptions<PrivateState, Witnesses> = {},
  ): Promise<ConfidentialNoteFungibleTokenDeliveredSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    return super.create(
      [
        instanceSalt,
        ownerPk,
        ownerEncPk,
        value,
        secretSeed,
        deliverySecretSeed,
      ],
      options,
    ) as Promise<ConfidentialNoteFungibleTokenDeliveredSimulator>;
  }

  /** Mints `value` to `recipientPk` and delivers it to `recipientEncPk`. Ungated. */
  public mint(
    recipientPk: bigint,
    recipientEncPk: JubjubPoint,
    value: bigint,
    secretSeed: Uint8Array,
    deliverySecretSeed: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.mint(
      recipientPk,
      recipientEncPk,
      value,
      secretSeed,
      deliverySecretSeed,
    );
  }

  /** Spends `note`; delivers the output to the recipient, the change to the sender. */
  public transfer(
    recipientPk: bigint,
    recipientEncPk: JubjubPoint,
    senderEncPk: JubjubPoint,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
    recipientDeliverySecretSeed: Uint8Array,
    changeDeliverySecretSeed: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.transfer(
      recipientPk,
      recipientEncPk,
      senderEncPk,
      value,
      note,
      path,
      secretKey,
      secretSeed,
      recipientDeliverySecretSeed,
      changeDeliverySecretSeed,
    );
  }

  /** Burns `value` from `note`; delivers the change to the sender. */
  public burn(
    senderEncPk: JubjubPoint,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
    changeDeliverySecretSeed: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.burn(
      senderEncPk,
      value,
      note,
      path,
      secretKey,
      secretSeed,
      changeDeliverySecretSeed,
    );
  }

  /**
   * The path entries of `note`'s commitment under `ownerPk`, read from the
   * current tree.
   *
   * @throws If no such leaf is committed.
   */
  public async pathOf(
    note: Note,
    ownerPk: bigint,
  ): Promise<MerkleTreePathEntry[]> {
    const path = (
      await this.getPublicState()
    ).Core__commitments.findPathForLeaf(pureCircuits.commitOf(note, ownerPk));
    if (path === undefined) {
      throw new Error('pathOf: commitment not found in tree');
    }
    return path.path;
  }
}
