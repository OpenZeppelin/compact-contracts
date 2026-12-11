/**
 * Compatibility claims for the core token composed with `AllowlistPrivate`.
 *
 * A client finds its path by recomputing its leaf and reads the list by its
 * ledger indices, so the composed leaves and the composed layout are wire
 * format. This suite pins them as absolute values.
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
import {
  type Circuits as ComposedCircuits,
  type Ledger as ComposedLedger,
  type ProvableCircuits as ComposedProvableCircuits,
  pureCircuits as composed,
} from '../../../../artifacts/integration/ConfidentialNoteFungibleTokenAllowlisted/contract/index.js';
import type { Identifier } from '../../fixtures/confidentialNoteFungibleTokenAllowlisted.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

const ZERO = new Uint8Array(32);
const GOLDEN = bytes32('AllowlistPrivate:golden');

const KEY_ACCOUNT: Identifier = {
  is_left: true,
  left: GOLDEN,
  right: { bytes: ZERO },
};

const CONTRACT_ACCOUNT: Identifier = {
  is_left: false,
  left: ZERO,
  right: { bytes: GOLDEN },
};

/** `leafOf(KEY_ACCOUNT)`, as `AllowlistPrivate` pins it. */
const PINNED_KEY_LEAF =
  '2358b1ccf57da37cf3c6d9b85fb59ae3fb517936c52299cdb4ed8b3d73cf5c87';

/** `leafOf(CONTRACT_ACCOUNT)`, as `AllowlistPrivate` pins it. */
const PINNED_CONTRACT_LEAF =
  '278d71f69633e84f12fd92868ad66fd38c24ec9a2e19f11cc5703da6182b0d8c';

// ---------------------------------------------------------------------------
// Wire format
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAllowlisted compatibility: wire format',
  () => {
    it('should hash to the same leaves in the composed mock', () => {
      expect(hex(composed.leafOf(KEY_ACCOUNT))).toBe(PINNED_KEY_LEAF);
      expect(hex(composed.leafOf(CONTRACT_ACCOUNT))).toBe(PINNED_CONTRACT_LEAF);
    });
  },
);

// ---------------------------------------------------------------------------
// Published surface: composed with the core
// ---------------------------------------------------------------------------

const TREE_SLOT = {
  storage: 'HistoricMerkleTree',
  depth: 32,
  type: { 'type-name': 'Bytes', length: 32 },
};

const SET_SLOT = {
  storage: 'Set',
  type: { 'type-name': 'Bytes', length: 32 },
};

// JSON numbers, so `2^64 - 1` reads back rounded to `2^64`.
const REVISIONS_SLOT = {
  storage: 'Map',
  key: { 'type-name': 'Bytes', length: 32 },
  value: { 'type-name': 'Uint', maxval: Number((1n << 64n) - 1n) },
};

/**
 * The composition appends the allowlist's slots after the core's. A client
 * reads the list by those indices, so the core's layout is re-pinned here in
 * full.
 */
describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAllowlisted compatibility: composed surface',
  () => {
    const contractInfo = () =>
      readContractInfo('integration/ConfidentialNoteFungibleTokenAllowlisted');

    it('should keep the pinned ledger layout', () => {
      expect(ledgerSlots(contractInfo())).toStrictEqual([
        { name: '_commitments', index: 0, exported: true, ...TREE_SLOT },
        { name: '_nullifiers', index: 1, exported: true, ...SET_SLOT },
        { name: '_issuedNonces', index: 2, exported: true, ...SET_SLOT },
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
        { name: '_allowed', index: 7, exported: true, ...TREE_SLOT },
        { name: '_members', index: 8, exported: true, ...SET_SLOT },
        { name: '_revisions', index: 9, exported: true, ...REVISIONS_SLOT },
        {
          name: '_noteSalt',
          index: 10,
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
      _allow: { pure: false, proof: true },
      _disallow: { pure: false, proof: true },
      burn: { pure: false, proof: true },
      commitOf: { pure: true, proof: false },
      deriveIdentifier: { pure: true, proof: false },
      leafOf: { pure: true, proof: false },
      mint: { pure: false, proof: true },
      nullifierOf: { pure: true, proof: false },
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
        _allow: true,
        _disallow: true,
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
          ['_allowed', '_members', '_revisions'].includes(name)
            ? `AllowlistPrivate_${name}`
            : `Core_${name}`,
        );

      const declared: Exhaustive<NameOf<ComposedLedger>> = {
        AllowlistPrivate__allowed: true,
        AllowlistPrivate__members: true,
        AllowlistPrivate__revisions: true,
        Core__commitments: true,
        Core__issuedNonces: true,
        Core__nullifiers: true,
      };

      expect(exported.sort()).toStrictEqual(Object.keys(declared).sort());
    });
  },
);
