/**
 * Compatibility claims for the ConfidentialNoteFungibleTokenAudit extension.
 *
 * An auditor depends on four things the other suites compare only against
 * themselves: the `AuditRecord` layout, the four pad tags, the modular pad and
 * the limb order. Move any of them and every record already on chain opens to
 * garbage. This suite pins absolute values and the published surface, as the
 * core's does.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX. Revert, or accept deliberately and
 * regenerate in the same commit; post-release it is a migration.
 *
 * PROVENANCE. Every value below was recorded under compiler 0.36.0 (language
 * 0.28.0, runtime 0.21.0), the CI compiler.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { ecMulGenerator } from '@midnight-ntwrk/compact-runtime';
import { describe, expect, it } from 'vitest';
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
  pureCircuits as audit,
  type Circuits,
  type Ledger,
  type ProvableCircuits,
} from '../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenAudit/contract/index.js';
import {
  type AuditRecord,
  ConfidentialNoteFungibleTokenAuditSimulator,
  ownerOf,
} from './simulators/ConfidentialNoteFungibleTokenAuditSimulator.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Deterministic 32 bytes from a label. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const MAX_U248 = (1n << 248n) - 1n;

/** Stands in for wallet randomness, the only non-deterministic input. */
const FIXED_SEED = bytes32('FIXED-AUDIT-SEED');

const AUDIT_SCALAR = 111222333444555n;
const AUDIT_KEY = ecMulGenerator(AUDIT_SCALAR);
const SLOT = bytes32('CNFT:audit:golden');

/** Owner bytes `0x01..0x20` and the limbs they split into. */
const OWNER = {
  is_left: true,
  left: Uint8Array.from({ length: 32 }, (_, i) => i + 1),
  right: { bytes: new Uint8Array(32) },
};
const OPENING = {
  value: 100n,
  nonce: 7n,
  ownerLo: 0x100f0e0d0c0b0a090807060504030201n,
  ownerHi: 0x201f1e1d1c1b1a191817161514131211n,
};

/** `_record(OWNER, 100, 7, SLOT)` to `AUDIT_KEY` under `FIXED_SEED`. */
const PINNED_RECORD: AuditRecord = {
  ephemeralPk: {
    x: 17530982455774205817789485183882719593217766861558650112259485547548893229129n,
    y: 12379276356768444969190596307054866530165442066178855223649622216440565663647n,
  },
  valueCt:
    2101629644763690268777423281253835096893431695718826418130537618483687494n,
  nonceCt:
    137670811662239812125299707776242627778426093193457662055368802863205126072n,
  ownerLoCt:
    428424580110017804217287451828747078690190910084770249475384436650436906711n,
  ownerHiCt:
    424562263594953764090011528310108503419249326088489658134217151563588324114n,
};

const sourceOf = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8');

/**
 * The distinct `pad(32, "...")` literals in a source's code, either quote, in
 * order of appearance. Comments are skipped: a module header may carry an
 * example tag.
 */
