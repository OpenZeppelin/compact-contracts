/**
 * Compatibility claims for the CustodialConfidentialNoteFungibleToken preset.
 *
 * Every other suite compares the preset against itself, so all of them stay
 * green when the wire format moves. This suite pins absolute values and the
 * published surface, the things an outside party depends on: a deploy script
 * derives the issuer id off-chain, a holder derives its note key and rebuilds
 * its commitments, and a client reads the ledger by slot and calls circuits by
 * name.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX, in order of likelihood:
 *
 *   1. Revert. Most failures are accidental.
 *   2. Accept deliberately. Pre-release nothing is deployed to break.
 *      Regenerate in the same commit and say so.
 *   3. Post-release, it is a breaking change needing a migration.
 *
 * Never regenerate a value without deciding which of the three it is.
 *
 * PROVENANCE. Every value below was recorded under compiler 0.36.0 (CI,
 * language 0.28.0, runtime 0.21.0). Digests, layout, and circuit surface alike.
 *
 * Recorded, not asserted: a pinned `compiler-version` would fail on a toolchain
 * bump with nothing broken. The enforceable pin is
 * `.github/actions/setup/action.yml`. On a toolchain bump, rebuild under both
 * compilers and diff instead of assuming.
 */

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  CompactTypeBytes,
  CompactTypeVector,
  persistentHash,
} from '@midnight-ntwrk/compact-runtime';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type CircuitInfo,
  type CompactTypeInfo,
  circuitSurface,
  type Exhaustive,
  ledgerSlots,
  type NameOf,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import type {
  Circuits,
  Ledger,
  ProvableCircuits,
  PureCircuits,
} from '../../../../artifacts/token/presets/test/mocks/MockCustodialConfidentialNoteFungibleToken/contract/index.js';
import { pureCircuits as preset } from '../../../../artifacts/token/presets/test/mocks/MockCustodialConfidentialNoteFungibleToken/contract/index.js';
import {
  AUDIT_KEY,
  CustodialConfidentialNoteFungibleTokenSimulator,
  ENC_PK,
  type Identifier,
  type Note,
} from './simulators/CustodialConfidentialNoteFungibleTokenSimulator.js';
import { NOTE_SALT } from './witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Deterministic 32 bytes from a label; also Compact's `pad(32, label)`. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

/** Lowercase `0x…` rendering, so a failed vector prints readably. */
const hex = (bytes: Uint8Array): string =>
  `0x${Buffer.from(bytes).toString('hex')}`;

const TAG = bytes32('AuthPrfPseudonym:identifier');

/** The authenticator and core compatibility specs' inputs, so the pins share them. */
const ALICE_SK = bytes32('ALICE');
const SALT = bytes32('SALT');
const NOTE: Note = { value: 100n, nonce: 7n };

/** `deriveIdentifier(SALT, ALICE_SK).left`, as the AuthPrfPseudonym suite pins it. */
const PINNED_ACCOUNT =
  '0xb0d976468fe705dd047a9a088de6db65ea11414fcdc60681fb8fc66b4ab50cc6';

/** `commitOf(NOTE, deriveIdentifier(SALT, ALICE_SK))`. */
const PINNED_COMMITMENT =
  '0x873deefc1a89b7276ecfe6ba85b9bc692ae7c21a4c9647e17f6d4de71aae3f8e';

/** `nullifierOf(NOTE)`, as the core suite pins it. */
const PINNED_NULLIFIER =
  '0xfb3222fcc782cf98276a6d821788f1b81a78aa14aca248290de1fda823c30f17';

/** `left(persistentHash([tag, salt, sk]))`, the authenticator's account. */
const referenceAccount = (sk: Uint8Array, salt: Uint8Array): Identifier => ({
  is_left: true,
  left: persistentHash(new CompactTypeVector(3, new CompactTypeBytes(32)), [
    TAG,
    salt,
    sk,
  ]),
  right: { bytes: new Uint8Array(32) },
});

const PRESET_SOURCE = readFileSync(
  new URL('../CustodialConfidentialNoteFungibleToken.compact', import.meta.url),
  'utf8',
);

