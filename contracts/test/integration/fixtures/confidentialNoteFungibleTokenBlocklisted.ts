import type { MerkleTreePathEntry } from '@midnightntwrk/compact-runtime-v1';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type ContractAddress,
  type Core_Note,
  type Either,
  ledger,
  Contract as MockBlocklisted,
  pureCircuits,
} from '../../../artifacts/integration/ConfidentialNoteFungibleTokenBlocklisted/contract/index.js';
import { NOTE_SALT } from '../../../src/token/presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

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

type BlocklistedArgs = readonly [noteSalt: Uint8Array];

const ConfidentialNoteFungibleTokenBlocklistedSimulatorBase = createSimulator<
  PrivateState,
  Ledger,
  ReturnType<typeof Witnesses>,
  MockBlocklisted<PrivateState>,
  BlocklistedArgs
>({
  contractFactory: (witnesses) => new MockBlocklisted<PrivateState>(witnesses),
  defaultPrivateState: () => PrivateState,
  contractArgs: (noteSalt) => [noteSalt],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Witnesses(),
  artifactName: 'ConfidentialNoteFungibleTokenBlocklisted',
});

/**
 * Integration fixture for
 * `test/integration/_mocks/ConfidentialNoteFungibleTokenBlocklisted`: the core
 * + `Blocklist` composition.
 *
 * Each method is a thin pass-through to the mock's matching circuit. The
 * spender's secret and the nonce seed are arguments. A spend takes the note
 * and its path entries, see {@link pathOf}. `mint`, `seize`, `_block` and
 * `_unblock` are ungated.
 */
export class ConfidentialNoteFungibleTokenBlocklistedSimulator extends ConfidentialNoteFungibleTokenBlocklistedSimulatorBase {
  /**
   * @param options Standard simulator options, plus the `noteSalt` (default
   * {@link NOTE_SALT}).
   */
  static async create(
    options: Options & { noteSalt?: Uint8Array } = {},
  ): Promise<ConfidentialNoteFungibleTokenBlocklistedSimulator> {
    const { noteSalt, ...rest } = options;
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    return (await super.create(
      [noteSalt ?? NOTE_SALT],
      rest,
    )) as ConfidentialNoteFungibleTokenBlocklistedSimulator;
  }

  /** Mints `value` to `recipientPk`. Ungated. */
  public mint(
    recipientPk: Identifier,
    value: bigint,
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.mint(recipientPk, value, secretSeed);
  }

  /** Spends the caller's unblocked `note` into a recipient note plus change. */
  public transfer(
    recipientPk: Identifier,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<[Note, Note]> {
    return this.circuits.impure.transfer(
      recipientPk,
      value,
      note,
      path,
      secretKey,
      secretSeed,
    );
  }

  /** Burns `value` from the caller's unblocked `note` and returns the change. */
  public burn(
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.burn(value, note, path, secretKey, secretSeed);
  }

  /** Blocks `nf`. Ungated. */
  public _block(nf: Uint8Array): Promise<[]> {
    return this.circuits.impure._block(nf);
  }

  /** Unblocks `nf`. Ungated. */
  public _unblock(nf: Uint8Array): Promise<[]> {
    return this.circuits.impure._unblock(nf);
  }

  public isBlocked(nf: Uint8Array): Promise<boolean> {
    return this.circuits.impure.isBlocked(nf);
  }

  /**
   * Consumes `targetPk`'s `note`, blocked or not, and mints its value to
   * `recoveryPk`. Ungated.
   */
  public seize(
    targetPk: Identifier,
    recoveryPk: Identifier,
    note: Note,
    path: MerkleTreePathEntry[],
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.seize(
      targetPk,
      recoveryPk,
      note,
      path,
      secretSeed,
    );
  }

  public nullifierOf(note: Note): Promise<Uint8Array> {
    return this.circuits.pure.nullifierOf(note);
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
}
