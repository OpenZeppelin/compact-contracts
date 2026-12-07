import type { MerkleTreePathEntry } from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type ContractAddress,
  type Core_Note,
  type Either,
  ledger,
  Contract as MockAllowlisted,
  pureCircuits,
} from '../../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenAllowlisted/contract/index.js';
import { NOTE_SALT } from '../../../presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

/** `Identifier`: a `left` public key or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

export type Note = Core_Note;

// The mock declares no witnesses, so the private state and witness set are
// both empty.
type PrivateState = Record<string, never>;
const PrivateState: PrivateState = {};
const Witnesses = () => ({});

type Ledger = ReturnType<typeof ledger>;
type Options = SimulatorOptions<PrivateState, ReturnType<typeof Witnesses>>;

type AllowlistedArgs = readonly [noteSalt: Uint8Array];

const ConfidentialNoteFungibleTokenAllowlistedSimulatorBase = createSimulator<
  PrivateState,
  Ledger,
  ReturnType<typeof Witnesses>,
  MockAllowlisted<PrivateState>,
  AllowlistedArgs
>({
  contractFactory: (witnesses) => new MockAllowlisted<PrivateState>(witnesses),
  defaultPrivateState: () => PrivateState,
  contractArgs: (noteSalt) => [noteSalt],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Witnesses(),
  artifactName: 'MockConfidentialNoteFungibleTokenAllowlisted',
});

/**
 * ConfidentialNoteFungibleTokenAllowlisted simulator: the core and
 * `AllowlistPrivate`, both at depth 32.
 *
 * Each method is a thin pass-through to the mock's matching circuit. The
 * caller's secret and the nonce seed are arguments. A spend takes the note and
 * its path entries (see {@link pathOf}) and one allowlist path per checked
 * account (see {@link allowPathOf}).
 */
export class ConfidentialNoteFungibleTokenAllowlistedSimulator extends ConfidentialNoteFungibleTokenAllowlistedSimulatorBase {
  /**
   * @param options Standard simulator options, plus the `noteSalt` (default
   * {@link NOTE_SALT}).
   */
  static async create(
    options: Options & { noteSalt?: Uint8Array } = {},
  ): Promise<ConfidentialNoteFungibleTokenAllowlistedSimulator> {
    const { noteSalt, ...rest } = options;
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    return (await super.create(
      [noteSalt ?? NOTE_SALT],
      rest,
    )) as ConfidentialNoteFungibleTokenAllowlistedSimulator;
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

  /** Mints `value` to the member `recipientPk`. Ungated. */
  public mint(
    recipientPk: Identifier,
    value: bigint,
    recipientAllowPath: MerkleTreePathEntry[],
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.mint(
      recipientPk,
      value,
      recipientAllowPath,
      secretSeed,
    );
  }

  /** Spends the member caller's `note` into a member recipient's note plus change. */
  public transfer(
    recipientPk: Identifier,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    spenderAllowPath: MerkleTreePathEntry[],
    recipientAllowPath: MerkleTreePathEntry[],
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<[Note, Note]> {
    return this.circuits.impure.transfer(
      recipientPk,
      value,
      note,
      path,
      spenderAllowPath,
      recipientAllowPath,
      secretKey,
      secretSeed,
    );
  }

  /** Burns `value` from the member caller's `note` and returns the change. */
  public burn(
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    spenderAllowPath: MerkleTreePathEntry[],
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.burn(
      value,
      note,
      path,
      spenderAllowPath,
      secretKey,
      secretSeed,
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
    ownerPk: Identifier,
  ): Promise<MerkleTreePathEntry[]> {
    const path = (
      await this.getPublicState()
    ).Core__commitments.findPathForLeaf(pureCircuits.commitOf(note, ownerPk));
    if (path === undefined) {
      throw new Error('pathOf: commitment not found in tree');
    }
    return path.path;
  }

  /**
   * The path entries of `account`'s allowlist leaf, read from the current
   * tree.
   *
   * @throws If the account has no live leaf.
   */
  public async allowPathOf(
    account: Identifier,
  ): Promise<MerkleTreePathEntry[]> {
    const path = (
      await this.getPublicState()
    ).Allowlist__allowed.findPathForLeaf(pureCircuits.leafOf(account));
    if (path === undefined) {
      throw new Error('allowPathOf: leaf not found in tree');
    }
    return path.path;
  }
}
