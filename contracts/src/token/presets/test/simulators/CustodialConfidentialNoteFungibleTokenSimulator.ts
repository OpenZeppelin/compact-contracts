import {
  ecMulGenerator,
  type JubjubPoint,
  type MerkleTreePathEntry,
} from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type ContractAddress,
  type Either,
  ledger,
  Contract as MockCustodial,
  pureCircuits,
  type Token_AuditRecord,
  type Token_Delivery,
  type Token_Note,
  type Token_RecoveredNote,
  type Token_RecoveredRecord,
} from '../../../../../artifacts/token/presets/test/mocks/MockCustodialConfidentialNoteFungibleToken/contract/index.js';
import {
  type CustodialConfidentialNoteFungibleTokenPrivateState,
  CustodialConfidentialNoteFungibleTokenWitnesses,
  type CustodialWallet,
  createCustodialWallet,
  type ICustodialConfidentialNoteFungibleTokenWitnesses,
  ISSUER_SALT,
  NOTE_SALT,
  CustodialConfidentialNoteFungibleTokenPrivateState as PrivateState,
} from '../witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

/** `Identifier`: a `left` public key or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

export type Note = Token_Note;

export type AuditRecord = Token_AuditRecord;

export type RecoveredRecord = Token_RecoveredRecord;

export type Delivery = Token_Delivery;

export type RecoveredNote = Token_RecoveredNote;

/** The auditor scalar the specs register by default. */
export const AUDIT_SCALAR = 111222333444555n;

/** `g^AUDIT_SCALAR`, the key every note-creating call passes by default. */
export const AUDIT_KEY: JubjubPoint = ecMulGenerator(AUDIT_SCALAR);

/** The scalar every delivery goes to by default. */
export const EK_SCALAR = 555444333222111n;

/** `g^EK_SCALAR`, the encryption key every note-creating call passes by default. */
export const ENC_PK: JubjubPoint = ecMulGenerator(EK_SCALAR);

type Ledger = ReturnType<typeof ledger>;

/** The path `mint` and `transfer` default to for an unlisted account. */
const UNLISTED_PATH: MerkleTreePathEntry[] = Array.from({ length: 32 }, () => ({
  sibling: { field: 0n },
  goes_left: false,
}));
type Witnesses = ICustodialConfidentialNoteFungibleTokenWitnesses<
  Ledger,
  CustodialConfidentialNoteFungibleTokenPrivateState
>;
type Options = SimulatorOptions<
  CustodialConfidentialNoteFungibleTokenPrivateState,
  Witnesses
>;

type CustodialArgs = readonly [
  issuer: Identifier,
  issuerSalt: Uint8Array,
  noteSalt: Uint8Array,
  inits: bigint,
];

const CustodialConfidentialNoteFungibleTokenSimulatorBase = createSimulator<
  CustodialConfidentialNoteFungibleTokenPrivateState,
  Ledger,
  Witnesses,
  MockCustodial<CustodialConfidentialNoteFungibleTokenPrivateState>,
  CustodialArgs
>({
  contractFactory: (witnesses) =>
    new MockCustodial<CustodialConfidentialNoteFungibleTokenPrivateState>(
      witnesses,
    ),
  defaultPrivateState: () => PrivateState.generate(),
  contractArgs: (issuer, issuerSalt, noteSalt, inits) => [
    issuer,
    issuerSalt,
    noteSalt,
    inits,
  ],
  ledgerExtractor: (state) => ledger(state),
  // Fallback only: `create` always passes its own witnesses.
  witnessesFactory: () =>
    CustodialConfidentialNoteFungibleTokenWitnesses<Ledger>(
      createCustodialWallet(),
    ),
  artifactName: 'MockCustodialConfidentialNoteFungibleToken',
});

/**
 * CustodialConfidentialNoteFungibleToken simulator.
 *
 * The caller's secret and the seed are witness inputs: set them on
 * {@link wallet}. The secret acts as the issuer in `mint`, `seize`,
 * `addAuditor`, `removeAuditor`, `allow`, `disallow`, `freeze`, `unfreeze`
 * and `transferOwnership`, and as a holder in
 * `transfer` and `burn`. A spend takes the note and its path entries as
 * arguments, see {@link pathOf}. `mint` and `transfer` also take the
 * recipient's allowlist path, see {@link allowPathOf}. `mint`, `transfer`,
 * `burn` and `seize` pass {@link auditKey} unless given another key. Nothing
 * registers it: a spec calls {@link addAuditor} in its setup. Every
 * encryption key defaults to {@link defaultEncPk} and comes last, after
 * `auditKey`.
 */