const tagsOf = (source: string): string[] => [
  ...new Set(
    [
      ...codeLines(source)
        .join('\n')
        .matchAll(/pad\(\s*32\s*,\s*(["'])(.+?)\1\s*\)/g),
    ].map(([, , tag]) => tag),
  ),
];

const EXTENSION_SOURCE = sourceOf(
  '../ConfidentialNoteFungibleTokenAudit.compact',
);

const TOKEN_DIR = new URL('../../', import.meta.url);
const INTEGRATION_MOCKS_DIR = new URL(
  '../../../../test/integration/_mocks/',
  import.meta.url,
);

/** Every Compact source under a directory, relative to it. */
const compactFilesIn = (dir: URL): string[] =>
  readdirSync(dir, { encoding: 'utf8', recursive: true }).filter((file) =>
    file.endsWith('.compact'),
  );

/**
 * Every other Compact source under `contracts/src/token`, mocks included, and
 * every integration mock.
 */
const OTHER_SOURCES: readonly string[] = [
  ...compactFilesIn(TOKEN_DIR)
    .filter(
      (file) =>
        file !== 'extensions/ConfidentialNoteFungibleTokenAudit.compact',
    )
    .map((file) => readFileSync(new URL(file, TOKEN_DIR), 'utf8')),
  ...compactFilesIn(INTEGRATION_MOCKS_DIR).map((file) =>
    readFileSync(new URL(file, INTEGRATION_MOCKS_DIR), 'utf8'),
  ),
];

const byCodeUnit = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

// ---------------------------------------------------------------------------
// Wire format
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenAudit compatibility: wire format', () => {
  // Deploys, since the pad runs inside a circuit. On live it proves the
  // deployed bytecode pads as the local artifact does.
  it('should pad a known note to the pinned record', async () => {
    const token = await ConfidentialNoteFungibleTokenAuditSimulator.create();
    await token._addAuditor(AUDIT_KEY);
    await token._record(
      AUDIT_KEY,
      OWNER,
      OPENING.value,
      OPENING.nonce,
      SLOT,
      FIXED_SEED,
    );
    const [record] = await token.trailOf(AUDIT_KEY);

    expect(record).toStrictEqual(PINNED_RECORD);
  });

  // Pure, so it pins the auditor side on its own: the shared point, the four
  // tags, the modular pad and the limb order, without a deployment.
  it('should open the pinned record to the known note and owner limbs', () => {
    const opened = audit.read(PINNED_RECORD, AUDIT_SCALAR);

    expect(opened).toStrictEqual(OPENING);
    expect(ownerOf(opened.ownerLo, opened.ownerHi)).toStrictEqual(OWNER);
  });

  it('should keep the pinned domain tags', () => {
    expect(tagsOf(EXTENSION_SOURCE)).toStrictEqual([
      'CNFT:audit:e',
      'CNFT:audit:value',
      'CNFT:audit:nonce',
      'CNFT:audit:owner:lo',
      'CNFT:audit:owner:hi',
    ]);
  });

  it('should share none of its tags with another source under contracts/src/token', () => {
    const others = new Set(OTHER_SOURCES.flatMap(tagsOf));

    expect(others.size).toBeGreaterThan(0);
    expect(
      tagsOf(EXTENSION_SOURCE).filter((tag) => others.has(tag)),
    ).toStrictEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Published surface: the extension alone
// ---------------------------------------------------------------------------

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

describe('ConfidentialNoteFungibleTokenAudit compatibility: published surface', () => {
  const contractInfo = () =>
    readContractInfo(
      'token/extensions/test/mocks/MockConfidentialNoteFungibleTokenAudit',
    );

  it('should keep the pinned ledger layout', () => {
    expect(ledgerSlots(contractInfo())).toStrictEqual([auditSlot(0)]);
  });

  const SURFACE: Exhaustive<
    NameOf<Circuits<never>>,
    Pick<CircuitSurface, 'pure' | 'proof'>
  > = {
    _addAuditor: { pure: false, proof: true },
    _record: { pure: false, proof: true },
    _removeAuditor: { pure: false, proof: true },
    read: { pure: true, proof: false },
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

    const declared: Exhaustive<NameOf<ProvableCircuits<never>>> = {
      _addAuditor: true,
      _record: true,
      _removeAuditor: true,
    };

    expect(provable).toStrictEqual(Object.keys(declared).sort(byCodeUnit));
  });

  it('should export exactly the slots the generated Ledger type exposes', () => {
    const exported = ledgerSlots(contractInfo())
      .filter(({ exported }) => exported)
      .map(({ name }) => `Audit_${name}`);

    const declared: Exhaustive<NameOf<Ledger>> = {
      Audit__auditTrails: true,
    };

    expect(exported.sort()).toStrictEqual(Object.keys(declared).sort());
  });
});