/** Source lines with doc and line comments dropped. */
const codeLines = (source: string): string[] =>
  source
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        !line.startsWith('*') &&
        !line.startsWith('/*') &&
        !line.startsWith('//'),
    );

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

/**
 * The issuer id and every note key are `AuthPrfPseudonym` accounts. A deploy
 * script installs an issuer id it derived off-chain, and a holder hands out
 * its note key, so the derivation is wire format.
 */
describe('CustodialConfidentialNoteFungibleToken compatibility: accounts', () => {
  // Pure circuits: no deployment, so these run on either backend.

  it('should derive the pinned account for a known secret and salt', () => {
    expect(hex(preset.deriveIdentifier(SALT, ALICE_SK).left)).toBe(
      PINNED_ACCOUNT,
    );
  });

  it('should match a persistentHash over the tag, salt and secret key', () => {
    expect(preset.deriveIdentifier(SALT, ALICE_SK)).toStrictEqual(
      referenceAccount(ALICE_SK, SALT),
    );
  });

  // Deploys, since the gate derives the id inside a circuit. On live it proves
  // the deployed bytecode derives what the pure circuit does.
  it('should install the pinned issuer and pass the gate for its secret', async () => {
    const token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
      secretKey: ALICE_SK,
      issuerSalt: SALT,
    });

    expect(hex((await token.owner()).left)).toBe(PINNED_ACCOUNT);
    expect(hex((await token.getPublicState()).Token__owner.left)).toBe(
      PINNED_ACCOUNT,
    );
    const recipient = preset.deriveIdentifier(NOTE_SALT, ALICE_SK);
    await token.allow(recipient, ALICE_SK);
    await token.addAuditor(AUDIT_KEY, ALICE_SK);
    await expect(
      token.mint(
        recipient,
        ENC_PK,
        1n,
        await token.allowPathOf(recipient),
        AUDIT_KEY,
        ALICE_SK,
        new Uint8Array(randomBytes(32)),
      ),
    ).resolves.toMatchObject({ value: 1n });
  });
});

// ---------------------------------------------------------------------------
// Note digests
// ---------------------------------------------------------------------------

/**
 * The core instantiated with `Either<Bytes<32>, ContractAddress>` keys. The
 * key type is part of the commitment preimage, so this vector is the preset's
 * own. The nullifier takes no key and equals the core's.
 */
describe('CustodialConfidentialNoteFungibleToken compatibility: note digests', () => {
  it('should commit a known note to the pinned digest', () => {
    expect(
      hex(preset.commitOf(NOTE, preset.deriveIdentifier(SALT, ALICE_SK))),
    ).toBe(PINNED_COMMITMENT);
  });

  it('should nullify a known note to the pinned digest', () => {
    expect(hex(preset.nullifierOf(NOTE))).toBe(PINNED_NULLIFIER);
  });
});

// ---------------------------------------------------------------------------
// Published surface
// ---------------------------------------------------------------------------

const MOCK =
  'token/presets/test/mocks/MockCustodialConfidentialNoteFungibleToken';
const EXAMPLE = 'token/examples/CustodialConfidentialNoteFungibleTokenExample';