export class CustodialConfidentialNoteFungibleTokenSimulator extends CustodialConfidentialNoteFungibleTokenSimulatorBase {
  /** The private inputs the witnesses answer with. Mutate between calls. */
  public wallet!: CustodialWallet;

  /** The key note-creating calls record to by default. Mutate between calls. */
  public auditKey: JubjubPoint = AUDIT_KEY;

  /** The key every delivery goes to by default. Mutate between calls. */
  public defaultEncPk: JubjubPoint = ENC_PK;

  /**
   * @param options Standard simulator options, plus a `wallet` to reuse across
   * deployments, both salts (default {@link ISSUER_SALT} and
   * {@link NOTE_SALT}), the `issuer` (default: the wallet's account under the
   * issuer salt) and `inits`, the number of `initialize` calls the
   * constructor makes (default 1). Passing `options.witnesses` takes over
   * witness wiring entirely and leaves {@link wallet} disconnected.
   */
  static async create(
    options: Options & {
      wallet?: CustodialWallet;
      issuer?: Identifier;
      issuerSalt?: Uint8Array;
      noteSalt?: Uint8Array;
      inits?: bigint;
    } = {},
  ): Promise<CustodialConfidentialNoteFungibleTokenSimulator> {
    const {
      wallet: givenWallet,
      issuer,
      issuerSalt,
      noteSalt,
      inits,
      ...rest
    } = options;
    const wallet = givenWallet ?? createCustodialWallet();
    const salt = issuerSalt ?? ISSUER_SALT;
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    const simulator = (await super.create(
      [
        issuer ?? pureCircuits.deriveIdentifier(salt, wallet.secretKey),
        salt,
        noteSalt ?? NOTE_SALT,
        inits ?? 1n,
      ],
      {
        ...rest,
        witnesses:
          rest.witnesses ??
          CustodialConfidentialNoteFungibleTokenWitnesses<Ledger>(wallet),
      },
    )) as CustodialConfidentialNoteFungibleTokenSimulator;
    simulator.wallet = wallet;
    return simulator;
  }

  /**
   * Mints `value` to the listed `recipientPk`. Gated by the issuer secret.
   * `recipientAllowPath` defaults to {@link defaultAllowPathOf}.
   */
  public async mint(
    recipientPk: Identifier,
    value: bigint,
    recipientAllowPath?: MerkleTreePathEntry[],
    auditKey: JubjubPoint = this.auditKey,
    recipientEncPk: JubjubPoint = this.defaultEncPk,
  ): Promise<Note> {
    return this.circuits.impure.mint(
      recipientPk,
      recipientEncPk,
      value,
      recipientAllowPath ?? (await this.defaultAllowPathOf(recipientPk)),
      auditKey,
    );
  }

  /**
   * Spends the caller's `note` into a listed recipient's note plus change.
   * `recipientAllowPath` defaults to {@link defaultAllowPathOf}.
   */
  public async transfer(
    recipientPk: Identifier,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    recipientAllowPath?: MerkleTreePathEntry[],
    auditKey: JubjubPoint = this.auditKey,
    recipientEncPk: JubjubPoint = this.defaultEncPk,
    callerEncPk: JubjubPoint = this.defaultEncPk,
  ): Promise<[Note, Note]> {
    return this.circuits.impure.transfer(
      recipientPk,
      recipientEncPk,
      callerEncPk,
      value,
      note,
      path,
      recipientAllowPath ?? (await this.defaultAllowPathOf(recipientPk)),
      auditKey,
    );
  }

  /** Burns `value` from the caller's `note` and returns the change. */
  public burn(
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    auditKey: JubjubPoint = this.auditKey,
    callerEncPk: JubjubPoint = this.defaultEncPk,
  ): Promise<Note> {
    return this.circuits.impure.burn(value, note, path, callerEncPk, auditKey);
  }

  /**
   * Spends `targetPk`'s `note` with no signature from it and mints its value
   * to `recoveryPk`. Gated by the issuer secret.
   */
  public seize(
    targetPk: Identifier,
    recoveryPk: Identifier,
    note: Note,
    path: MerkleTreePathEntry[],
    auditKey: JubjubPoint = this.auditKey,
    recoveryEncPk: JubjubPoint = this.defaultEncPk,
  ): Promise<Note> {
    return this.circuits.impure.seize(
      targetPk,
      recoveryPk,
      recoveryEncPk,
      note,
      path,
      auditKey,
    );
  }

