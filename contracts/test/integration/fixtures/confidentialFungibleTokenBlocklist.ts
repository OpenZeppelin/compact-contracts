import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import { deriveEncryptionPk } from '#test-utils/fixtures/elgamal.js';
import {
  ledger,
  Contract as MockConfidentialFungibleTokenBlocklist,
} from '../../../artifacts/integration/ComposedConfidentialFungibleTokenBlocklist/contract/index.js';
import {
  ConfidentialFungibleTokenPrivateState,
  ConfidentialFungibleTokenWitnesses,
  DEFAULT_RANDOMNESS_SEED,
} from '../../../src/token/test/witnesses/ConfidentialFungibleTokenWitnesses.js';
import {
  AuthPrfPseudonymPrivateState,
  AuthPrfPseudonymWitnesses,
} from './AuthPrfPseudonymWitnesses.js';
import {
  type ComposedCftPrivateState,
  type TestUser,
  TOKEN_DECIMALS,
  TOKEN_NAME,
  TOKEN_SYMBOL,
} from './confidentialFungibleTokenPublicSupply.js';

/**
 * Integration fixture for
 * `test/integration/_mocks/ComposedConfidentialFungibleTokenBlocklist`: the
 * production token module with `Blocklist` gating the caller of `sweep` and
 * `clearMemos`. Authenticates through `AuthPrfPseudonym` like the
 * public-supply fixture and reuses its test users.
 */
type ConfidentialFungibleTokenBlocklistArgs = readonly [
  name: string,
  symbol: string,
  decimals: bigint,
];

const generatePrivateState = (): ComposedCftPrivateState => ({
  ...AuthPrfPseudonymPrivateState.generate(),
  ...ConfidentialFungibleTokenPrivateState.generate(),
});

const composedWitnesses = <L>() => ({
  ...AuthPrfPseudonymWitnesses<L, ComposedCftPrivateState>(),
  ...ConfidentialFungibleTokenWitnesses<L, ComposedCftPrivateState>(),
});

type ComposedWitnesses = ReturnType<
  typeof composedWitnesses<ReturnType<typeof ledger>>
>;

const Base = createSimulator<
  ComposedCftPrivateState,
  ReturnType<typeof ledger>,
  ComposedWitnesses,
  MockConfidentialFungibleTokenBlocklist<ComposedCftPrivateState>,
  ConfidentialFungibleTokenBlocklistArgs
>({
  contractFactory: (witnesses) =>
    new MockConfidentialFungibleTokenBlocklist<ComposedCftPrivateState>(
      witnesses,
    ),
  defaultPrivateState: () => generatePrivateState(),
  contractArgs: (name, symbol, decimals) => [name, symbol, decimals],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => composedWitnesses(),
  artifactName: 'ComposedConfidentialFungibleTokenBlocklist',
});

export class ConfidentialFungibleTokenBlocklistSimulator extends Base {
  static async create(
    name: string,
    symbol: string,
    decimals: bigint,
    options: SimulatorOptions<ComposedCftPrivateState, ComposedWitnesses> = {},
  ): Promise<ConfidentialFungibleTokenBlocklistSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [name, symbol, decimals],
      options,
    ) as Promise<ConfidentialFungibleTokenBlocklistSimulator>;
  }

  /** @description Registers the active identity with the key derived from its EK. */
  public async register(): Promise<Uint8Array> {
    const ek = (await this.getPrivateState()).encryptionKey;
    return this.circuits.impure.registerWithKey(deriveEncryptionPk(ek));
  }

  public mint(account: Uint8Array, value: bigint): Promise<[]> {
    return this.circuits.impure.mint(account, value);
  }

  /** @description Gated: rejects when the returned caller id is blocked. */
  public sweep(): Promise<Uint8Array> {
    return this.circuits.impure.sweep();
  }

  /** @description Gated: rejects when the returned caller id is blocked. */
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
    ): Promise<ComposedCftPrivateState> =>
      this.updatePrivateState((current) => ({
        secretKey: newSK,
        encryptionKey: newEK,
        plaintextCache: new Map<string, bigint>(),
        randomnessSeed: current.randomnessSeed ?? DEFAULT_RANDOMNESS_SEED,
      })),
  };
}

/** Deploys a fresh blocklist-gated token with the shared metadata. */
export function deployBlocklistCft(): Promise<ConfidentialFungibleTokenBlocklistSimulator> {
  return ConfidentialFungibleTokenBlocklistSimulator.create(
    TOKEN_NAME,
    TOKEN_SYMBOL,
    TOKEN_DECIMALS,
  );
}

/** Switches the active identity to `user`. */
export async function actAs(
  cft: ConfidentialFungibleTokenBlocklistSimulator,
  user: TestUser,
): Promise<void> {
  await cft.privateState.switchIdentity(user.secretKey, user.encryptionKey);
}
