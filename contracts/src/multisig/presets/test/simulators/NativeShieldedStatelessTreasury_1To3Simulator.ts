import type {
  JubjubPoint,
  Secp256k1Point,
} from '@midnightntwrk/compact-runtime-v1';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import type { EcdsaSignature } from '#test-utils/fixtures/ecdsa.js';
import {
  type NativeShieldedStatelessTreasury_EncryptedDeposit as EncryptedDeposit,
  ledger,
  Contract as MockNativeShieldedStatelessTreasury_1To3,
  pureCircuits,
  type NativeShieldedStatelessTreasury_RecoveredDeposit as RecoveredDeposit,
} from '../../../../../artifacts/multisig/presets/test/mocks/MockNativeShieldedStatelessTreasury_1To3/contract/index.js';
import {
  EmptyPrivateState,
  emptyWitnesses,
} from '../../../test/EmptyWitnesses.js';

type Recipient = { kind: number; address: Uint8Array };
type ShieldedCoinInfo = { nonce: Uint8Array; color: Uint8Array; value: bigint };
type QualifiedShieldedCoinInfo = {
  nonce: Uint8Array;
  color: Uint8Array;
  value: bigint;
  mt_index: bigint;
};
type ShieldedSendResult = {
  change: { is_some: boolean; value: ShieldedCoinInfo };
  sent: ShieldedCoinInfo;
};

type NativeShieldedStatelessTreasuryArgs = readonly [
  instanceSalt: Uint8Array,
  signerCommitments: Uint8Array[],
  depositKey: JubjubPoint,
];

const NativeShieldedStatelessTreasury_1To3SimulatorBase = createSimulator<
  EmptyPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof emptyWitnesses>,
  MockNativeShieldedStatelessTreasury_1To3<EmptyPrivateState>,
  NativeShieldedStatelessTreasuryArgs
>({
  contractFactory: (witnesses) =>
    new MockNativeShieldedStatelessTreasury_1To3<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => EmptyPrivateState,
  contractArgs: (instanceSalt, signerCommitments, depositKey) => [
    instanceSalt,
    signerCommitments,
    depositKey,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => emptyWitnesses(),
  artifactName: 'MockNativeShieldedStatelessTreasury_1To3',
});

export class NativeShieldedStatelessTreasury_1To3Simulator extends NativeShieldedStatelessTreasury_1To3SimulatorBase {
  static async create(
    instanceSalt: Uint8Array,
    signerCommitments: Uint8Array[],
    depositKey: JubjubPoint,
    options: SimulatorOptions<
      EmptyPrivateState,
      ReturnType<typeof emptyWitnesses>
    > = {},
  ): Promise<NativeShieldedStatelessTreasury_1To3Simulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [instanceSalt, signerCommitments, depositKey],
      options,
    ) as Promise<NativeShieldedStatelessTreasury_1To3Simulator>;
  }

  public static calculateSignerId(
    pk: Secp256k1Point,
    salt: Uint8Array,
  ): Uint8Array {
    return pureCircuits._calculateSignerId(pk, salt);
  }

  public static readDeposit(
    entry: EncryptedDeposit,
    depositScalar: bigint,
  ): RecoveredDeposit {
    return pureCircuits.readDeposit(entry, depositScalar);
  }

  public deposit(coin: ShieldedCoinInfo, secretSeed: Uint8Array): Promise<[]> {
    return this.circuits.impure.deposit(coin, secretSeed);
  }

  public execute(
    to: Recipient,
    amount: bigint,
    deadline: bigint,
    coin: QualifiedShieldedCoinInfo,
    pubkeys: Secp256k1Point[],
    signatures: EcdsaSignature[],
  ): Promise<ShieldedSendResult> {
    return this.circuits.impure.execute(
      to,
      amount,
      deadline,
      coin,
      pubkeys,
      signatures,
    );
  }

  public rotateEpoch(
    newEpoch: Uint8Array,
    pubkeys: Secp256k1Point[],
    signatures: EcdsaSignature[],
  ): Promise<[]> {
    return this.circuits.impure.rotateEpoch(newEpoch, pubkeys, signatures);
  }

  public getNonce(): Promise<bigint> {
    return this.circuits.impure.getNonce();
  }

  public getSignerCount(): Promise<bigint> {
    return this.circuits.impure.getSignerCount();
  }

  public getThreshold(): Promise<bigint> {
    return this.circuits.impure.getThreshold();
  }

  public isSigner(commitment: Uint8Array): Promise<boolean> {
    return this.circuits.impure.isSigner(commitment);
  }

  /** `_deposits`, newest first. */
  public async getDeposits(): Promise<EncryptedDeposit[]> {
    return [...(await this.getPublicState())._deposits];
  }
}
