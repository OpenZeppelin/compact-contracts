import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockConfidentialFungibleTokenBlocklist,
} from '../../../artifacts/ConfidentialFungibleTokenBlocklist/contract/index.js';
import {
  ConfidentialFungibleTokenPrivateState,
  ConfidentialFungibleTokenWitnesses,
  DEFAULT_RANDOMNESS_SEED,
} from '../../../src/token/test/witnesses/ConfidentialFungibleTokenWitnesses.js';

type ConfidentialFungibleTokenBlocklistArgs = readonly [
  name: string,
  symbol: string,
  decimals: bigint,
];

const Base = createSimulator<
  ConfidentialFungibleTokenPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof ConfidentialFungibleTokenWitnesses>,
  MockConfidentialFungibleTokenBlocklist<ConfidentialFungibleTokenPrivateState>,
  ConfidentialFungibleTokenBlocklistArgs
>({
  contractFactory: (witnesses) =>
    new MockConfidentialFungibleTokenBlocklist<ConfidentialFungibleTokenPrivateState>(
      witnesses,
    ),
  defaultPrivateState: () => ConfidentialFungibleTokenPrivateState.generate(),
  contractArgs: (name, symbol, decimals) => [name, symbol, decimals],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ConfidentialFungibleTokenWitnesses(),
  artifactName: 'ConfidentialFungibleTokenBlocklist',
});

/**
 * Integration fixture for the ConfidentialFungibleToken + Blocklist contract
 * (`test/integration/_mocks/ConfidentialFungibleTokenBlocklist`). The witness
 * surface and private state are the base token's.
 */
export class ConfidentialFungibleTokenBlocklistSimulator extends Base {
  static async create(
    name: string,
    symbol: string,
    decimals: bigint,
    options: SimulatorOptions<
      ConfidentialFungibleTokenPrivateState,
      ReturnType<typeof ConfidentialFungibleTokenWitnesses>
    > = {},
  ): Promise<ConfidentialFungibleTokenBlocklistSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [name, symbol, decimals],
      options,
    ) as Promise<ConfidentialFungibleTokenBlocklistSimulator>;
  }

  public register(): Promise<Uint8Array> {
    return this.circuits.impure.register();
  }

  public mint(account: Uint8Array, value: bigint): Promise<[]> {
    return this.circuits.impure.mint(account, value);
  }

  /** @description Sweeps the caller's pending, then rejects a blocked caller. */
  public sweep(): Promise<Uint8Array> {
    return this.circuits.impure.sweep();
  }

  /** @description Clears the caller's memos, then rejects a blocked caller. */
  public clearMemos(expectedEpoch: bigint): Promise<Uint8Array> {
    return this.circuits.impure.clearMemos(expectedEpoch);
  }

  public block(account: Uint8Array): Promise<[]> {
    return this.circuits.impure.block(account);
  }

  public unblock(account: Uint8Array): Promise<[]> {
    return this.circuits.impure.unblock(account);
  }

  public isBlocked(account: Uint8Array): Promise<boolean> {
    return this.circuits.impure.isBlocked(account);
  }

  public readonly privateState = {
    /**
     * @description Replaces SK, EK, and clears the plaintext cache atomically,
     * to switch between user identities mid-test.
     */
    switchIdentity: (
      newSK: Uint8Array,
      newEK: Uint8Array,
    ): Promise<ConfidentialFungibleTokenPrivateState> =>
      this.updatePrivateState((current) => ({
        secretKey: newSK,
        encryptionKey: newEK,
        plaintextCache: new Map<string, bigint>(),
        randomnessSeed: current.randomnessSeed ?? DEFAULT_RANDOMNESS_SEED,
      })),
  };
}
