/**
 * Compatibility claims for the ConfidentialNoteFungibleTokenDelivery extension.
 *
 * A wallet depends on three things the other suites compare only against
 * themselves: the `Delivery` layout, the two pad tags, and the modular pad.
 * Move any of them and every entry already on chain opens to garbage. This
 * suite pins absolute values and the published surface, as the core's does.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX. Revert, or accept deliberately and
 * regenerate in the same commit; post-release it is a migration.
 *
 * PROVENANCE. Every value below was recorded under compiler 0.36.0 (language
 * 0.28.0, runtime 0.21.0), the CI compiler.
 */

import { readFileSync } from 'node:fs';
import { ecMulGenerator } from '@midnight-ntwrk/compact-runtime';
import { beforeEach, describe, expect, it } from 'vitest';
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
} from '../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenDelivered/contract/index.js';
import {
  type Circuits,
  pureCircuits as delivery,
  type Ledger,
  type ProvableCircuits,
} from '../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenDelivery/contract/index.js';
import {
  ConfidentialNoteFungibleTokenDeliverySimulator,
  type Delivery,
} from './simulators/ConfidentialNoteFungibleTokenDeliverySimulator.js';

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
const FIXED_SEED = bytes32('FIXED-DELIVERY-SEED');

const EK = 111222333444555n;
const ENC_PK = ecMulGenerator(EK);
const SLOT = bytes32('CNFT:delivery:golden');
const NOTE = { value: 100n, nonce: 7n };

/** `_deliver(ENC_PK, 100, 7, SLOT)` under `FIXED_SEED`. */
const PINNED_ENTRY: Delivery = {
  ephemeralPk: {
    x: 30162557315629923765645170134939831071584295410279276140748480563255907254279n,
    y: 6161828147379476675472614837839290636066397919250544508318521809438877664078n,
  },
  valueCt:
    448289106563087834667777150906808955344928846502476896769916112152794068496n,
  nonceCt:
    199931934430997679690127240186628431807876866915689369260629403332600653103n,
};

/**
 * `NOTE` to `ENC_PK` under an ephemeral the previous derivation produced,
 * recorded under compiler 0.34.0. No circuit regenerates it: recovery reads
 * the entry alone.
 */
const PREVIOUS_DERIVATION_ENTRY: Delivery = {
  ephemeralPk: {
    x: 23011576836909901585252277904533391375740895133294359147150770435442959411330n,
    y: 40987086408202835186675414616050877131454850652651500795387362289631234683482n,
  },
  valueCt:
    159229020479116954059460330413161270991530737234925557461233511850755039150n,
  nonceCt:
    232937730991473062379626547679857463062588887569387900044577285821175969085n,
};

const EXTENSION_SOURCE = readFileSync(
  new URL('../ConfidentialNoteFungibleTokenDelivery.compact', import.meta.url),
  'utf8',
);

const CORE_SOURCE = readFileSync(
  new URL('../../ConfidentialNoteFungibleToken.compact', import.meta.url),
  'utf8',
);

/** The distinct `pad(32, "...")` literals in a source, in order of appearance. */
const tagsOf = (source: string): string[] => [
  ...new Set(
    [...source.matchAll(/pad\(32, "([^"]+)"\)/g)].map(([, tag]) => tag),
  ),
];

// ---------------------------------------------------------------------------
// Wire format
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenDelivery compatibility: wire format', () => {
  let token: ConfidentialNoteFungibleTokenDeliverySimulator;

  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenDeliverySimulator.create({
      wallet: { deliverySeed: FIXED_SEED },
    });
  });

  // Deploys, since the pad runs inside a circuit. On live it proves the
  // deployed bytecode pads as the local artifact does.
  it('should pad a known note to the pinned entry', async () => {
    await token._deliver(ENC_PK, NOTE.value, NOTE.nonce, SLOT);
    const [entry] = [...(await token.getPublicState()).Delivery__deliveries];

    expect(entry).toStrictEqual(PINNED_ENTRY);
  });

  // Pure, so it pins the recipient side on its own: the shared point, both
  // tags and the modular pad, without a deployment.
  it('should open the pinned entry to the known note', () => {
    expect(delivery.read(PINNED_ENTRY, EK)).toStrictEqual(NOTE);
  });

  it('should open an entry produced by the previous ephemeral derivation', () => {
    expect(delivery.read(PREVIOUS_DERIVATION_ENTRY, EK)).toStrictEqual(NOTE);
  });

  it('should keep the pinned domain tags', () => {
    expect(tagsOf(EXTENSION_SOURCE)).toStrictEqual([
      'CNFT:delivery:e',
      'CNFT:delivery:value',
      'CNFT:delivery:nonce',
    ]);
  });

  it('should share no tag with the core', () => {
    const coreTags = new Set(tagsOf(CORE_SOURCE));

    expect(coreTags.size).toBeGreaterThan(0);
    for (const tag of tagsOf(EXTENSION_SOURCE)) {
      expect(coreTags.has(tag)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Published surface: the extension alone
// ---------------------------------------------------------------------------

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

describe('ConfidentialNoteFungibleTokenDelivery compatibility: published surface', () => {
  const contractInfo = () =>
    readContractInfo(
      'token/extensions/test/mocks/MockConfidentialNoteFungibleTokenDelivery',
    );

  it('should keep the pinned ledger layout', () => {
    expect(ledgerSlots(contractInfo())).toStrictEqual([
      {
        name: '_deliveries',
        index: 0,
        exported: true,
        storage: 'List',
        type: DELIVERY_SLOT_TYPE,
      },
    ]);
  });

  const SURFACE: Exhaustive<
    NameOf<Circuits<never>>,
    Pick<CircuitSurface, 'pure' | 'proof'>
  > = {
    _deliver: { pure: false, proof: true },
    read: { pure: true, proof: false },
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
      _deliver: true,
    };

    expect(provable).toStrictEqual(Object.keys(declared).sort());
  });

  it('should export exactly the slots the generated Ledger type exposes', () => {
    const exported = ledgerSlots(contractInfo())
      .filter(({ exported }) => exported)
      .map(({ name }) => `Delivery_${name}`);

    const declared: Exhaustive<NameOf<Ledger>> = {
      Delivery__deliveries: true,
    };

    expect(exported.sort()).toStrictEqual(Object.keys(declared).sort());
  });
});

// ---------------------------------------------------------------------------
// Published surface: composed with the core
// ---------------------------------------------------------------------------

/**
 * The composition appends one slot after the core's seven. A wallet reads the
 * feed by that index, so the core's layout is re-pinned here in full.
 */
describe('ConfidentialNoteFungibleTokenDelivery compatibility: composed surface', () => {
  const contractInfo = () =>
    readContractInfo(
      'token/extensions/test/mocks/MockConfidentialNoteFungibleTokenDelivered',
    );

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
});
