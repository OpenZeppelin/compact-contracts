/**
 * Compatibility claims for `AllowlistPrivate`.
 *
 * A client finds its path by recomputing its leaf, so the leaf tag, the
 * preimage layout `(domain, canonical account)` and the tree depth are wire
 * format. Move any of them and every listed account loses its path. This
 * suite pins absolute values and the published surface.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX. Revert, or accept deliberately and
 * regenerate in the same commit; post-release it is a migration.
 *
 * PROVENANCE. Every value below was recorded under compiler 0.36.0 (language
 * 0.28.0, runtime 0.21.0), the CI compiler.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  type CircuitSurface,
  circuitSurface,
  type Exhaustive,
  ledgerSlots,
  type NameOf,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import { codeLines } from '#test-utils/compiler/sourceLines.js';
import {
  pureCircuits as allowlist,
  type Circuits,
  type Ledger,
  type ProvableCircuits,
} from '../../../artifacts/security/test/mocks/MockAllowlistPrivate/contract/index.js';
import {
  AllowlistPrivateSimulator,
  type Identifier,
} from './simulators/AllowlistPrivateSimulator.js';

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

/** `leafOf(KEY_ACCOUNT)`. */
const PINNED_KEY_LEAF =
  '2358b1ccf57da37cf3c6d9b85fb59ae3fb517936c52299cdb4ed8b3d73cf5c87';

/** `leafOf(CONTRACT_ACCOUNT)`. */
const PINNED_CONTRACT_LEAF =
  '278d71f69633e84f12fd92868ad66fd38c24ec9a2e19f11cc5703da6182b0d8c';

const sourceOf = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8');

const MODULE_SOURCE = sourceOf('../AllowlistPrivate.compact');

const SRC_DIR = new URL('../../', import.meta.url);

/** Every other Compact source under `contracts/src`, mocks included. */
const OTHER_SOURCES: readonly string[] = readdirSync(SRC_DIR, {
  encoding: 'utf8',
  recursive: true,
})
  .filter(
    (file) =>
      file.endsWith('.compact') && file !== 'security/AllowlistPrivate.compact',
  )
  .map((file) => readFileSync(new URL(file, SRC_DIR), 'utf8'));

/** The distinct `pad(32, "...")` literals in a source's code, in order of appearance. */
const tagsOf = (source: string): string[] => [
  ...new Set(
    codeLines(source).flatMap((line) =>
      [...line.matchAll(/pad\(32, "([^"]+)"\)/g)].map(([, tag]) => tag),
    ),
  ),
];

// ---------------------------------------------------------------------------
// Wire format
// ---------------------------------------------------------------------------

describe('AllowlistPrivate compatibility: wire format', () => {
  it('should hash a key-arm account to the pinned leaf', () => {
    expect(hex(allowlist.leafOf(KEY_ACCOUNT))).toBe(PINNED_KEY_LEAF);
  });

  it('should hash a contract-arm account to the pinned leaf', () => {
    expect(hex(allowlist.leafOf(CONTRACT_ACCOUNT))).toBe(PINNED_CONTRACT_LEAF);
  });

  it('should keep the pinned domain tag', () => {
    expect(tagsOf(MODULE_SOURCE)).toStrictEqual(['AllowlistPrivate:leaf']);
  });

  it('should share none of its tags with another source under contracts/src', () => {
    const others = new Set(OTHER_SOURCES.flatMap(tagsOf));

    expect(others.size).toBeGreaterThan(0);
    expect(
      tagsOf(MODULE_SOURCE).filter((tag) => others.has(tag)),
    ).toStrictEqual([]);
  });

  describe('deployed', () => {
    let list: AllowlistPrivateSimulator;

    beforeEach(async () => {
      list = await AllowlistPrivateSimulator.create();
    });

    // On live this proves the deployed bytecode writes the leaf a client
    // recomputes from the local artifact.
    it('should insert the pinned leaf into the tree and the member set', async () => {
      await list._allow(KEY_ACCOUNT);
      const state = await list.getPublicState();
      const leaf = Buffer.from(PINNED_KEY_LEAF, 'hex');

      expect(state.AllowlistPrivate__members.member(leaf)).toBe(true);
      expect(
        state.AllowlistPrivate__allowed.findPathForLeaf(leaf),
      ).toBeDefined();
    });
  });
});

// ---------------------------------------------------------------------------
// Published surface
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

describe('AllowlistPrivate compatibility: published surface', () => {
  const contractInfo = () =>
    readContractInfo('security/test/mocks/MockAllowlistPrivate');

  it('should keep the pinned ledger layout', () => {
    expect(ledgerSlots(contractInfo())).toStrictEqual([
      { name: '_allowed', index: 0, exported: true, ...TREE_SLOT },
      { name: '_members', index: 1, exported: true, ...SET_SLOT },
      { name: '_revisions', index: 2, exported: true, ...REVISIONS_SLOT },
    ]);
  });

  const SURFACE: Exhaustive<
    NameOf<Circuits<never>>,
    Pick<CircuitSurface, 'pure' | 'proof'>
  > = {
    _allow: { pure: false, proof: true },
    _disallow: { pure: false, proof: true },
    assertAllowed: { pure: false, proof: true },
    leafOf: { pure: true, proof: false },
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

    const declared: Exhaustive<NameOf<ProvableCircuits<never>>> = {
      _allow: true,
      _disallow: true,
      assertAllowed: true,
    };

    expect(provable).toStrictEqual(Object.keys(declared).sort());
  });

  it('should export exactly the slots the generated Ledger type exposes', () => {
    const exported = ledgerSlots(contractInfo())
      .filter(({ exported }) => exported)
      .map(({ name }) => `AllowlistPrivate_${name}`);

    const declared: Exhaustive<NameOf<Ledger>> = {
      AllowlistPrivate__allowed: true,
      AllowlistPrivate__members: true,
      AllowlistPrivate__revisions: true,
    };

    expect(exported.sort()).toStrictEqual(Object.keys(declared).sort());
  });
});
