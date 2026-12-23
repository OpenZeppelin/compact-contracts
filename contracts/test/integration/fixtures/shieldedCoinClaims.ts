import { createSimulator } from '@openzeppelin/compact-simulator';
import { encodeToPK, toHexPadded } from '#test-utils/fixtures/address.js';
import {
  ledger,
  type Maybe,
  type QualifiedShieldedCoinInfo,
  Contract as ShieldedCoinClaims,
  type ShieldedCoinInfo,
  type ShieldedSendResult,
  type ZswapCoinPublicKey,
} from '../../../artifacts/integration/ShieldedCoinClaims/contract/index.js';
import {
  ledger as familyLedger,
  Contract as ShieldedCoinClaimsFamily,
} from '../../../artifacts/integration/ShieldedCoinClaimsFamily/contract/index.js';

type EmptyPrivateState = Record<string, never>;

const ShieldedCoinClaimsSimulatorBase = createSimulator<
  EmptyPrivateState,
  ReturnType<typeof ledger>,
  // biome-ignore lint/complexity/noBannedTypes: the contract declares no witnesses
  {},
  ShieldedCoinClaims<EmptyPrivateState>,
  readonly [
    domain: Uint8Array,
    parent: ZswapCoinPublicKey,
    parentCommitment: Uint8Array,
  ]
>({
  contractFactory: (witnesses) =>
    new ShieldedCoinClaims<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: (domain, parent, parentCommitment) => [
    domain,
    parent,
    parentCommitment,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ({}),
});

/** `_mintToSelf` rejects the default, zero, address as a recipient. */
const CONTRACT_ADDRESS = toHexPadded('SHIELDED_COIN_CLAIMS');

const PARENT = encodeToPK('PARENT');
/** No circuit here opens it. */
const PARENT_COMMITMENT = new Uint8Array(32).fill(0xc0);

/**
 * Drives `test/integration/_mocks/ShieldedCoinClaims`: `NativeShieldedToken`,
 * the treasuries and the forwarders in circuits that claim two coins in one
 * call.
 */
export class ShieldedCoinClaimsSimulator extends ShieldedCoinClaimsSimulatorBase {
  static async create(
    domain: Uint8Array,
  ): Promise<ShieldedCoinClaimsSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([domain, PARENT, PARENT_COMMITMENT], {
      contractAddress: CONTRACT_ADDRESS,
    }) as Promise<ShieldedCoinClaimsSimulator>;
  }

  public tokenColor(): Promise<Uint8Array> {
    return this.circuits.impure.tokenColor();
  }

  public getTokenBalance(color: Uint8Array): Promise<bigint> {
    return this.circuits.impure.getTokenBalance(color);
  }

  public mintToSelfThenDeposit(
    amount: bigint,
    nonce: Uint8Array,
    deposited: ShieldedCoinInfo,
  ): Promise<ShieldedCoinInfo> {
    return this.circuits.impure.mintToSelfThenDeposit(amount, nonce, deposited);
  }

  public burnFromSelfThenDeposit(
    held: QualifiedShieldedCoinInfo,
    amount: bigint,
    deposited: ShieldedCoinInfo,
  ): Promise<Maybe<ShieldedCoinInfo>> {
    return this.circuits.impure.burnFromSelfThenDeposit(
      held,
      amount,
      deposited,
    );
  }

  public receiveThenBurn(
    received: ShieldedCoinInfo,
    burned: ShieldedCoinInfo,
    amount: bigint,
    refundTo: ZswapCoinPublicKey,
  ): Promise<Maybe<ShieldedCoinInfo>> {
    return this.circuits.impure.receiveThenBurn(
      received,
      burned,
      amount,
      refundTo,
    );
  }

  public receiveThenDepositPrivate(
    received: ShieldedCoinInfo,
    deposited: ShieldedCoinInfo,
  ): Promise<[]> {
    return this.circuits.impure.receiveThenDepositPrivate(received, deposited);
  }

  public receiveThenDepositShielded(
    received: ShieldedCoinInfo,
    deposited: ShieldedCoinInfo,
  ): Promise<ShieldedSendResult> {
    return this.circuits.impure.receiveThenDepositShielded(received, deposited);
  }

  public receiveThenDepositStateless(
    received: ShieldedCoinInfo,
    deposited: ShieldedCoinInfo,
  ): Promise<[]> {
    return this.circuits.impure.receiveThenDepositStateless(
      received,
      deposited,
    );
  }

  public mintTwice(
    recipient: ZswapCoinPublicKey,
    amount: bigint,
    firstNonce: Uint8Array,
    secondNonce: Uint8Array,
  ): Promise<ShieldedCoinInfo> {
    return this.circuits.impure.mintTwice(
      recipient,
      amount,
      firstNonce,
      secondNonce,
    );
  }
}

const ShieldedCoinClaimsFamilySimulatorBase = createSimulator<
  EmptyPrivateState,
  ReturnType<typeof familyLedger>,
  // biome-ignore lint/complexity/noBannedTypes: the contract declares no witnesses
  {},
  ShieldedCoinClaimsFamily<EmptyPrivateState>,
  readonly []
>({
  contractFactory: (witnesses) =>
    new ShieldedCoinClaimsFamily<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: () => [],
  ledgerExtractor: (state) => familyLedger(state),
  witnessesFactory: () => ({}),
});

/** Drives `test/integration/_mocks/ShieldedCoinClaimsFamily`. */
export class ShieldedCoinClaimsFamilySimulator extends ShieldedCoinClaimsFamilySimulatorBase {
  static async create(): Promise<ShieldedCoinClaimsFamilySimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], {
      contractAddress: CONTRACT_ADDRESS,
    }) as Promise<ShieldedCoinClaimsFamilySimulator>;
  }

  public tokenColor(domain: Uint8Array): Promise<Uint8Array> {
    return this.circuits.impure.tokenColor(domain);
  }

  public receiveThenBurn(
    domain: Uint8Array,
    received: ShieldedCoinInfo,
    burned: ShieldedCoinInfo,
    amount: bigint,
    refundTo: ZswapCoinPublicKey,
  ): Promise<Maybe<ShieldedCoinInfo>> {
    return this.circuits.impure.receiveThenBurn(
      domain,
      received,
      burned,
      amount,
      refundTo,
    );
  }
}
