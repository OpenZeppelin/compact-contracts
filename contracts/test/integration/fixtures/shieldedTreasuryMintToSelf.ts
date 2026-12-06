import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  type ShieldedCoinInfo,
  Contract as ShieldedTreasuryMintToSelf,
} from '../../../artifacts/integration/ShieldedTreasuryMintToSelf/contract/index.js';

type EmptyPrivateState = Record<string, never>;
// biome-ignore lint/complexity/noBannedTypes: the contract declares no witnesses
type NoWitnesses = {};

type ShieldedTreasuryMintToSelfArgs = readonly [
  domain: Uint8Array,
  name: string,
  symbol: string,
  decimals: bigint,
];

const ShieldedTreasuryMintToSelfSimulatorBase = createSimulator<
  EmptyPrivateState,
  ReturnType<typeof ledger>,
  NoWitnesses,
  ShieldedTreasuryMintToSelf<EmptyPrivateState>,
  ShieldedTreasuryMintToSelfArgs
>({
  contractFactory: (witnesses) =>
    new ShieldedTreasuryMintToSelf<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: (domain, name, symbol, decimals) => [
    domain,
    name,
    symbol,
    decimals,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ({}),
});

/**
 * Drives the ShieldedTreasuryMintToSelf contract: the production
 * `NativeShieldedToken` and `ShieldedTreasury` composed in one contract, which
 * mints its own token to itself and records the coin in the treasury in the
 * same transaction (#1112).
 */
export class ShieldedTreasuryMintToSelfSimulator extends ShieldedTreasuryMintToSelfSimulatorBase {
  static async create(
    domain: Uint8Array,
    options: SimulatorOptions<EmptyPrivateState, NoWitnesses> = {},
  ): Promise<ShieldedTreasuryMintToSelfSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [domain, 'Native Shielded Token', 'NST', 6n],
      options,
    ) as Promise<ShieldedTreasuryMintToSelfSimulator>;
  }

  public tokenColor(): Promise<Uint8Array> {
    return this.circuits.impure.tokenColor();
  }

  public mintToSelfAndRecord(
    amount: bigint,
    nonce: Uint8Array,
  ): Promise<ShieldedCoinInfo> {
    return this.circuits.impure.mintToSelfAndRecord(amount, nonce);
  }

  public getTokenBalance(color: Uint8Array): Promise<bigint> {
    return this.circuits.impure.getTokenBalance(color);
  }

  public getReceivedTotal(color: Uint8Array): Promise<bigint> {
    return this.circuits.impure.getReceivedTotal(color);
  }
}
