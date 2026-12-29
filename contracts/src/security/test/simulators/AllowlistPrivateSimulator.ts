import type { MerkleTreePathEntry } from '@midnightntwrk/compact-runtime-v1';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type ContractAddress,
  type Either,
  ledger,
  Contract as MockAllowlistPrivate,
  pureCircuits,
} from '../../../../artifacts/security/test/mocks/MockAllowlistPrivate/contract/index.js';

/** `Identifier`: a `left` public key or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

// The mock declares no witnesses, so the private state and witness set are
// both empty.
type EmptyPrivateState = Record<string, never>;
const EmptyPrivateState: EmptyPrivateState = {};
const emptyWitnesses = () => ({});

/** The slot a path leads from: bit `i` is set when entry `i` is a right child. */
export const slotOf = (path: MerkleTreePathEntry[]): bigint =>
  path.reduce(
    (slot, entry, i) => (entry.goes_left ? slot : slot + (1n << BigInt(i))),
    0n,
  );

type Ledger = ReturnType<typeof ledger>;
type Witnesses = ReturnType<typeof emptyWitnesses>;

const AllowlistPrivateSimulatorBase = createSimulator<
  EmptyPrivateState,
  Ledger,
  Witnesses,
  MockAllowlistPrivate<EmptyPrivateState>,
  readonly []
>({
  contractFactory: (witnesses) =>
    new MockAllowlistPrivate<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => EmptyPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => emptyWitnesses(),
  artifactName: 'MockAllowlistPrivate',
});

/**
 * AllowlistPrivate simulator, at depth 32.
 *
 * A membership check takes the account's path as an argument, see
 * {@link allowPathOf}.
 */
export class AllowlistPrivateSimulator extends AllowlistPrivateSimulatorBase {
  static async create(
    options: SimulatorOptions<EmptyPrivateState, Witnesses> = {},
  ): Promise<AllowlistPrivateSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    return super.create([], options) as Promise<AllowlistPrivateSimulator>;
  }

  /** Asserts that `account` is a member, by `path`. */
  public assertAllowed(
    account: Identifier,
    path: MerkleTreePathEntry[],
  ): Promise<[]> {
    return this.circuits.impure.assertAllowed(account, path);
  }

  /** Adds `account` to the list. Ungated. */
  public _allow(account: Identifier): Promise<[]> {
    return this.circuits.impure._allow(account);
  }

  /** Removes `account`, whose leaf `path` proves. Ungated. */
  public _disallow(
    account: Identifier,
    path: MerkleTreePathEntry[],
  ): Promise<[]> {
    return this.circuits.impure._disallow(account, path);
  }

  /**
   * The path entries of `account`'s leaf, read from the current tree.
   *
   * @throws If the account has no live leaf.
   */
  public async allowPathOf(
    account: Identifier,
  ): Promise<MerkleTreePathEntry[]> {
    const path = (
      await this.getPublicState()
    ).AllowlistPrivate__allowed.findPathForLeaf(pureCircuits.leafOf(account));
    if (path === undefined) {
      throw new Error('allowPathOf: leaf not found in tree');
    }
    return path.path;
  }
}
