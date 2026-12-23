import type {
  JubjubPoint,
  MerkleTreePathEntry,
} from '@midnightntwrk/compact-runtime-v1';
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
} from '../../../artifacts/integration/ConfidentialNoteFungibleTokenAudited/contract/index.js';
import { NOTE_SALT } from '../../../src/token/presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

export type { AuditRecord, RecoveredRecord };

/** `Identifier`: a `left` public key or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

export type Note = Core_Note;

/** The key-arm owner with bytes 0 to 15 from `ownerLo` and 16 to 31 from `ownerHi`, little-endian. */
export const ownerOf = (ownerLo: bigint, ownerHi: bigint): Identifier => {
  const left = new Uint8Array(32);
  for (let i = 0; i < 16; i++) {
    left[i] = Number((ownerLo >> BigInt(8 * i)) & 0xffn);
    left[16 + i] = Number((ownerHi >> BigInt(8 * i)) & 0xffn);
  }
  return { is_left: true, left, right: { bytes: new Uint8Array(32) } };
};

// The mock declares no witnesses, so the private state and witness set are
// both empty.
type PrivateState = Record<string, never>;
const PrivateState: PrivateState = {};
const Witnesses = () => ({});

type Ledger = ReturnType<typeof ledger>;
type Options = SimulatorOptions<PrivateState, ReturnType<typeof Witnesses>>;

type AuditedArgs = readonly [noteSalt: Uint8Array, auditKey: JubjubPoint];

const ConfidentialNoteFungibleTokenAuditedSimulatorBase = createSimulator<
  PrivateState,
  Ledger,
  ReturnType<typeof Witnesses>,
  MockAudited<PrivateState>,
  AuditedArgs
>({
  contractFactory: (witnesses) => new MockAudited<PrivateState>(witnesses),
  defaultPrivateState: () => PrivateState,
  contractArgs: (noteSalt, auditKey) => [noteSalt, auditKey],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Witnesses(),
  artifactName: 'ConfidentialNoteFungibleTokenAudited',
});

/**
 * Integration fixture for
 * `test/integration/_mocks/ConfidentialNoteFungibleTokenAudited`: the core +
 * audit composition.
 *
 * Each method is a thin pass-through to the mock's matching circuit. The
 * caller's secret and every seed are arguments. A spend takes the note and its
 * path entries, see {@link pathOf}. Every created note gets one record in the
 * list of the `auditKey` the call names.
 */
export class ConfidentialNoteFungibleTokenAuditedSimulator extends ConfidentialNoteFungibleTokenAuditedSimulatorBase {
  /**
   * @param options Standard simulator options, plus the `auditKey` and the
   * `noteSalt` (default {@link NOTE_SALT}).
   */
  static async create(
    options: Options & {
      auditKey: JubjubPoint;
      noteSalt?: Uint8Array;
    },
  ): Promise<ConfidentialNoteFungibleTokenAuditedSimulator> {
    const { auditKey, noteSalt, ...rest } = options;
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    return (await super.create(
      [noteSalt ?? NOTE_SALT, auditKey],
      rest,
    )) as ConfidentialNoteFungibleTokenAuditedSimulator;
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
    secretSeed: Uint8Array,
    auditSecretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.mint(
      recipientPk,
      value,
      auditKey,
      secretSeed,
      auditSecretSeed,
    );
  }

  /** Spends the caller's `note` into a recipient note plus change, both audited. */
  public transfer(
    recipientPk: Identifier,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    auditKey: JubjubPoint,
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
    recipientAuditSecretSeed: Uint8Array,
    changeAuditSecretSeed: Uint8Array,
  ): Promise<[Note, Note]> {
    return this.circuits.impure.transfer(
      recipientPk,
      value,
      note,
      path,
      auditKey,
      secretKey,
      secretSeed,
      recipientAuditSecretSeed,
      changeAuditSecretSeed,
    );
  }

  /** Burns `value` from the caller's `note` and audits the change. */
  public burn(
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    auditKey: JubjubPoint,
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
    changeAuditSecretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.burn(
      value,
      note,
      path,
      auditKey,
      secretKey,
      secretSeed,
      changeAuditSecretSeed,
    );
  }

  /** Consumes `targetPk`'s `note` and re-mints its value to `recoveryPk`, audited. Ungated. */
  public seize(
    targetPk: Identifier,
    recoveryPk: Identifier,
    note: Note,
    path: MerkleTreePathEntry[],
    auditKey: JubjubPoint,
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.seize(
      targetPk,
      recoveryPk,
      note,
      path,
      auditKey,
      secretSeed,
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
