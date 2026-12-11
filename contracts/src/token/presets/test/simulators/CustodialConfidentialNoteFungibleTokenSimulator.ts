import { getRandomValues } from 'node:crypto';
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
  ISSUER_SALT,
  NOTE_SALT,
} from '../witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

/** `Identifier`: a `left` public key or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

export type Note = Token_Note;

export type AuditRecord = Token_AuditRecord;

export type RecoveredRecord = Token_RecoveredRecord;

export type Delivery = Token_Delivery;

export type RecoveredNote = Token_RecoveredNote;

/** The name every test deployment is initialized with by default. */
export const TOKEN_NAME = 'Custodial Note';

/** The symbol every test deployment is initialized with by default. */
export const TOKEN_SYMBOL = 'CNOTE';

/** The decimals every test deployment is initialized with by default. */
export const TOKEN_DECIMALS = 6n;

/** The auditor scalar the specs register by default. */
export const AUDIT_SCALAR = 111222333444555n;

/** `g^AUDIT_SCALAR`, the key every note-creating call passes by default. */
export const AUDIT_KEY: JubjubPoint = ecMulGenerator(AUDIT_SCALAR);

/** The scalar every delivery goes to by default. */
export const EK_SCALAR = 555444333222111n;

/** `g^EK_SCALAR`, the encryption key every note-creating call passes by default. */
export const ENC_PK: JubjubPoint = ecMulGenerator(EK_SCALAR);

/** An all-zero allowlist path, for an account with no live leaf. */
export const UNLISTED_PATH: MerkleTreePathEntry[] = Array.from(
  { length: 32 },
  () => ({
    sibling: { field: 0n },
    goes_left: false,
  }),
);

// The mock declares no witnesses, so the private state and witness set are
// both empty.
type PrivateState = Record<string, never>;
const PrivateState: PrivateState = {};
const Witnesses = () => ({});

type Ledger = ReturnType<typeof ledger>;
type Options = SimulatorOptions<PrivateState, ReturnType<typeof Witnesses>>;

type CustodialArgs = readonly [
  issuer: Identifier,
  issuerSalt: Uint8Array,
  noteSalt: Uint8Array,
  name: string,
  symbol: string,
  decimals: bigint,
  inits: bigint,
];

const CustodialConfidentialNoteFungibleTokenSimulatorBase = createSimulator<
  PrivateState,
  Ledger,
  ReturnType<typeof Witnesses>,
  MockCustodial<PrivateState>,
  CustodialArgs
>({
  contractFactory: (witnesses) => new MockCustodial<PrivateState>(witnesses),
  defaultPrivateState: () => PrivateState,
  contractArgs: (
    issuer,
    issuerSalt,
    noteSalt,
    name,
    symbol,
    decimals,
    inits,
  ) => [issuer, issuerSalt, noteSalt, name, symbol, decimals, inits],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Witnesses(),
  artifactName: 'MockCustodialConfidentialNoteFungibleToken',
});

/**
 * CustodialConfidentialNoteFungibleToken simulator.
 *
 * Each method is a thin pass-through to the mock's matching circuit, with the
 * same parameters in the same order. The caller's secret and the seed are
 * arguments: a spec acts as any secret by passing it. A spend takes the note
 * and its path entries, see {@link pathOf}. `mint`, `transfer` and `seize`
 * take the recipient's allowlist path, see {@link allowPathOf}, and
 * `transfer` and `burn` the caller's, see {@link defaultCallerAllowPathOf}.
 * Nothing registers an auditor: a spec calls {@link addAuditor} in its setup.
 */
export class CustodialConfidentialNoteFungibleTokenSimulator extends CustodialConfidentialNoteFungibleTokenSimulatorBase {
  /**
   * @param options Standard simulator options, plus both salts (default
   * {@link ISSUER_SALT} and {@link NOTE_SALT}), the `issuer` (default: the
   * account of `secretKey` under the issuer salt, a fresh random secret when
   * none is given), the metadata (default {@link TOKEN_NAME},
   * {@link TOKEN_SYMBOL} and {@link TOKEN_DECIMALS}) and `inits`, the number
   * of `initialize` calls the constructor makes (default 1).
   */
  static async create(
    options: Options & {
      secretKey?: Uint8Array;
      issuer?: Identifier;
      issuerSalt?: Uint8Array;
      noteSalt?: Uint8Array;
      name?: string;
      symbol?: string;
      decimals?: bigint;
      inits?: bigint;
    } = {},
  ): Promise<CustodialConfidentialNoteFungibleTokenSimulator> {
    const {
      secretKey,
      issuer,
      issuerSalt,
      noteSalt,
      name,
      symbol,
      decimals,
      inits,
      ...rest
    } = options;
    const salt = issuerSalt ?? ISSUER_SALT;
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    return (await super.create(
      [
        issuer ??
          pureCircuits.deriveIdentifier(
            salt,
            secretKey ?? new Uint8Array(getRandomValues(Buffer.alloc(32))),
          ),
        salt,
        noteSalt ?? NOTE_SALT,
        name ?? TOKEN_NAME,
        symbol ?? TOKEN_SYMBOL,
        decimals ?? TOKEN_DECIMALS,
        inits ?? 1n,
      ],
      rest,
    )) as CustodialConfidentialNoteFungibleTokenSimulator;
  }

