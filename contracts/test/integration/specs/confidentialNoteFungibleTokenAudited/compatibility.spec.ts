/**
 * Compatibility claims for the core token composed with the Audit extension.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX. Revert, or accept deliberately and
 * regenerate in the same commit; post-release it is a migration.
 *
 * PROVENANCE. Every value below was recorded under compiler 0.36.0 (language
 * 0.28.0, runtime 0.21.0), the CI compiler.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import {
  type CircuitSurface,
  circuitSurface,
  type Exhaustive,
  ledgerSlots,
  type NameOf,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import type {
  Circuits as ComposedCircuits,
  Ledger as ComposedLedger,
  ProvableCircuits as ComposedProvableCircuits,
} from '../../../../artifacts/integration/ConfidentialNoteFungibleTokenAudited/contract/index.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const MAX_U248 = (1n << 248n) - 1n;

const byCodeUnit = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

/**
 * The record type as the compiler reports it. `maxval` arrives as a JSON
 * number, so it is only the nearest double to `2^248 - 1`.
 */
const AUDIT_RECORD_TYPE = {
  'type-name': 'Struct',
  name: 'AuditRecord',
  elements: [
    { name: 'ephemeralPk', type: { 'type-name': 'JubjubPoint' } },
    ...['valueCt', 'nonceCt', 'ownerLoCt', 'ownerHiCt'].map((name) => ({
      name,
      type: { 'type-name': 'Uint', maxval: Number(MAX_U248) },
    })),
  ],
};

/** The module's one slot, at `index`: each key to its own list. */
const auditSlot = (index: number) => ({
  name: '_auditTrails',
  index,
  exported: true,
  storage: 'Map',
  key: { 'type-name': 'JubjubPoint' },
  value: { 'type-name': 'List', type: AUDIT_RECORD_TYPE },
});

// ---------------------------------------------------------------------------
// Published surface: composed with the core
// ---------------------------------------------------------------------------

/**
 * The composition appends one slot after the core's seven. An auditor reads
 * its list by that index, so the core's layout is re-pinned here in full.
 */
describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAudit compatibility: composed surface',
  () => {
    const contractInfo = () =>
      readContractInfo('integration/ConfidentialNoteFungibleTokenAudited');

    it('should keep the pinned ledger layout', () => {
      expect(ledgerSlots(contractInfo())).toStrictEqual([
        {
          name: '_commitments',
          index: 0,
          exported: true,
          storage: 'HistoricMerkleTree',
          depth: 32,
          type: { 'type-name': 'Bytes', length: 32 },
        },
        {
          name: '_nullifiers',
          index: 1,
          exported: true,
          storage: 'Set',
          type: { 'type-name': 'Bytes', length: 32 },
        },
        {
          name: '_issuedNonces',
          index: 2,
          exported: true,
          storage: 'Set',
          type: { 'type-name': 'Bytes', length: 32 },
        },
        {
          name: '_isInitialized',
          index: 3,
          exported: false,
          storage: 'Cell',
          type: { 'type-name': 'Boolean' },
        },
        {
          name: '_name',
          index: 4,
          exported: false,
          storage: 'Cell',
          type: { 'type-name': 'Opaque', tsType: 'string' },
        },
        {
          name: '_symbol',
          index: 5,
          exported: false,
          storage: 'Cell',
          type: { 'type-name': 'Opaque', tsType: 'string' },
        },
        {
          name: '_decimals',
          index: 6,
          exported: false,
          storage: 'Cell',
          type: { 'type-name': 'Uint', maxval: 255 },
        },
        auditSlot(7),
        {
          name: '_noteSalt',
          index: 8,
          exported: false,
          storage: 'Cell',
          type: { 'type-name': 'Bytes', length: 32 },
        },
      ]);
    });

    const SURFACE: Exhaustive<
      NameOf<ComposedCircuits<never>>,
      Pick<CircuitSurface, 'pure' | 'proof'>
    > = {
      _addAuditor: { pure: false, proof: true },
      _removeAuditor: { pure: false, proof: true },
      burn: { pure: false, proof: true },
      commitOf: { pure: true, proof: false },
      deriveIdentifier: { pure: true, proof: false },
      mint: { pure: false, proof: true },
      nullifierOf: { pure: true, proof: false },
      read: { pure: true, proof: false },
      seize: { pure: false, proof: true },
      transfer: { pure: false, proof: true },
    };

    it('should keep the pinned circuit surface', () => {
      const expected = Object.entries(SURFACE)
        .map(([name, flags]) => ({ name, ...flags }))
        .sort((left, right) => byCodeUnit(left.name, right.name));

      expect(circuitSurface(contractInfo())).toStrictEqual(expected);
    });

    it('should agree with the generated circuit types on what is callable', () => {
      const provable = circuitSurface(contractInfo())
        .filter(({ proof }) => proof)
        .map(({ name }) => name);

      const declared: Exhaustive<NameOf<ComposedProvableCircuits<never>>> = {
        _addAuditor: true,
        _removeAuditor: true,
        burn: true,
        mint: true,
        seize: true,
        transfer: true,
      };

      expect(provable).toStrictEqual(Object.keys(declared).sort(byCodeUnit));
    });

    it('should export exactly the slots the generated Ledger type exposes', () => {
      const exported = ledgerSlots(contractInfo())
        .filter(({ exported }) => exported)
        .map(({ name }) =>
          name === '_auditTrails' ? `Audit_${name}` : `Core_${name}`,
        );

      const declared: Exhaustive<NameOf<ComposedLedger>> = {
        Audit__auditTrails: true,
        Core__commitments: true,
        Core__issuedNonces: true,
        Core__nullifiers: true,
      };

      expect(exported.sort()).toStrictEqual(Object.keys(declared).sort());
    });
  },
);
