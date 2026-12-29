import type { JubjubPoint } from '@midnightntwrk/compact-runtime-v1';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type Audit_AuditRecord as AuditRecord,
  type ContractAddress,
  type Either,
  ledger,
  Contract as MockAudit,
  type Audit_RecoveredRecord as RecoveredRecord,
} from '../../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenAudit/contract/index.js';

export type { AuditRecord, RecoveredRecord };

/** `Identifier`: a `left` public key or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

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

const ConfidentialNoteFungibleTokenAuditSimulatorBase = createSimulator<
  PrivateState,
  Ledger,
  ReturnType<typeof Witnesses>,
  MockAudit<PrivateState>,
  readonly []
>({
  contractFactory: (witnesses) => new MockAudit<PrivateState>(witnesses),
  defaultPrivateState: () => PrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Witnesses(),
  artifactName: 'MockConfidentialNoteFungibleTokenAudit',
});

/**
 * ConfidentialNoteFungibleTokenAudit (standalone) simulator.
 *
 * Drives the extension with nothing committed. Each method is a thin
 * pass-through to the mock's matching circuit. `read` is pure: call it
 * through the artifact's `pureCircuits`.
 */
export class ConfidentialNoteFungibleTokenAuditSimulator extends ConfidentialNoteFungibleTokenAuditSimulatorBase {
  static async create(
    options: Options = {},
  ): Promise<ConfidentialNoteFungibleTokenAuditSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    return super.create(
      [],
      options,
    ) as Promise<ConfidentialNoteFungibleTokenAuditSimulator>;
  }

  /** Registers `auditKey` with an empty list. Ungated. */
  public _addAuditor(auditKey: JubjubPoint): Promise<[]> {
    return this.circuits.impure._addAuditor(auditKey);
  }

  /** Drops `auditKey` and its list. Ungated. */
  public _removeAuditor(auditKey: JubjubPoint): Promise<[]> {
    return this.circuits.impure._removeAuditor(auditKey);
  }

  /** Publishes `(owner, value, nonce)` encrypted to `auditKey`. Ungated. */
  public _record(
    auditKey: JubjubPoint,
    owner: Identifier,
    value: bigint,
    nonce: bigint,
    slot: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure._record(
      auditKey,
      owner,
      value,
      nonce,
      slot,
      secretSeed,
    );
  }

  /** The records written to `auditKey`, newest first. Empty for an unregistered key. */
  public async trailOf(auditKey: JubjubPoint): Promise<AuditRecord[]> {
    const trails = (await this.getPublicState()).Audit__auditTrails;
    return trails.member(auditKey) ? [...trails.lookup(auditKey)] : [];
  }
}
