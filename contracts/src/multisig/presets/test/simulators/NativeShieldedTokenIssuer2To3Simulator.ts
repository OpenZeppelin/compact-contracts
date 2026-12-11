import type { Secp256k1Point } from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import type { EcdsaSignature } from '#test-utils/fixtures/ecdsa.js';
import {
  ledger,
  type Maybe,
  Contract as MockNativeShieldedTokenIssuer2To3,
  pureCircuits,
  type QualifiedShieldedCoinInfo,
  type ShieldedCoinInfo,
  type ZswapCoinPublicKey,
} from '../../../../../artifacts/multisig/presets/test/mocks/MockNativeShieldedTokenIssuer2To3/contract/index.js';
import {
  EmptyPrivateState,
  emptyWitnesses,
} from '../../../test/EmptyWitnesses.js';

type NativeShieldedTokenIssuerArgs = readonly [
  instanceSalt: Uint8Array,
  tokenDomain: Uint8Array,
  name: string,
  symbol: string,
  decimals: bigint,
  signerCommitments: Uint8Array[],
  isInit: boolean,
];

const NativeShieldedTokenIssuer2To3SimulatorBase = createSimulator<
  EmptyPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof emptyWitnesses>,
  MockNativeShieldedTokenIssuer2To3<EmptyPrivateState>,
  NativeShieldedTokenIssuerArgs
>({
  contractFactory: (witnesses) =>
    new MockNativeShieldedTokenIssuer2To3<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => EmptyPrivateState,
  contractArgs: (
    instanceSalt,
    tokenDomain,
    name,
    symbol,
    decimals,
    signerCommitments,
    isInit,
  ) => [
    instanceSalt,
    tokenDomain,
    name,
    symbol,
    decimals,
    signerCommitments,
    isInit,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => emptyWitnesses(),
  artifactName: 'MockNativeShieldedTokenIssuer2To3',
});

export class NativeShieldedTokenIssuer2To3Simulator extends NativeShieldedTokenIssuer2To3SimulatorBase {
  static async create(
    instanceSalt: Uint8Array,
    tokenDomain: Uint8Array,
    name: string,
    symbol: string,
    decimals: bigint,
    signerCommitments: Uint8Array[],
    isInit: boolean,
    options: SimulatorOptions<
      EmptyPrivateState,
      ReturnType<typeof emptyWitnesses>
    > = {},
  ): Promise<NativeShieldedTokenIssuer2To3Simulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [
        instanceSalt,
        tokenDomain,
        name,
        symbol,
        decimals,
        signerCommitments,
        isInit,
      ],
      options,
    ) as Promise<NativeShieldedTokenIssuer2To3Simulator>;
  }

  public _calculateSignerId(
    pk: Secp256k1Point,
    salt: Uint8Array,
  ): Promise<Uint8Array> {
    return this.circuits.pure._calculateSignerId(pk, salt);
  }

  public _calculateCoinNonce(
    signatures: EcdsaSignature[],
  ): Promise<Uint8Array> {
    return this.circuits.pure._calculateCoinNonce(signatures);
  }

  public mint(
    amount: bigint,
    recipient: ZswapCoinPublicKey,
    pubkeys: Secp256k1Point[],
    signatures: EcdsaSignature[],
  ): Promise<ShieldedCoinInfo> {
    return this.circuits.impure.mint(amount, recipient, pubkeys, signatures);
  }

  public mintToSelf(
    amount: bigint,
    pubkeys: Secp256k1Point[],
    signatures: EcdsaSignature[],
  ): Promise<ShieldedCoinInfo> {
    return this.circuits.impure.mintToSelf(amount, pubkeys, signatures);
  }

  public burn(
    coin: ShieldedCoinInfo,
    amount: bigint,
    refundTo: ZswapCoinPublicKey,
    pubkeys: Secp256k1Point[],
    signatures: EcdsaSignature[],
  ): Promise<Maybe<ShieldedCoinInfo>> {
    return this.circuits.impure.burn(
      coin,
      amount,
      refundTo,
      pubkeys,
      signatures,
    );
  }

  public burnFromSelf(
    coin: QualifiedShieldedCoinInfo,
    amount: bigint,
    pubkeys: Secp256k1Point[],
    signatures: EcdsaSignature[],
  ): Promise<Maybe<ShieldedCoinInfo>> {
    return this.circuits.impure.burnFromSelf(coin, amount, pubkeys, signatures);
  }

  public getNonce(): Promise<bigint> {
    return this.circuits.impure.getNonce();
  }

  public name(): Promise<string> {
    return this.circuits.impure.name();
  }

  public symbol(): Promise<string> {
    return this.circuits.impure.symbol();
  }

  public decimals(): Promise<bigint> {
    return this.circuits.impure.decimals();
  }

  public tokenColor(): Promise<Uint8Array> {
    return this.circuits.impure.tokenColor();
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
}

// Computes signer commitment from `pk`, `salt`, and
// domain ("Secp256k1EcdsaMultisig:signer"). Pure standalone circuit so commitments can be
// calculated before contract instantiation.
export function calculateSignerId(
  pk: Secp256k1Point,
  salt: Uint8Array,
): Uint8Array {
  return pureCircuits._calculateSignerId(pk, salt);
}

export function calculateCoinNonce(signatures: EcdsaSignature[]): Uint8Array {
  return pureCircuits._calculateCoinNonce(signatures);
}