const BYTES_32: CompactTypeInfo = { 'type-name': 'Bytes', length: 32 };
const BOOLEAN: CompactTypeInfo = { 'type-name': 'Boolean' };
const FIELD: CompactTypeInfo = { 'type-name': 'Field' };
const UNIT: CompactTypeInfo = { 'type-name': 'Tuple', types: [] };
const STRING: CompactTypeInfo = { 'type-name': 'Opaque', tsType: 'string' };
const UINT_8: CompactTypeInfo = { 'type-name': 'Uint', maxval: 255 };
// JSON numbers, so `2^n - 1` reads back rounded to `2^n`.
const UINT_128: CompactTypeInfo = {
  'type-name': 'Uint',
  maxval: Number((1n << 128n) - 1n),
};
const UINT_64: CompactTypeInfo = {
  'type-name': 'Uint',
  maxval: Number((1n << 64n) - 1n),
};
const ACCOUNT: CompactTypeInfo = {
  'type-name': 'Struct',
  name: 'Either',
  elements: [
    { name: 'is_left', type: BOOLEAN },
    { name: 'left', type: BYTES_32 },
    {
      name: 'right',
      type: {
        'type-name': 'Struct',
        name: 'ContractAddress',
        elements: [{ name: 'bytes', type: BYTES_32 }],
      },
    },
  ],
};
const NOTE_TYPE: CompactTypeInfo = {
  'type-name': 'Struct',
  name: 'Note',
  elements: [
    { name: 'value', type: UINT_128 },
    { name: 'nonce', type: FIELD },
  ],
};
const JUBJUB_POINT: CompactTypeInfo = { 'type-name': 'JubjubPoint' };
// JSON numbers, so `2^248 - 1` reads back rounded to `2^248`.
const UINT_248: CompactTypeInfo = {
  'type-name': 'Uint',
  maxval: Number((1n << 248n) - 1n),
};
const AUDIT_RECORD: CompactTypeInfo = {
  'type-name': 'Struct',
  name: 'AuditRecord',
  elements: [
    { name: 'ephemeralPk', type: JUBJUB_POINT },
    ...['valueCt', 'nonceCt', 'ownerLoCt', 'ownerHiCt'].map((name) => ({
      name,
      type: UINT_248,
    })),
  ],
};
const RECOVERED_RECORD: CompactTypeInfo = {
  'type-name': 'Struct',
  name: 'RecoveredRecord',
  elements: ['value', 'nonce', 'ownerLo', 'ownerHi'].map((name) => ({
    name,
    type: UINT_248,
  })),
};
const DELIVERY: CompactTypeInfo = {
  'type-name': 'Struct',
  name: 'Delivery',
  elements: [
    { name: 'ephemeralPk', type: JUBJUB_POINT },
    { name: 'valueCt', type: UINT_248 },
    { name: 'nonceCt', type: UINT_248 },
  ],
};
const RECOVERED_NOTE: CompactTypeInfo = {
  'type-name': 'Struct',
  name: 'RecoveredNote',
  elements: ['value', 'nonce'].map((name) => ({ name, type: UINT_248 })),
};
const PATH: CompactTypeInfo = {
  'type-name': 'Vector',
  length: 32,
  type: {
    'type-name': 'Struct',
    name: 'MerkleTreePathEntry',
    elements: [
      {
        name: 'sibling',
        type: {
          'type-name': 'Struct',
          name: 'MerkleTreeDigest',
          elements: [{ name: 'field', type: FIELD }],
        },
      },
      { name: 'goes_left', type: BOOLEAN },
    ],
  },
};

const byName = <T extends { name: string }>(left: T, right: T): number =>
  left.name.localeCompare(right.name);