  /** Mints `value` to the listed `recipientPk`. Gated by the issuer secret. */
  public mint(
    recipientPk: Identifier,
    recipientEncPk: JubjubPoint,
    value: bigint,
    recipientAllowPath: MerkleTreePathEntry[],
    auditKey: JubjubPoint,
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.mint(
      recipientPk,
      recipientEncPk,
      value,
      recipientAllowPath,
      auditKey,
      secretKey,
      secretSeed,
    );
  }

  /** Spends the listed caller's `note` into a listed recipient's note and change. */
  public transfer(
    recipientPk: Identifier,
    recipientEncPk: JubjubPoint,
    callerEncPk: JubjubPoint,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    recipientAllowPath: MerkleTreePathEntry[],
    callerAllowPath: MerkleTreePathEntry[],
    auditKey: JubjubPoint,
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<[Note, Note]> {
    return this.circuits.impure.transfer(
      recipientPk,
      recipientEncPk,
      callerEncPk,
      value,
      note,
      path,
      recipientAllowPath,
      callerAllowPath,
      auditKey,
      secretKey,
      secretSeed,
    );
  }

  /** Burns `value` from the listed caller's `note` and returns the change. */
  public burn(
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    callerAllowPath: MerkleTreePathEntry[],
    callerEncPk: JubjubPoint,
    auditKey: JubjubPoint,
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.burn(
      value,
      note,
      path,
      callerAllowPath,
      callerEncPk,
      auditKey,
      secretKey,
      secretSeed,
    );
  }

  /**
   * Spends `targetPk`'s `note` with no signature from it and mints its value
   * to the listed `recoveryPk`. Gated by the issuer secret.
   */
  public seize(
    targetPk: Identifier,
    recoveryPk: Identifier,
    recoveryEncPk: JubjubPoint,
    note: Note,
    path: MerkleTreePathEntry[],
    recoveryAllowPath: MerkleTreePathEntry[],
    auditKey: JubjubPoint,
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.seize(
      targetPk,
      recoveryPk,
      recoveryEncPk,
      note,
      path,
      recoveryAllowPath,
      auditKey,
      secretKey,
      secretSeed,
    );
  }

  /** Registers `auditKey`. Gated by the issuer secret. */
  public addAuditor(auditKey: JubjubPoint, secretKey: Uint8Array): Promise<[]> {
    return this.circuits.impure.addAuditor(auditKey, secretKey);
  }

  /** Drops `auditKey` and its records. Gated by the issuer secret. */
  public removeAuditor(
    auditKey: JubjubPoint,
    secretKey: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.removeAuditor(auditKey, secretKey);
  }

  /** Adds `account` to the allowlist. Gated by the issuer secret. */
  public allow(account: Identifier, secretKey: Uint8Array): Promise<[]> {
    return this.circuits.impure.allow(account, secretKey);
  }

  /** Removes `account`, whose leaf `path` proves. Gated by the issuer secret. */
  public disallow(
    account: Identifier,
    path: MerkleTreePathEntry[],
    secretKey: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.disallow(account, path, secretKey);
  }

  /** Blocks the note with this nullifier. Gated by the issuer secret. */
  public block(nullifier: Uint8Array, secretKey: Uint8Array): Promise<[]> {
    return this.circuits.impure.block(nullifier, secretKey);
  }

  /** Unblocks the note with this nullifier. Gated by the issuer secret. */
  public unblock(nullifier: Uint8Array, secretKey: Uint8Array): Promise<[]> {
    return this.circuits.impure.unblock(nullifier, secretKey);
  }

  /** Whether the note with this nullifier is blocked. */
  public isBlocked(nullifier: Uint8Array): Promise<boolean> {
    return this.circuits.impure.isBlocked(nullifier);
  }

  /** Hands the issuer role to `newOwner`. Gated by the issuer secret. */
  public transferOwnership(
    newOwner: Identifier,
    secretKey: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.transferOwnership(newOwner, secretKey);
  }

  /** The `_blockRevisions` entry of `nullifier`, 0 when absent. */
  public async blockRevisionOf(nullifier: Uint8Array): Promise<bigint> {
    const revisions = (await this.getPublicState()).Token__blockRevisions;
    return revisions.member(nullifier) ? revisions.lookup(nullifier) : 0n;
  }

  /** The current `_auditorRevision`. */
  public async auditorRevision(): Promise<bigint> {
    return (await this.getPublicState()).Token__auditorRevision;
  }

  /** The current `_ownerRevision`. */
  public async ownerRevision(): Promise<bigint> {
    return (await this.getPublicState()).Token__ownerRevision;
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
  public async defaultAllowPathOf(
    account: Identifier,
  ): Promise<MerkleTreePathEntry[]> {
    return (await this.findAllowPath(account)) ?? UNLISTED_PATH;
  }

  /**
   * {@link defaultAllowPathOf} for the account `secretKey` derives under the
   * deployment's note salt. A zero secret derives no account and gets the
   * all-zero path, so the circuit rejects the secret itself.
   */
  public async defaultCallerAllowPathOf(
    secretKey: Uint8Array,
  ): Promise<MerkleTreePathEntry[]> {
    if (secretKey.every((byte) => byte === 0)) return UNLISTED_PATH;
    const noteSalt = (await this.getPublicState()).Token__noteSalt;
    return this.defaultAllowPathOf(
      pureCircuits.deriveIdentifier(noteSalt, secretKey),
    );
  }

  private async findAllowPath(
    account: Identifier,
  ): Promise<MerkleTreePathEntry[] | undefined> {
    return (await this.getPublicState()).Token__allowed.findPathForLeaf(
      pureCircuits.leafOf(account),
    )?.path;
  }
}
