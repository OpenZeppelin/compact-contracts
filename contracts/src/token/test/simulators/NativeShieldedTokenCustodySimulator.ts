import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  type Maybe,
  Contract as MockNativeShieldedTokenCustody,
  type QualifiedShieldedCoinInfo,
  type ShieldedCoinInfo,
  type ZswapCoinPublicKey,
} from '../../../../artifacts/token/test/mocks/MockNativeShieldedTokenCustody/contract/index.js';

/**
 * The custody extension declares no witnesses, so the private state is empty
 * and the witnesses object is `{}`.
 */
export type NativeShieldedTokenCustodyPrivateState = Record<string, never>;
export const NativeShieldedTokenCustodyPrivateState: NativeShieldedTokenCustodyPrivateState =
  {};
export const NativeShieldedTokenCustodyWitnesses = () => ({});

/** Stateless: the extension needs no initialization, so the ctor is nullary. */
type NativeShieldedTokenCustodyArgs = readonly [];

const NativeShieldedTokenCustodySimulatorBase = createSimulator<
  NativeShieldedTokenCustodyPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof NativeShieldedTokenCustodyWitnesses>,
  MockNativeShieldedTokenCustody<NativeShieldedTokenCustodyPrivateState>,
  NativeShieldedTokenCustodyArgs
>({
  contractFactory: (witnesses) =>
    new MockNativeShieldedTokenCustody<NativeShieldedTokenCustodyPrivateState>(
      witnesses,
    ),
  defaultPrivateState: () => NativeShieldedTokenCustodyPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => NativeShieldedTokenCustodyWitnesses(),
  artifactName: 'MockNativeShieldedTokenCustody',
});

/**
 * NativeShieldedTokenCustody (extension) Simulator.
 *
 * Wraps the `MockNativeShieldedTokenCustody` test contract, which composes the
 * extension in isolation: it imports no token module and needs no
 * initialization.
 */
export class NativeShieldedTokenCustodySimulator extends NativeShieldedTokenCustodySimulatorBase {
  static async create(
    options: SimulatorOptions<
      NativeShieldedTokenCustodyPrivateState,
      ReturnType<typeof NativeShieldedTokenCustodyWitnesses>
    > = {},
  ): Promise<NativeShieldedTokenCustodySimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [],
      options,
    ) as Promise<NativeShieldedTokenCustodySimulator>;
  }

  /**
   * @description Mints `amount` of the `domain` token to the contract itself,
   * claimed in the same call.
   * @returns The newly created coin's info (nonce, color, value).
   */
  public _mintToSelf(
    domain: Uint8Array,
    amount: bigint,
    nonce: Uint8Array,
  ): Promise<ShieldedCoinInfo> {
    return this.circuits.impure._mintToSelf(domain, amount, nonce);
  }

  /**
   * @description Burns `amount` from a contract-held `coin` of `domain`.
   * @returns The change coin retained by the contract, or `none` on a full burn.
   */
  public _burnFromSelf(
    domain: Uint8Array,
    coin: QualifiedShieldedCoinInfo,
    amount: bigint,
  ): Promise<Maybe<ShieldedCoinInfo>> {
    return this.circuits.impure._burnFromSelf(domain, coin, amount);
  }

  /**
   * @description Burns `amount` from a same-tx `coin` of `domain`, keeping the
   * change in the contract.
   * @returns The change coin retained by the contract, or `none` on a full burn.
   */
  public _burnRefundToSelf(
    domain: Uint8Array,
    coin: ShieldedCoinInfo,
    amount: bigint,
  ): Promise<Maybe<ShieldedCoinInfo>> {
    return this.circuits.impure._burnRefundToSelf(domain, coin, amount);
  }

  /**
   * @description Test-only: mints `amount` of the `domain` token to a wallet,
   * for a spec that needs a paid-in coin.
   * @returns The newly created coin's info (nonce, color, value).
   */
  public unsafeMint(
    domain: Uint8Array,
    recipient: ZswapCoinPublicKey,
    amount: bigint,
    nonce: Uint8Array,
  ): Promise<ShieldedCoinInfo> {
    return this.circuits.impure.unsafeMint(domain, recipient, amount, nonce);
  }
}
