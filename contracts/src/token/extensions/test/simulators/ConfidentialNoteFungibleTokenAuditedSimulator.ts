import type {
  JubjubPoint,
  MerkleTreePathEntry,
} from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type Audit_AuditRecord as AuditRecord,
  type ContractAddress,
  type Core_Note,
  type Either,
  ledger,
  Contract as MockAudited,
  pureCircuits,
  type Audit_RecoveredRecord as RecoveredRecord,
} from '../../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenAudited/contract/index.js';
import {
  type CustodialConfidentialNoteFungibleTokenPrivateState,
  CustodialConfidentialNoteFungibleTokenWitnesses,
  type CustodialWallet,
  createCustodialWallet,
  type ICustodialConfidentialNoteFungibleTokenWitnesses,
  NOTE_SALT,
  CustodialConfidentialNoteFungibleTokenPrivateState as PrivateState,
} from '../../../presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

export type { AuditRecord, RecoveredRecord };

/** `Identifier`: a `left` public key or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

export type Note = Core_Note;

type Ledger = ReturnType<typeof ledger>;
type Witnesses = ICustodialConfidentialNoteFungibleTokenWitnesses<
  Ledger,
  CustodialConfidentialNoteFungibleTokenPrivateState
>;
type Options = SimulatorOptions<
  CustodialConfidentialNoteFungibleTokenPrivateState,
  Witnesses
>;

type AuditedArgs = readonly [noteSalt: Uint8Array, auditKey: JubjubPoint];

const ConfidentialNoteFungibleTokenAuditedSimulatorBase = createSimulator<
  CustodialConfidentialNoteFungibleTokenPrivateState,
  Ledger,
  Witnesses,
  MockAudited<CustodialConfidentialNoteFungibleTokenPrivateState>,
  AuditedArgs
>({
  contractFactory: (witnesses) =>
    new MockAudited<CustodialConfidentialNoteFungibleTokenPrivateState>(
      witnesses,
    ),
  defaultPrivateState: () => PrivateState.generate(),
  contractArgs: (noteSalt, auditKey) => [noteSalt, auditKey],
  ledgerExtractor: (state) => ledger(state),
  // Fallback only: `create` always passes its own witnesses.
  witnessesFactory: () =>
    CustodialConfidentialNoteFungibleTokenWitnesses<Ledger>(
      createCustodialWallet(),
    ),
  artifactName: 'MockConfidentialNoteFungibleTokenAudited',
});

/**
 * Simulator for the core + audit composition.
 *
 * The caller's secret and the seed are witness inputs: set them on
 * {@link wallet}. A spend takes the note and its path entries as arguments,
 * see {@link pathOf}. Every created note gets one record in the list of the
 * `auditKey` the call names.
 */
export class ConfidentialNoteFungibleTokenAuditedSimulator extends ConfidentialNoteFungibleTokenAuditedSimulatorBase {
  /** The private inputs the witnesses answer with. Mutate between calls. */
  public wallet!: CustodialWallet;

  /**
   * @param options Standard simulator options, plus the `auditKey`, the
   * `noteSalt` (default {@link NOTE_SALT}) and a `wallet` to reuse across
   * deployments. Passing `options.witnesses` takes over witness wiring
   * entirely and leaves {@link wallet} disconnected.
   */
  static async create(
    options: Options & {
      auditKey: JubjubPoint;
      noteSalt?: Uint8Array;
      wallet?: CustodialWallet;
    },
  ): Promise<ConfidentialNoteFungibleTokenAuditedSimulator> {
    const { auditKey, noteSalt, wallet: givenWallet, ...rest } = options;
    const wallet = givenWallet ?? createCustodialWallet();
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    const simulator = (await super.create([noteSalt ?? NOTE_SALT, auditKey], {
      ...rest,
      witnesses:
        rest.witnesses ??
        CustodialConfidentialNoteFungibleTokenWitnesses<Ledger>(wallet),
    })) as ConfidentialNoteFungibleTokenAuditedSimulator;
    simulator.wallet = wallet;
    return simulator;
  }

  /** Registers `auditKey` with an empty list. Ungated. */
  public _addAuditor(auditKey: JubjubPoint): Promise<[]> {
    return this.circuits.impure._addAuditor(auditKey);
  }

  /** Drops `auditKey` and its list. Ungated. */
  public _removeAuditor(auditKey: JubjubPoint): Promise<[]> {
    return this.circuits.impure._removeAuditor(auditKey);
  }

  /** Mints `value` to `recipientPk` and audits it to `auditKey`. Ungated. */
  public mint(
    recipientPk: Identifier,
    value: bigint,
    auditKey: JubjubPoint,
  ): Promise<Note> {
    return this.circuits.impure.mint(recipientPk, value, auditKey);
  }

  /** Spends the caller's `note` into a recipient note plus change, both audited. */
  public transfer(
    recipientPk: Identifier,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    auditKey: JubjubPoint,
  ): Promise<[Note, Note]> {
    return this.circuits.impure.transfer(
      recipientPk,
      value,
      note,
      path,
      auditKey,
    );
  }

  /** Burns `value` from the caller's `note` and audits the change. */
  public burn(
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    auditKey: JubjubPoint,
  ): Promise<Note> {
    return this.circuits.impure.burn(value, note, path, auditKey);
  }

  /** Consumes `targetPk`'s `note` and re-mints its value to `recoveryPk`, audited. Ungated. */
  public seize(
    targetPk: Identifier,
    recoveryPk: Identifier,
    note: Note,
    path: MerkleTreePathEntry[],
    auditKey: JubjubPoint,
  ): Promise<Note> {
    return this.circuits.impure.seize(
      targetPk,
      recoveryPk,
      note,
      path,
      auditKey,
    );
  }

  /** The records written to `auditKey`, newest first. Empty for an unregistered key. */
  public async trailOf(auditKey: JubjubPoint): Promise<AuditRecord[]> {
    const trails = (await this.getPublicState()).Audit__auditTrails;
    return trails.member(auditKey) ? [...trails.lookup(auditKey)] : [];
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
