/**
 * Compatibility claims for the ConfidentialNoteFungibleToken core.
 *
 * Every other suite compares the module against itself, so all of them stay green
 * when the WIRE FORMAT moves: rename a domain tag or reorder a hash preimage and
 * every digest moves together, keeping relative assertions consistent.
 *
 * This suite pins absolute values and the shape of the published state, the two
 * things an outside party depends on. A holder rebuilds a commitment and derives a
 * nullifier to spend; move either and their note is unspendable. A client reads
 * the ledger by slot and calls circuits by name; move a slot index or unexport a
 * field and it reads the wrong thing.
 *
 * SO A FAILURE HERE IS NOT A TEST TO FIX, in order of likelihood:
 *
 *   1. Revert. Most failures are accidental.
 *   2. Accept deliberately. Pre-release nothing is deployed to break, as with the
 *      `OZ:note:` to `CNFT:` rename. Regenerate in the same commit and say so.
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
 *
 * Circuit complexity (k, rows) is not pinned here; it needs a non-`SKIP_ZK`
 * build. See OpenZeppelin/compact-contracts#750.
 */

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type CircuitSurface,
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
} from '../../../artifacts/token/test/mocks/MockConfidentialNoteFungibleToken/contract/index.js';
import { ConfidentialNoteFungibleTokenUtilsSimulator } from '../utils/test/simulators/ConfidentialNoteFungibleTokenUtilsSimulator.js';
import {
  ALICE,
  BOB,
  labelledSeed,
  pathFor,
} from './ConfidentialNoteFungibleTokenTestUtils.js';
import {
  ConfidentialNoteFungibleTokenSimulator,
  type Note,
} from './simulators/ConfidentialNoteFungibleTokenSimulator.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Stands in for wallet randomness, the only non-deterministic mint input. */
const FIXED_SEED = labelledSeed('FIXED-NONCE-SEED');

/** Lowercase `0x…` rendering, so a failed vector prints readably. */
const hex = (bytes: Uint8Array): string =>
  `0x${Buffer.from(bytes).toString('hex')}`;

/** The one note every digest below is taken over. */
const NOTE: Note = { value: 100n, nonce: 7n };

let utils: ConfidentialNoteFungibleTokenUtilsSimulator;

beforeAll(async () => {
  utils = await ConfidentialNoteFungibleTokenUtilsSimulator.create();
});

// ---------------------------------------------------------------------------
// Digests
// ---------------------------------------------------------------------------

/**
 * Domain-separated hashes. The `CNFT:commitment`, `CNFT:nullifier` and
 * `CNFT:issued` tags and each preimage's field order are wire format:
 * changing one orphans every existing note.
 */
describe('ConfidentialNoteFungibleToken compatibility: digests', () => {
  it('should commit a known note to the pinned digest', async () => {
    expect(hex(await utils.commitOfField(NOTE, ALICE))).toBe(
      '0x068859b75b0836a669483ca2bf97928e347d0226f7b21ae2d484bf2f86982003',
    );
  });

  it('should nullify a known note to the pinned digest', async () => {
    expect(hex(await utils.nullifierOf(NOTE))).toBe(
      '0xfb3222fcc782cf98276a6d821788f1b81a78aa14aca248290de1fda823c30f17',
    );
  });
});

// ---------------------------------------------------------------------------
// Issued tag
// ---------------------------------------------------------------------------

/**
 * The tag `_mintNote` reserves is computed inside the circuit, so this deploys
 * and reads it back from the issued set.
 */