  /** Registers `auditKey`. Gated by the issuer secret. */
  public addAuditor(auditKey: JubjubPoint): Promise<[]> {
    return this.circuits.impure.addAuditor(auditKey);
  }

  /** Drops `auditKey` and its records. Gated by the issuer secret. */
  public removeAuditor(auditKey: JubjubPoint): Promise<[]> {
    return this.circuits.impure.removeAuditor(auditKey);
  }

  /** Adds `account` to the allowlist. Gated by the issuer secret. */
  public allow(account: Identifier): Promise<[]> {
    return this.circuits.impure.allow(account);
  }

  /** Removes `account`, whose leaf `path` proves. Gated by the issuer secret. */
  public disallow(
    account: Identifier,
    path: MerkleTreePathEntry[],
  ): Promise<[]> {
    return this.circuits.impure.disallow(account, path);
  }

  /** Freezes the note with this nullifier. Gated by the issuer secret. */
  public freeze(nullifier: Uint8Array): Promise<[]> {
    return this.circuits.impure.freeze(nullifier);
  }

  /** Unfreezes the note with this nullifier. Gated by the issuer secret. */
  public unfreeze(nullifier: Uint8Array): Promise<[]> {
    return this.circuits.impure.unfreeze(nullifier);
  }

  /** Whether the note with this nullifier is frozen. */
  public isFrozen(nullifier: Uint8Array): Promise<boolean> {
    return this.circuits.impure.isFrozen(nullifier);
  }

  /** Hands the issuer role to `newOwner`. Gated by the issuer secret. */
  public transferOwnership(newOwner: Identifier): Promise<[]> {
    return this.circuits.impure.transferOwnership(newOwner);
  }

  /** The current issuer id. */
  public owner(): Promise<Identifier> {
    return this.circuits.impure.owner();
  }

  public deriveIdentifier(
    salt: Uint8Array,
    secretKey: Uint8Array,
  ): Promise<Identifier> {
    return this.circuits.pure.deriveIdentifier(salt, secretKey);
  }

  public commitOf(note: Note, pk: Identifier): Promise<Uint8Array> {
    return this.circuits.pure.commitOf(note, pk);
  }

  public nullifierOf(note: Note): Promise<Uint8Array> {
    return this.circuits.pure.nullifierOf(note);
  }

  public leafOf(account: Identifier): Promise<Uint8Array> {
    return this.circuits.pure.leafOf(account);
  }

  public readAuditRecord(
    record: AuditRecord,
    auditScalar: bigint,
  ): Promise<RecoveredRecord> {
    return this.circuits.pure.readAuditRecord(record, auditScalar);
  }

  public readDelivery(
    delivery: Delivery,
    ekScalar: bigint,
  ): Promise<RecoveredNote> {
    return this.circuits.pure.readDelivery(delivery, ekScalar);
  }

  /** Every `_deliveries` entry, newest first. */
  public async deliveries(): Promise<Delivery[]> {
    return [...(await this.getPublicState()).Token__deliveries];
  }

  /** The records written to `auditKey`, newest first. Empty for an unregistered key. */
  public async trailOf(auditKey: JubjubPoint): Promise<AuditRecord[]> {
    const trails = (await this.getPublicState()).Token__auditTrails;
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
    ).Token__commitments.findPathForLeaf(pureCircuits.commitOf(note, ownerPk));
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
    const path = await this.findAllowPath(account);
    if (path === undefined) {
      throw new Error('allowPathOf: leaf not found in tree');
    }
    return path;
  }

  /**
   * {@link allowPathOf}, or an all-zero path when `account` has no live leaf,
   * so a call for an unlisted account still reaches the circuit and fails
   * there.
   */
  private async defaultAllowPathOf(
    account: Identifier,
  ): Promise<MerkleTreePathEntry[]> {
    return (await this.findAllowPath(account)) ?? UNLISTED_PATH;
  }

  private async findAllowPath(
    account: Identifier,
  ): Promise<MerkleTreePathEntry[] | undefined> {
    return (await this.getPublicState()).Token__allowed.findPathForLeaf(
      pureCircuits.leafOf(account),
    )?.path;
  }
}
