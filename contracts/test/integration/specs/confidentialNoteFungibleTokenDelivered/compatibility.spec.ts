/**
 * Compatibility claims for the core token composed with the Delivery extension.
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
} from '../../../../artifacts/integration/ConfidentialNoteFungibleTokenDelivered/contract/index.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const MAX_U248 = (1n << 248n) - 1n;

/**
 * The slot type as the compiler reports it. `maxval` arrives as a JSON number,
 * so it is only the nearest double to `2^248 - 1`.
 */
const DELIVERY_SLOT_TYPE = {
  'type-name': 'Struct',
  name: 'Delivery',
  elements: [
    { name: 'ephemeralPk', type: { 'type-name': 'JubjubPoint' } },
    {
      name: 'valueCt',
      type: { 'type-name': 'Uint', maxval: Number(MAX_U248) },
    },
    {
      name: 'nonceCt',
      type: { 'type-name': 'Uint', maxval: Number(MAX_U248) },
    },
  ],
};

// ---------------------------------------------------------------------------
// Published surface: composed with the core
// ---------------------------------------------------------------------------

/**
 * The composition appends one slot after the core's seven. A wallet reads the
 * feed by that index, so the core's layout is re-pinned here in full.
 */
describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenDelivery compatibility: composed surface',
  () => {
    const contractInfo = () =>
      readContractInfo('integration/ConfidentialNoteFungibleTokenDelivered');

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
        {
          name: '_deliveries',
          index: 7,
          exported: true,
          storage: 'List',
          type: DELIVERY_SLOT_TYPE,
        },
        {
          name: '_instanceSalt',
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
      burn: { pure: false, proof: true },
      commitOf: { pure: true, proof: false },
      derivePk: { pure: true, proof: false },
      mint: { pure: false, proof: true },
      nullifierOf: { pure: true, proof: false },
      read: { pure: true, proof: false },
      transfer: { pure: false, proof: true },
    };

    it('should keep the pinned circuit surface', () => {
      const expected = Object.entries(SURFACE)
        .map(([name, flags]) => ({ name, ...flags }))
        .sort((left, right) => left.name.localeCompare(right.name));

      expect(circuitSurface(contractInfo())).toStrictEqual(expected);
    });

    it('should agree with the generated circuit types on what is callable', () => {
      const provable = circuitSurface(contractInfo())
        .filter(({ proof }) => proof)
        .map(({ name }) => name);

      const declared: Exhaustive<NameOf<ComposedProvableCircuits<never>>> = {
        burn: true,
        mint: true,
        transfer: true,
      };

      expect(provable).toStrictEqual(Object.keys(declared).sort());
    });

    it('should export exactly the slots the generated Ledger type exposes', () => {
      const exported = ledgerSlots(contractInfo())
        .filter(({ exported }) => exported)
        .map(({ name }) =>
          name === '_deliveries' ? `Delivery_${name}` : `Core_${name}`,
        );

      const declared: Exhaustive<NameOf<ComposedLedger>> = {
        Core__commitments: true,
        Core__issuedNonces: true,
        Core__nullifiers: true,
        Delivery__deliveries: true,
      };

      expect(exported.sort()).toStrictEqual(Object.keys(declared).sort());
    });
  },
);