describe('ConfidentialNoteFungibleToken compatibility: issued tag', () => {
  // Same preimage shape as the nullifier under a different domain, so the pair
  // pins that the two tags cannot be read as one another.
  it('should issue a known note under the pinned tag', async () => {
    const token = await ConfidentialNoteFungibleTokenSimulator.create();
    await token._mintNote(NOTE, ALICE);

    const issued = (await token.getPublicState()).Core__issuedNonces;
    const tag = Buffer.from(
      '27eaf0b7591acabab03a7b8f370edb87ced140a090678267592a272a812ae9e1',
      'hex',
    );

    expect(issued.size()).toBe(1n);
    expect(issued.member(tag)).toBe(true);
    expect(issued.member(await utils.nullifierOf(NOTE))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Nonce derivation
// ---------------------------------------------------------------------------

/**
 * The nonce tag `CNFT:nonce:core` and its slots `CNFT:mint`, `CNFT:out` and
 * `CNFT:change` are sender-side: changing them orphans nothing, so these
 * vectors only catch accidental drift. Each also covers its binder: the
 * recipient for a mint, the consumed note's nonce for a change note, and both
 * for a transfer's recipient note.
 *
 * These deploy, since nonce derivation happens inside a circuit. Worth the cost on
 * live too: it proves the deployed bytecode derives the same nonces as the local
 * artifact, which nothing else here checks.
 */
describe('ConfidentialNoteFungibleToken compatibility: nonce derivation', () => {
  let token: ConfidentialNoteFungibleTokenSimulator;

  /** Alice spends `NOTE`, sending 30 to Bob. */
  const transferKnownNote = async (): Promise<[Note, Note]> => {
    await token._mintNote(NOTE, ALICE);
    const path = await pathFor(
      await token.getPublicState(),
      (note, ownerPk) => utils.commitOfField(note, ownerPk),
      NOTE,
      ALICE,
    );

    return token._transfer(ALICE, BOB, 30n, NOTE, path, FIXED_SEED);
  };

  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenSimulator.create();
  });

  it('should derive the pinned nonce for a minted note', async () => {
    const minted = await token._mint(ALICE, 100n, FIXED_SEED);

    expect(minted.nonce).toBe(
      310990882335818275255528696354992614663730741808204188223488561208148161540n,
    );
  });

  it('should derive the pinned nonce for a transfer recipient note', async () => {
    const [out] = await transferKnownNote();

    expect(out.nonce).toBe(
      137708808518800751314190759962263984006443576698292527316675022186389779913n,
    );
  });

  // A different slot tag from the recipient note, which is why one reused seed
  // still yields two distinct nonces.
  it('should derive the pinned nonce for a change note', async () => {
    const [, change] = await transferKnownNote();

    expect(change.nonce).toBe(
      132575093691875010006157095844422476004937787564662524211190565135442673584n,
    );
  });
});

// ---------------------------------------------------------------------------
// Published surface
// ---------------------------------------------------------------------------

/** Emitted with or without keys, so this section runs under `SKIP_ZK`. */
const contractInfo = () =>
  readContractInfo('token/test/mocks/MockConfidentialNoteFungibleToken');

describe('ConfidentialNoteFungibleToken compatibility: published surface', () => {
  /**
   * Every field costs something if it moves. `index` is the slot a client reads.
   * `storage` decides semantics: `HistoricMerkleTree` accepts a recently-current
   * root where `MerkleTree` accepts only the current one, which is what lets
   * concurrent spends coexist with mints. `depth` fixes capacity and is part of
   * the serialized form. `exported` decides whether clients see the slot.
   *
   * Asserted whole, so an ADDED or REMOVED slot fails too.
   */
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
    ]);
  });

  /**
   * `proof` is the load-bearing flag: a circuit touching no ledger state has an
   * empty public transcript, gets no verifier key, and cannot be called on a
   * deployed instance. Flipping one changes what a client may do without
   * changing any behaviour a test would notice.
   *
   * Keyed on `Circuits`, the generated type, so TS rejects this table if a circuit
   * is added, removed, or renamed. Sorted by name because dispatch is by name.
   */
  const SURFACE: Exhaustive<
    NameOf<Circuits<never>>,
    Pick<CircuitSurface, 'pure' | 'proof'>
  > = {
    _burn: { pure: false, proof: true },
    _consumeNote: { pure: false, proof: true },
    _mint: { pure: false, proof: true },
    _mintNote: { pure: false, proof: true },
    _transfer: { pure: false, proof: true },
  };

  it('should keep the pinned circuit surface', () => {
    const expected = Object.entries(SURFACE)
      .map(([name, flags]) => ({ name, ...flags }))
      .sort((left, right) => left.name.localeCompare(right.name));

    expect(circuitSurface(contractInfo())).toStrictEqual(expected);
  });

  /**
   * The JSON and the generated `.d.ts` describe the same contract independently,
   * and a client trusts both, so they have to agree. `ProvableCircuits` is the
   * compiler's own answer to what a deployed instance accepts.
   */
  it('should agree with the generated circuit types on what is callable', () => {
    const provable = circuitSurface(contractInfo())
      .filter(({ proof }) => proof)
      .map(({ name }) => name);

    const declared: Exhaustive<NameOf<ProvableCircuits<never>>> = {
      _burn: true,
      _consumeNote: true,
      _mint: true,
      _mintNote: true,
      _transfer: true,
    };

    expect(provable).toStrictEqual(Object.keys(declared).sort());
  });

  /**
   * `Ledger` is the generated reader and holds only EXPORTED slots, so the exported
   * subset must be exactly its keys. Unexporting a slot removes it from every
   * client's reader while leaving it in the state, a silent break.
   *
   * The `Core__` prefix comes from the mock importing the module prefixed.
   */
  it('should export exactly the slots the generated Ledger type exposes', () => {
    const exported = ledgerSlots(contractInfo())
      .filter(({ exported }) => exported)
      .map(({ name }) => `Core_${name}`);

    const declared: Exhaustive<NameOf<Ledger>> = {
      Core__commitments: true,
      Core__issuedNonces: true,
      Core__nullifiers: true,
    };

    expect(exported.sort()).toStrictEqual(Object.keys(declared).sort());
  });
});