describe('CustodialConfidentialNoteFungibleToken compatibility: published surface', () => {
  let mock: ReturnType<typeof readContractInfo>;

  beforeAll(() => {
    mock = readContractInfo(MOCK);
  });

  /**
   * `index` is the slot a client reads and `exported` whether it can. Asserted
   * whole, so an added or removed slot fails too. The preset's salts and
   * revisions come first, then the core's seven slots, `Ownable`'s two,
   * `AllowlistPrivate`'s two, `Blocklist`'s one, the audit module's one and the
   * delivery module's one. Nineteen slots nest: the first four in group 0, the
   * rest in group 1.
   */
  it('should keep the pinned ledger layout', () => {
    expect(ledgerSlots(mock)).toStrictEqual([
      {
        name: '_issuerSalt',
        index: [0, 0],
        exported: true,
        storage: 'Cell',
        type: BYTES_32,
      },
      {
        name: '_noteSalt',
        index: [0, 1],
        exported: true,
        storage: 'Cell',
        type: BYTES_32,
      },
      {
        name: '_blockRevisions',
        index: [0, 2],
        exported: true,
        storage: 'Map',
        key: BYTES_32,
        value: UINT_64,
      },
      {
        name: '_auditorRevision',
        index: [0, 3],
        exported: true,
        storage: 'Cell',
        type: UINT_64,
      },
      {
        name: '_ownerRevision',
        index: [1, 0],
        exported: true,
        storage: 'Cell',
        type: UINT_64,
      },
      {
        name: '_commitments',
        index: [1, 1],
        exported: true,
        storage: 'HistoricMerkleTree',
        depth: 32,
        type: BYTES_32,
      },
      {
        name: '_nullifiers',
        index: [1, 2],
        exported: true,
        storage: 'Set',
        type: BYTES_32,
      },
      {
        name: '_issuedNonces',
        index: [1, 3],
        exported: true,
        storage: 'Set',
        type: BYTES_32,
      },
      {
        name: '_isInitialized',
        index: [1, 4],
        exported: false,
        storage: 'Cell',
        type: BOOLEAN,
      },
      {
        name: '_name',
        index: [1, 5],
        exported: true,
        storage: 'Cell',
        type: STRING,
      },
      {
        name: '_symbol',
        index: [1, 6],
        exported: true,
        storage: 'Cell',
        type: STRING,
      },
      {
        name: '_decimals',
        index: [1, 7],
        exported: true,
        storage: 'Cell',
        type: UINT_8,
      },
      {
        name: '_isInitialized',
        index: [1, 8],
        exported: true,
        storage: 'Cell',
        type: BOOLEAN,
      },
      {
        name: '_owner',
        index: [1, 9],
        exported: true,
        storage: 'Cell',
        type: ACCOUNT,
      },
      {
        name: '_allowed',
        index: [1, 10],
        exported: true,
        storage: 'HistoricMerkleTree',
        depth: 32,
        type: BYTES_32,
      },
      {
        name: '_members',
        index: [1, 11],
        exported: true,
        storage: 'Set',
        type: BYTES_32,
      },
      {
        name: '_blocked',
        index: [1, 12],
        exported: true,
        storage: 'Set',
        type: ACCOUNT,
      },
      {
        name: '_auditTrails',
        index: [1, 13],
        exported: true,
        storage: 'Map',
        key: JUBJUB_POINT,
        value: { 'type-name': 'List', type: AUDIT_RECORD },
      },
      {
        name: '_deliveries',
        index: [1, 14],
        exported: true,
        storage: 'List',
        type: DELIVERY,
      },
    ]);
  });

  // `contract-info.json` carries no `sealed` flag, so the source pins it. A
  // sealed field is writable only during construction.
  it('should keep both salts sealed and the revisions writable', () => {
    const fields = codeLines(PRESET_SOURCE).filter((line) =>
      /^export (sealed )?ledger /.test(line),
    );

    expect(fields).toStrictEqual([
      'export sealed ledger _issuerSalt: Bytes<32>;',
      'export sealed ledger _noteSalt: Bytes<32>;',
      'export ledger _blockRevisions: Map<Bytes<32>, Uint<64>>;',
      'export ledger _auditorRevision: Uint<64>;',
      'export ledger _ownerRevision: Uint<64>;',
    ]);
  });

  /**
   * Keyed on `Circuits`, the generated type, so a circuit added, removed or
   * renamed fails to compile. Argument order and result type are the circuit
   * signature.
   */
  const SURFACE: Exhaustive<
    NameOf<Circuits<never>>,
    Omit<CircuitInfo, 'name'>
  > = {
    addAuditor: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'auditKey', type: JUBJUB_POINT },
        { name: 'secretKey', type: BYTES_32 },
      ],
      'result-type': UNIT,
    },
    allow: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'account', type: ACCOUNT },
        { name: 'secretKey', type: BYTES_32 },
      ],
      'result-type': UNIT,
    },
    burn: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'value', type: UINT_128 },
        { name: 'note', type: NOTE_TYPE },
        { name: 'path', type: PATH },
        { name: 'callerAllowPath', type: PATH },
        { name: 'callerEncPk', type: JUBJUB_POINT },
        { name: 'auditKey', type: JUBJUB_POINT },
        { name: 'secretKey', type: BYTES_32 },
        { name: 'secretSeed', type: BYTES_32 },
      ],
      'result-type': NOTE_TYPE,
    },
    commitOf: {
      pure: true,
      proof: false,
      arguments: [
        { name: 'note', type: NOTE_TYPE },
        { name: 'pk', type: ACCOUNT },
      ],
      'result-type': BYTES_32,
    },
    deriveIdentifier: {
      pure: true,
      proof: false,
      arguments: [
        { name: 'salt', type: BYTES_32 },
        { name: 'secretKey', type: BYTES_32 },
      ],
      'result-type': ACCOUNT,
    },
    disallow: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'account', type: ACCOUNT },
        { name: 'path', type: PATH },
        { name: 'secretKey', type: BYTES_32 },
      ],
      'result-type': UNIT,
    },
    block: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'nullifier', type: BYTES_32 },
        { name: 'secretKey', type: BYTES_32 },
      ],
      'result-type': UNIT,
    },
    isBlocked: {
      pure: false,
      proof: true,
      arguments: [{ name: 'nullifier', type: BYTES_32 }],
      'result-type': BOOLEAN,
    },
    leafOf: {
      pure: true,
      proof: false,
      arguments: [{ name: 'account', type: ACCOUNT }],
      'result-type': BYTES_32,
    },
    mint: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'recipientPk', type: ACCOUNT },
        { name: 'recipientEncPk', type: JUBJUB_POINT },
        { name: 'value', type: UINT_128 },
        { name: 'recipientAllowPath', type: PATH },
        { name: 'auditKey', type: JUBJUB_POINT },
        { name: 'secretKey', type: BYTES_32 },
        { name: 'secretSeed', type: BYTES_32 },
      ],
      'result-type': NOTE_TYPE,
    },
    nullifierOf: {
      pure: true,
      proof: false,
      arguments: [{ name: 'note', type: NOTE_TYPE }],
      'result-type': BYTES_32,
    },
    owner: { pure: false, proof: true, arguments: [], 'result-type': ACCOUNT },
    readAuditRecord: {
      pure: true,
      proof: false,
      arguments: [
        { name: 'record', type: AUDIT_RECORD },
        { name: 'auditScalar', type: { 'type-name': 'JubjubScalar' } },
      ],
      'result-type': RECOVERED_RECORD,
    },
    readDelivery: {
      pure: true,
      proof: false,
      arguments: [
        { name: 'delivery', type: DELIVERY },
        { name: 'ekScalar', type: { 'type-name': 'JubjubScalar' } },
      ],
      'result-type': RECOVERED_NOTE,
    },
    removeAuditor: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'auditKey', type: JUBJUB_POINT },
        { name: 'secretKey', type: BYTES_32 },
      ],
      'result-type': UNIT,
    },
    seize: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'targetPk', type: ACCOUNT },
        { name: 'recoveryPk', type: ACCOUNT },
        { name: 'recoveryEncPk', type: JUBJUB_POINT },
        { name: 'note', type: NOTE_TYPE },
        { name: 'path', type: PATH },
        { name: 'recoveryAllowPath', type: PATH },
        { name: 'auditKey', type: JUBJUB_POINT },
        { name: 'secretKey', type: BYTES_32 },
        { name: 'secretSeed', type: BYTES_32 },
      ],
      'result-type': NOTE_TYPE,
    },
    transfer: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'recipientPk', type: ACCOUNT },
        { name: 'recipientEncPk', type: JUBJUB_POINT },
        { name: 'callerEncPk', type: JUBJUB_POINT },
        { name: 'value', type: UINT_128 },
        { name: 'note', type: NOTE_TYPE },
        { name: 'path', type: PATH },
        { name: 'recipientAllowPath', type: PATH },
        { name: 'callerAllowPath', type: PATH },
        { name: 'auditKey', type: JUBJUB_POINT },
        { name: 'secretKey', type: BYTES_32 },
        { name: 'secretSeed', type: BYTES_32 },
      ],
      'result-type': { 'type-name': 'Tuple', types: [NOTE_TYPE, NOTE_TYPE] },
    },
    transferOwnership: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'newOwner', type: ACCOUNT },
        { name: 'secretKey', type: BYTES_32 },
      ],
      'result-type': UNIT,
    },
    unblock: {
      pure: false,
      proof: true,
      arguments: [
        { name: 'nullifier', type: BYTES_32 },
        { name: 'secretKey', type: BYTES_32 },
      ],
      'result-type': UNIT,
    },
  };

  it('should keep the pinned circuit surface', () => {
    const expected = Object.entries(SURFACE)
      .map(([name, info]) => ({ name, ...info }))
      .sort(byName);

    expect([...mock.circuits].sort(byName)).toStrictEqual(expected);
  });

  // The mock takes every secret as a circuit argument.
  it('should declare no witnesses', () => {
    expect(mock.witnesses).toStrictEqual([]);
  });

  /**
   * The JSON and the generated `.d.ts` describe the same contract independently,
   * so they have to agree on what a deployed instance accepts and what runs
   * off-chain for free.
   */
  it('should agree with the generated circuit types on what is callable', () => {
    const surface = circuitSurface(mock);

    const provable: Exhaustive<NameOf<ProvableCircuits<never>>> = {
      addAuditor: true,
      allow: true,
      burn: true,
      disallow: true,
      block: true,
      isBlocked: true,
      mint: true,
      owner: true,
      removeAuditor: true,
      seize: true,
      transfer: true,
      transferOwnership: true,
      unblock: true,
    };
    const pure: Exhaustive<NameOf<PureCircuits>> = {
      commitOf: true,
      deriveIdentifier: true,
      leafOf: true,
      nullifierOf: true,
      readAuditRecord: true,
      readDelivery: true,
    };

    expect(
      surface.filter(({ proof }) => proof).map(({ name }) => name),
    ).toStrictEqual(Object.keys(provable).sort());
    expect(
      surface.filter(({ pure }) => pure).map(({ name }) => name),
    ).toStrictEqual(Object.keys(pure).sort());
    // Every impure circuit here touches the ledger, so all of them are provable.
    expect(surface.filter(({ pure, proof }) => !pure && !proof)).toStrictEqual(
      [],
    );
  });

  /**
   * `Ledger` is the generated reader and holds only exported slots. The keys
   * carry the `Token_` prefix the mock imports the preset under.
   */
  it('should export exactly the slots the generated Ledger type exposes', () => {
    const exported = ledgerSlots(mock)
      .filter(({ exported }) => exported)
      .map(({ name }) => `Token_${name}`);

    const declared: Exhaustive<NameOf<Ledger>> = {
      Token__allowed: true,
      Token__auditorRevision: true,
      Token__auditTrails: true,
      Token__commitments: true,
      Token__decimals: true,
      Token__deliveries: true,
      Token__blocked: true,
      Token__blockRevisions: true,
      Token__isInitialized: true,
      Token__issuedNonces: true,
      Token__issuerSalt: true,
      Token__members: true,
      Token__name: true,
      Token__noteSalt: true,
      Token__nullifiers: true,
      Token__owner: true,
      Token__ownerRevision: true,
      Token__symbol: true,
    };

    expect(exported.sort()).toStrictEqual(Object.keys(declared).sort());
  });

  /**
   * The example re-exports every preset circuit and reads both secrets from
   * witnesses, so its impure circuits are the mock's less the secret
   * arguments. The mock's extra `inits` constructor argument is not in
   * `contract-info.json`.
   */
  it('should give the example the mock surface less the secret arguments, the secret-key and seed witnesses, and the mock ledger', () => {
    const example = readContractInfo(EXAMPLE);
    const withoutSecrets = mock.circuits.map((circuit) =>
      circuit.pure
        ? circuit
        : {
            ...circuit,
            arguments: circuit.arguments.filter(
              ({ name }) => name !== 'secretKey' && name !== 'secretSeed',
            ),
          },
    );

    expect([...example.circuits].sort(byName)).toStrictEqual(
      withoutSecrets.sort(byName),
    );
    expect(example.witnesses).toStrictEqual([
      { name: 'wit_SecretKey', arguments: [], 'result type': BYTES_32 },
      { name: 'wit_Seed', arguments: [], 'result type': BYTES_32 },
    ]);
    expect(ledgerSlots(example)).toStrictEqual(ledgerSlots(mock));
  });
});
