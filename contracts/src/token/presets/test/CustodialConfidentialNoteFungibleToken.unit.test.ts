import { randomBytes } from 'node:crypto';
import {
  ecMulGenerator,
  type JubjubPoint,
  type MerkleTreePathEntry,
} from '@midnight-ntwrk/compact-runtime';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { pureCircuits as allowlist } from '../../../../artifacts/security/test/mocks/MockAllowlistPrivate/contract/index.js';
import { pureCircuits as preset } from '../../../../artifacts/token/presets/test/mocks/MockCustodialConfidentialNoteFungibleToken/contract/index.js';
import {
  AUDIT_KEY,
  AUDIT_SCALAR,
  CustodialConfidentialNoteFungibleTokenSimulator,
  ENC_PK,
  type Identifier,
  type Note,
  TOKEN_DECIMALS,
  TOKEN_NAME,
  TOKEN_SYMBOL,
} from './simulators/CustodialConfidentialNoteFungibleTokenSimulator.js';
import {
  ISSUER_SALT,
  NOTE_SALT,
} from './witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A deterministic 32-byte secret from a label; also Compact's `pad(32, label)`. */
const secretKey = (label: string): Uint8Array => {
  const sk = new Uint8Array(32);
  sk.set(new TextEncoder().encode(label));
  return sk;
};

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** A fresh nonce seed per call, so two mints never collide on a nonce. */
const freshSeed = (): Uint8Array => new Uint8Array(randomBytes(32));

const ISSUER_SK = secretKey('ISSUER');
const SUCCESSOR_SK = secretKey('SUCCESSOR');
const MALLORY_SK = secretKey('MALLORY');
const ALICE_SK = secretKey('ALICE');
const BOB_SK = secretKey('BOB');
const CAROL_SK = secretKey('CAROL');
const ZERO = new Uint8Array(32);

const OTHER_SALT = secretKey('OTHER-SALT');

// Every deployment below uses `ISSUER_SALT` and `NOTE_SALT` unless it says
// otherwise. Issuer ids are accounts under the issuer salt, note keys
// accounts under the note salt.
const ISSUER = preset.deriveIdentifier(ISSUER_SALT, ISSUER_SK);
const SUCCESSOR = preset.deriveIdentifier(ISSUER_SALT, SUCCESSOR_SK);
const ALICE = preset.deriveIdentifier(NOTE_SALT, ALICE_SK);
const BOB = preset.deriveIdentifier(NOTE_SALT, BOB_SK);
const CAROL = preset.deriveIdentifier(NOTE_SALT, CAROL_SK);

/** The canonical contract arm of `address`. */
const contractOf = (address: Uint8Array): Identifier => ({
  is_left: false,
  left: ZERO,
  right: { bytes: address },
});

const CONTRACT = contractOf(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
const ZERO_ACCOUNT: Identifier = {
  is_left: true,
  left: ZERO,
  right: { bytes: ZERO },
};

const JUNK = secretKey('JUNK');

/** `account` with data planted in its unused arm. */
const nonCanonical = (account: Identifier): Identifier =>
  account.is_left
    ? { ...account, right: { bytes: JUNK } }
    : { ...account, left: JUNK };

const SEED = secretKey('SEED');

/** Any 32 entries: the calls under test fail before the path is read. */
const UNUSED_PATH = Array.from({ length: 32 }, () => ({
  sibling: { field: 0n },
  goes_left: false,
}));

const ERR = {
  zeroIssuerSalt:
    'CustodialConfidentialNoteFungibleToken: issuer salt must not be zero',
  zeroNoteSalt:
    'CustodialConfidentialNoteFungibleToken: note salt must not be zero',
  equalSalts: 'CustodialConfidentialNoteFungibleToken: salts must differ',
  contractRecipient:
    'CustodialConfidentialNoteFungibleToken: contract recipients not supported',
  invalidRecipient: 'CustodialConfidentialNoteFungibleToken: invalid recipient',
  notInitialized:
    'CustodialConfidentialNoteFungibleToken: contract not initialized',
  ownableNotInitialized: 'Ownable: contract not initialized',
  ownableAlreadyInitialized: 'Ownable: contract already initialized',
  invalidInitialOwner: 'Ownable: invalid initial owner',
  invalidNewOwner: 'Ownable: invalid new owner',
  unsafeTransfer: 'Ownable: unsafe ownership transfer',
  notOwner: 'Ownable: caller is not the owner',
  rootNotRecognized: 'ConfidentialNoteFungibleToken: input root not recognized',
  alreadySpent: 'ConfidentialNoteFungibleToken: note already spent',
  insufficientValue: 'ConfidentialNoteFungibleToken: insufficient note value',
  nonceAlreadyIssued: 'ConfidentialNoteFungibleToken: nonce already issued',
  zeroSeed: 'ConfidentialNoteFungibleToken: zero seed',
  notAllowed: 'AllowlistPrivate: account not allowed',
  blocked: 'CustodialConfidentialNoteFungibleToken: note blocked',
  unknownAuditor: 'ConfidentialNoteFungibleTokenAudit: unknown auditor',
  identityKey: 'ConfidentialNoteFungibleTokenAudit: identity audit key',
  alreadyRegistered:
    'ConfidentialNoteFungibleTokenAudit: auditor already registered',
  identityEncPk: 'Ecdh: identity pk',
  zeroSecretKey: 'AuthPrfPseudonym: zero secret key',
} as const;

const OTHER_SCALAR = 999888777666555n;
const OTHER_KEY = ecMulGenerator(OTHER_SCALAR);

/** The recipients no secret derives: a zero key, whatever the unused arm holds. */
const ZERO_RECIPIENTS = [
  { label: 'the zero recipient', recipient: ZERO_ACCOUNT },
  {
    label: 'a zero key with data in the unused arm',
    recipient: nonCanonical(ZERO_ACCOUNT),
  },
];

/** Notes that differ from a committed one in a single field. */
const ALTERED_NOTES = [
  {
    label: 'an inflated value',
    alter: (note: Note): Note => ({ ...note, value: 1000n }),
    value: 150n,
  },
  {
    label: 'another nonce',
    alter: (note: Note): Note => ({ ...note, nonce: note.nonce + 1n }),
    value: 30n,
  },
];

let token: CustodialConfidentialNoteFungibleTokenSimulator;

/** Deploys with `sk` as the issuer, lists alice and bob and registers `AUDIT_KEY`. */
const deployAs = async (sk: Uint8Array) => {
  const sim = await CustodialConfidentialNoteFungibleTokenSimulator.create({
    secretKey: sk,
  });
  await sim.allow(ALICE, sk);
  await sim.allow(BOB, sk);
  await sim.addAuditor(AUDIT_KEY, sk);
  return sim;
};

/** Every cell the preset publishes, in a form `toStrictEqual` compares. */
const cells = async (sim = token) => {
  const state = await sim.getPublicState();
  return {
    issuerSalt: hex(state.Token__issuerSalt),
    noteSalt: hex(state.Token__noteSalt),
    commitments: state.Token__commitments.firstFree(),
    nullifiers: state.Token__nullifiers.size(),
    issuedNonces: state.Token__issuedNonces.size(),
    initialized: state.Token__isInitialized,
    owner: state.Token__owner,
    ownerRevision: state.Token__ownerRevision,
    auditors: state.Token__auditTrails.size(),
    auditorRevision: state.Token__auditorRevision,
    auditRecords: BigInt((await sim.trailOf(AUDIT_KEY)).length),
    deliveries: state.Token__deliveries.length(),
  };
};

/**
 * Mints as `sk`. The allow path defaults to the recipient's live leaf, or an
 * all-zero path when it has none.
 */
const mintAs = async (
  recipientPk: Identifier,
  value: bigint,
  sk: Uint8Array,
  seed: Uint8Array,
  recipientAllowPath?: MerkleTreePathEntry[],
  auditKey: JubjubPoint = AUDIT_KEY,
  recipientEncPk: JubjubPoint = ENC_PK,
): Promise<Note> =>
  token.mint(
    recipientPk,
    recipientEncPk,
    value,
    recipientAllowPath ?? (await token.defaultAllowPathOf(recipientPk)),
    auditKey,
    sk,
    seed,
  );

/**
 * Transfers as `sk`, with {@link mintAs}'s allow-path default for the
 * recipient and for the caller's account under the note salt.
 */
const transferAs = async (
  recipientPk: Identifier,
  value: bigint,
  note: Note,
  path: MerkleTreePathEntry[],
  sk: Uint8Array,
  seed: Uint8Array,
  recipientAllowPath?: MerkleTreePathEntry[],
  auditKey: JubjubPoint = AUDIT_KEY,
  recipientEncPk: JubjubPoint = ENC_PK,
  callerEncPk: JubjubPoint = ENC_PK,
  callerAllowPath?: MerkleTreePathEntry[],
): Promise<[Note, Note]> =>
  token.transfer(
    recipientPk,
    recipientEncPk,
    callerEncPk,
    value,
    note,
    path,
    recipientAllowPath ?? (await token.defaultAllowPathOf(recipientPk)),
    callerAllowPath ?? (await token.defaultCallerAllowPathOf(sk)),
    auditKey,
    sk,
    seed,
  );

/** Burns as `sk`, with {@link transferAs}'s caller allow-path default. */
const burnAs = async (
  value: bigint,
  note: Note,
  path: MerkleTreePathEntry[],
  sk: Uint8Array,
  seed: Uint8Array,
  auditKey: JubjubPoint = AUDIT_KEY,
  callerEncPk: JubjubPoint = ENC_PK,
  callerAllowPath?: MerkleTreePathEntry[],
): Promise<Note> =>
  token.burn(
    value,
    note,
    path,
    callerAllowPath ?? (await token.defaultCallerAllowPathOf(sk)),
    callerEncPk,
    auditKey,
    sk,
    seed,
  );

/** Seizes as `sk`, with {@link mintAs}'s allow-path default for the recovery account. */
const seizeAs = async (
  targetPk: Identifier,
  recoveryPk: Identifier,
  note: Note,
  path: MerkleTreePathEntry[],
  sk: Uint8Array,
  seed: Uint8Array,
  auditKey: JubjubPoint = AUDIT_KEY,
  recoveryEncPk: JubjubPoint = ENC_PK,
  recoveryAllowPath?: MerkleTreePathEntry[],
): Promise<Note> =>
  token.seize(
    targetPk,
    recoveryPk,
    recoveryEncPk,
    note,
    path,
    recoveryAllowPath ?? (await token.defaultAllowPathOf(recoveryPk)),
    auditKey,
    sk,
    seed,
  );

/** Mints as the issuer. */
const issue = (recipientPk: Identifier, value: bigint): Promise<Note> =>
  mintAs(recipientPk, value, ISSUER_SK, freshSeed());

const isCommitted = async (note: Note, ownerPk: Identifier): Promise<boolean> =>
  (await token.getPublicState()).Token__commitments.findPathForLeaf(
    preset.commitOf(note, ownerPk),
  ) !== undefined;

const isSpent = async (note: Note): Promise<boolean> =>
  (await token.getPublicState()).Token__nullifiers.member(
    preset.nullifierOf(note),
  );

/** The allowlist and blocklist cells, kept apart from {@link cells}. */
const listCells = async (sim = token) => {
  const state = await sim.getPublicState();
  return {
    allowed: state.Token__allowed.firstFree(),
    allowedRoot: state.Token__allowed.root(),
    members: [...state.Token__members].map(hex).sort(),
    blocked: [...state.Token__blocked],
    blockRevisions: [...state.Token__blockRevisions]
      .map(([nullifier, revision]) => [hex(nullifier), revision] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  };
};

/** The metadata ledger fields: name, symbol and decimals. */
const metadataOf = async (sim = token) => {
  const state = await sim.getPublicState();
  return [state.Token__name, state.Token__symbol, state.Token__decimals];
};

/** The `_blocked` entry of a note: the left arm of its nullifier. */
const blockedEntryOf = (nullifier: Uint8Array): Identifier => ({
  is_left: true,
  left: nullifier,
  right: { bytes: ZERO },
});

// ---------------------------------------------------------------------------
// initialize
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: initialize', () => {
  it('should store both salts, the issuer and the metadata', async () => {
    token = await deployAs(ISSUER_SK);

    expect(await cells()).toStrictEqual({
      issuerSalt: hex(ISSUER_SALT),
      noteSalt: hex(NOTE_SALT),
      commitments: 0n,
      nullifiers: 0n,
      issuedNonces: 0n,
      initialized: true,
      owner: ISSUER,
      ownerRevision: 0n,
      auditors: 1n,
      auditorRevision: 1n,
      auditRecords: 0n,
      deliveries: 0n,
    });
    expect(await metadataOf()).toStrictEqual([
      TOKEN_NAME,
      TOKEN_SYMBOL,
      TOKEN_DECIMALS,
    ]);
  });

  it('should not accept a zero issuer salt', async () => {
    await expectRejection(
      CustodialConfidentialNoteFungibleTokenSimulator.create({
        issuer: ISSUER,
        issuerSalt: ZERO,
      }),
      ERR.zeroIssuerSalt,
    );
  });

  it('should not accept a zero note salt', async () => {
    await expectRejection(
      CustodialConfidentialNoteFungibleTokenSimulator.create({
        issuer: ISSUER,
        noteSalt: ZERO,
      }),
      ERR.zeroNoteSalt,
    );
  });

  it('should not accept equal salts', async () => {
    await expectRejection(
      CustodialConfidentialNoteFungibleTokenSimulator.create({
        issuer: ISSUER,
        noteSalt: ISSUER_SALT,
      }),
      ERR.equalSalts,
    );
  });

  it('should not accept a zero issuer', async () => {
    await expectRejection(
      CustodialConfidentialNoteFungibleTokenSimulator.create({
        issuer: ZERO_ACCOUNT,
      }),
      ERR.invalidInitialOwner,
    );
  });

  it('should not accept a contract address as the issuer', async () => {
    await expectRejection(
      CustodialConfidentialNoteFungibleTokenSimulator.create({
        issuer: CONTRACT,
      }),
      ERR.unsafeTransfer,
    );
  });

  it('should not initialize twice', async () => {
    await expectRejection(
      CustodialConfidentialNoteFungibleTokenSimulator.create({
        issuer: ISSUER,
        inits: 2n,
      }),
      ERR.ownableAlreadyInitialized,
    );
  });

  it('should leave both salts and the owner unset without initialize', async () => {
    token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
      inits: 0n,
    });
    const state = await cells();

    expect(state.issuerSalt).toBe(hex(ZERO));
    expect(state.noteSalt).toBe(hex(ZERO));
    expect(state.initialized).toBe(false);
    expect(state.owner.left).toStrictEqual(ZERO);
  });
});

// ---------------------------------------------------------------------------
// Before initialize
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: before initialize', () => {
  const NOTE: Note = { value: 100n, nonce: 1n };

  beforeEach(async () => {
    token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
      inits: 0n,
    });
  });

  it('should not transfer', async () => {
    await expectRejection(
      transferAs(BOB, 30n, NOTE, UNUSED_PATH, ALICE_SK, freshSeed()),
      ERR.notInitialized,
    );
  });

  it('should not burn', async () => {
    await expectRejection(
      burnAs(30n, NOTE, UNUSED_PATH, ALICE_SK, freshSeed()),
      ERR.notInitialized,
    );
  });

  it('should not mint, failing in the owner check', async () => {
    await expectRejection(
      mintAs(ALICE, 100n, ISSUER_SK, freshSeed()),
      ERR.ownableNotInitialized,
    );
  });

  it('should not hand over the issuer role', async () => {
    await expectRejection(
      token.transferOwnership(SUCCESSOR, ISSUER_SK),
      ERR.ownableNotInitialized,
    );
  });

  it('should not read the owner', async () => {
    await expectRejection(token.owner(), ERR.ownableNotInitialized);
  });

  it('should still derive accounts', async () => {
    expect(await token.deriveIdentifier(NOTE_SALT, ALICE_SK)).toStrictEqual(
      ALICE,
    );
  });
});

// ---------------------------------------------------------------------------
// Metadata
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: metadata', () => {
  it.each([
    ['empty strings and zero decimals', '', '', 0n],
    ['non-ASCII strings', 'Jeton à note ✓ 🪙', 'ÑØT€', 6n],
    ['the widest decimals', TOKEN_NAME, TOKEN_SYMBOL, 255n],
  ] as const)('should store %s', async (_, name, symbol, decimals) => {
    token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
      issuer: ISSUER,
      name,
      symbol,
      decimals,
    });

    expect(await metadataOf()).toStrictEqual([name, symbol, decimals]);
  });

  it('should leave the metadata unchanged across mint, transfer, burn and a handover', async () => {
    token = await deployAs(ISSUER_SK);
    const before = await metadataOf();

    const note = await issue(ALICE, 100n);
    const [, change] = await transferAs(
      BOB,
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );
    await burnAs(
      10n,
      change,
      await token.pathOf(change, ALICE),
      ALICE_SK,
      freshSeed(),
    );
    await token.transferOwnership(SUCCESSOR, ISSUER_SK);

    expect(await metadataOf()).toStrictEqual(before);
  });
});

// ---------------------------------------------------------------------------
// The two salts
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: the two salts', () => {
  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
  });

  it('should make the issuer the account of its secret under the issuer salt', async () => {
    expect(await token.owner()).toStrictEqual(
      await token.deriveIdentifier(ISSUER_SALT, ISSUER_SK),
    );
  });

  it("should keep the issuer's note key apart from its issuer id", async () => {
    const noteKey = await token.deriveIdentifier(NOTE_SALT, ISSUER_SK);

    expect(noteKey).not.toStrictEqual(ISSUER);
    expect(noteKey).not.toStrictEqual(await token.owner());
  });

  it('should let a holder spend a note minted to its account under the note salt', async () => {
    const note = await issue(ALICE, 100n);

    await transferAs(
      BOB,
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(await isSpent(note)).toBe(true);
  });

  it('should not let a holder spend a note minted to its account under the issuer salt', async () => {
    const wrongKey = preset.deriveIdentifier(ISSUER_SALT, ALICE_SK);
    await token.allow(wrongKey, ISSUER_SK);
    const note = await issue(wrongKey, 100n);

    await expectRejection(
      transferAs(
        BOB,
        30n,
        note,
        await token.pathOf(note, wrongKey),
        ALICE_SK,
        freshSeed(),
      ),
      ERR.rootNotRecognized,
    );
    expect(await isSpent(note)).toBe(false);
  });

  it('should not let the issuer mint when its id was derived under the note salt', async () => {
    token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
      issuer: preset.deriveIdentifier(NOTE_SALT, ISSUER_SK),
    });

    await expectRejection(
      mintAs(ALICE, 100n, ISSUER_SK, freshSeed()),
      ERR.notOwner,
    );
  });

  it('should let the issuer mint under another issuer salt with its id derived under that salt', async () => {
    token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
      secretKey: ISSUER_SK,
      issuerSalt: OTHER_SALT,
    });
    await token.allow(ALICE, ISSUER_SK);
    await token.addAuditor(AUDIT_KEY, ISSUER_SK);

    expect(await token.owner()).toStrictEqual(
      preset.deriveIdentifier(OTHER_SALT, ISSUER_SK),
    );
    expect(await token.owner()).not.toStrictEqual(ISSUER);
    await expect(
      mintAs(ALICE, 100n, ISSUER_SK, freshSeed()),
    ).resolves.toMatchObject({
      value: 100n,
    });
  });
});

// ---------------------------------------------------------------------------
// mint
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: mint', () => {
  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
  });

  it('should mint for the issuer', async () => {
    const note = await mintAs(ALICE, 100n, ISSUER_SK, freshSeed());

    expect(note.value).toBe(100n);
    expect(await isCommitted(note, ALICE)).toBe(true);
    expect(await isSpent(note)).toBe(false);
    const state = await cells();
    expect(state.commitments).toBe(1n);
    expect(state.issuedNonces).toBe(1n);
  });

  it('should not commit the note to any other key', async () => {
    const note = await mintAs(ALICE, 100n, ISSUER_SK, freshSeed());

    expect(await isCommitted(note, BOB)).toBe(false);
  });

  it.each([
    { label: 'another secret', sk: MALLORY_SK, error: ERR.notOwner },
    { label: "a holder's secret", sk: ALICE_SK, error: ERR.notOwner },
    { label: 'the zero secret', sk: ZERO, error: ERR.zeroSecretKey },
  ])(
    'should not mint for $label and leave the ledger unchanged',
    async ({ sk, error }) => {
      const before = await cells();

      await expectRejection(mintAs(ALICE, 100n, sk, freshSeed()), error);
      expect(await cells()).toStrictEqual(before);
    },
  );

  // The gate consumes nothing; the core's issued-nonce set is what makes each
  // mint single-use.
  it('should mint twice in a row with one secret', async () => {
    const first = await mintAs(ALICE, 100n, ISSUER_SK, freshSeed());
    const second = await mintAs(ALICE, 100n, ISSUER_SK, freshSeed());

    expect(second.nonce).not.toBe(first.nonce);
    const state = await cells();
    expect(state.commitments).toBe(2n);
    expect(state.issuedNonces).toBe(2n);
  });

  it('should check the issuer before the recipient', async () => {
    await expectRejection(
      mintAs(CONTRACT, 100n, MALLORY_SK, freshSeed()),
      ERR.notOwner,
    );
  });

  it('should add one tag, one leaf and one delivery, and no nullifier', async () => {
    const before = await cells();

    await mintAs(ALICE, 100n, ISSUER_SK, freshSeed());

    expect(await cells()).toStrictEqual({
      ...before,
      commitments: before.commitments + 1n,
      issuedNonces: before.issuedNonces + 1n,
      auditRecords: before.auditRecords + 1n,
      deliveries: before.deliveries + 1n,
    });
  });

  it('should let the owner spend a note minted to a non-canonical form of its key', async () => {
    const note = await mintAs(
      nonCanonical(ALICE),
      100n,
      ISSUER_SK,
      freshSeed(),
    );

    expect(await isCommitted(note, ALICE)).toBe(true);
    expect((await cells()).commitments).toBe(1n);
    await burnAs(
      100n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );
    expect(await isSpent(note)).toBe(true);
  });

  it.each(ZERO_RECIPIENTS)(
    'should not mint to $label and leave the ledger unchanged',
    async ({ recipient }) => {
      const before = await cells();

      await expectRejection(
        mintAs(recipient, 100n, ISSUER_SK, freshSeed()),
        ERR.invalidRecipient,
      );
      expect(await cells()).toStrictEqual(before);
    },
  );
});

// ---------------------------------------------------------------------------
// transfer
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: transfer', () => {
  let note: Note;

  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
    note = await issue(ALICE, 100n);
  });

  it("should spend the caller's note into a recipient note and change", async () => {
    const [out, change] = await transferAs(
      BOB,
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(out.value).toBe(30n);
    expect(change.value).toBe(70n);
    expect(await isCommitted(out, BOB)).toBe(true);
    expect(await isCommitted(change, ALICE)).toBe(true);
    expect(await isSpent(note)).toBe(true);
  });

  it('should let the recipient spend the received note', async () => {
    const [out] = await transferAs(
      BOB,
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    const [back] = await transferAs(
      ALICE,
      10n,
      out,
      await token.pathOf(out, BOB),
      BOB_SK,
      freshSeed(),
    );

    expect(await isCommitted(back, ALICE)).toBe(true);
    expect(await isSpent(out)).toBe(true);
  });

  it.each([
    { label: 'another secret', sk: MALLORY_SK },
    { label: "the issuer's secret", sk: ISSUER_SK },
  ])(
    "should not let $label spend the note with its owner's path",
    async ({ sk }) => {
      await token.allow(preset.deriveIdentifier(NOTE_SALT, sk), ISSUER_SK);
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        transferAs(BOB, 30n, note, path, sk, freshSeed()),
        ERR.rootNotRecognized,
      );
      expect(await cells()).toStrictEqual(before);
    },
  );

  it('should find no path for the note under a key it is not committed to', async () => {
    await expect(token.pathOf(note, BOB)).rejects.toThrow(
      'pathOf: commitment not found in tree',
    );
  });

  it('should let the recipient spend a note transferred to a non-canonical form of its key', async () => {
    const [out] = await transferAs(
      nonCanonical(BOB),
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(await isCommitted(out, BOB)).toBe(true);
    await burnAs(30n, out, await token.pathOf(out, BOB), BOB_SK, freshSeed());
    expect(await isSpent(out)).toBe(true);
  });

  it.each(ZERO_RECIPIENTS)(
    'should not transfer to $label and leave the note unspent',
    async ({ recipient }) => {
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        transferAs(recipient, 30n, note, path, ALICE_SK, freshSeed()),
        ERR.invalidRecipient,
      );
      expect(await cells()).toStrictEqual(before);
      expect(await isSpent(note)).toBe(false);
    },
  );

  it.each(ALTERED_NOTES)(
    "should not transfer a note with $label over the real note's path",
    async ({ alter, value }) => {
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        transferAs(BOB, value, alter(note), path, ALICE_SK, freshSeed()),
        ERR.rootNotRecognized,
      );
      expect(await cells()).toStrictEqual(before);
      expect(await isSpent(note)).toBe(false);
    },
  );

  it('should not transfer more than the note holds', async () => {
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await expectRejection(
      transferAs(BOB, 101n, note, path, ALICE_SK, freshSeed()),
      ERR.insufficientValue,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should not transfer one note twice', async () => {
    await transferAs(
      BOB,
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await expectRejection(
      transferAs(BOB, 30n, note, path, ALICE_SK, freshSeed()),
      ERR.alreadySpent,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should let the sender spend the change', async () => {
    const [, change] = await transferAs(
      BOB,
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    await burnAs(
      70n,
      change,
      await token.pathOf(change, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(await isSpent(change)).toBe(true);
  });

  it('should leave a zero-value change note on a full-value transfer', async () => {
    const [out, change] = await transferAs(
      BOB,
      100n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(out.value).toBe(100n);
    expect(change.value).toBe(0n);
    expect(await isCommitted(change, ALICE)).toBe(true);
  });

  it('should add one nullifier, two tags, two leaves and two deliveries', async () => {
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await transferAs(BOB, 30n, note, path, ALICE_SK, freshSeed());

    expect(await cells()).toStrictEqual({
      ...before,
      commitments: before.commitments + 2n,
      nullifiers: before.nullifiers + 1n,
      issuedNonces: before.issuedNonces + 2n,
      auditRecords: before.auditRecords + 2n,
      deliveries: before.deliveries + 2n,
    });
  });
});

// ---------------------------------------------------------------------------
// burn
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: burn', () => {
  let note: Note;

  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
    note = await issue(ALICE, 100n);
  });

  it('should burn the value and return the change to the caller', async () => {
    const change = await burnAs(
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(change.value).toBe(70n);
    expect(await isCommitted(change, ALICE)).toBe(true);
    expect(await isSpent(note)).toBe(true);
  });

  it.each([
    { label: 'another secret', sk: MALLORY_SK },
    { label: "the issuer's secret", sk: ISSUER_SK },
  ])(
    "should not let $label burn the note with its owner's path",
    async ({ sk }) => {
      await token.allow(preset.deriveIdentifier(NOTE_SALT, sk), ISSUER_SK);
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        burnAs(30n, note, path, sk, freshSeed()),
        ERR.rootNotRecognized,
      );
      expect(await cells()).toStrictEqual(before);
    },
  );

  it.each(ALTERED_NOTES)(
    "should not burn a note with $label over the real note's path",
    async ({ alter, value }) => {
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        burnAs(value, alter(note), path, ALICE_SK, freshSeed()),
        ERR.rootNotRecognized,
      );
      expect(await cells()).toStrictEqual(before);
      expect(await isSpent(note)).toBe(false);
    },
  );

  it('should not burn more than the note holds', async () => {
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await expectRejection(
      burnAs(101n, note, path, ALICE_SK, freshSeed()),
      ERR.insufficientValue,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should not burn one note twice', async () => {
    await burnAs(
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await expectRejection(
      burnAs(30n, note, path, ALICE_SK, freshSeed()),
      ERR.alreadySpent,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should let the owner spend the change', async () => {
    const change = await burnAs(
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    await transferAs(
      BOB,
      70n,
      change,
      await token.pathOf(change, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(await isSpent(change)).toBe(true);
  });

  it('should add one nullifier, one tag, one leaf and one delivery', async () => {
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await burnAs(30n, note, path, ALICE_SK, freshSeed());

    expect(await cells()).toStrictEqual({
      ...before,
      commitments: before.commitments + 1n,
      nullifiers: before.nullifiers + 1n,
      issuedNonces: before.issuedNonces + 1n,
      auditRecords: before.auditRecords + 1n,
      deliveries: before.deliveries + 1n,
    });
  });
});

// ---------------------------------------------------------------------------
// The nonce seed
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: the nonce seed', () => {
  let note: Note;

  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
    note = await issue(ALICE, 100n);
  });

  it.each([
    {
      circuit: 'mint',
      call: (seed: Uint8Array) => mintAs(BOB, 100n, ISSUER_SK, seed),
    },
    {
      circuit: 'transfer',
      call: async (seed: Uint8Array) =>
        transferAs(
          BOB,
          30n,
          note,
          await token.pathOf(note, ALICE),
          ALICE_SK,
          seed,
        ),
    },
    {
      circuit: 'burn',
      call: async (seed: Uint8Array) =>
        burnAs(30n, note, await token.pathOf(note, ALICE), ALICE_SK, seed),
    },
  ])(
    'should not $circuit under a zero seed and leave the ledger unchanged',
    async ({ call }) => {
      const before = await cells();

      await expectRejection(call(ZERO), ERR.zeroSeed);
      expect(await cells()).toStrictEqual(before);
    },
  );

  it('should not mint twice to one recipient under one seed', async () => {
    await mintAs(BOB, 100n, ISSUER_SK, SEED);
    const before = await cells();

    await expectRejection(
      mintAs(BOB, 100n, ISSUER_SK, SEED),
      ERR.nonceAlreadyIssued,
    );
    expect(await cells()).toStrictEqual(before);
  });
});

// ---------------------------------------------------------------------------
// transferOwnership: handing the issuer role over
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: transferOwnership', () => {
  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
  });

  it('should set the owner and bump the owner revision, and nothing else', async () => {
    const before = await cells();

    await token.transferOwnership(SUCCESSOR, ISSUER_SK);

    expect(await cells()).toStrictEqual({
      ...before,
      owner: SUCCESSOR,
      ownerRevision: before.ownerRevision + 1n,
    });
    expect(await token.owner()).toStrictEqual(SUCCESSOR);
  });

  it('should move minting to the new issuer', async () => {
    await token.transferOwnership(SUCCESSOR, ISSUER_SK);

    await expectRejection(
      mintAs(ALICE, 100n, ISSUER_SK, freshSeed()),
      ERR.notOwner,
    );
    await expect(
      mintAs(ALICE, 100n, SUCCESSOR_SK, freshSeed()),
    ).resolves.toMatchObject({
      value: 100n,
    });
  });

  it('should let the new issuer hand the role back', async () => {
    await token.transferOwnership(SUCCESSOR, ISSUER_SK);
    await token.transferOwnership(ISSUER, SUCCESSOR_SK);

    expect(await token.owner()).toStrictEqual(ISSUER);
    await expectRejection(
      mintAs(ALICE, 100n, SUCCESSOR_SK, freshSeed()),
      ERR.notOwner,
    );
    await mintAs(ALICE, 100n, ISSUER_SK, freshSeed());
  });

  it('should keep the issuer and bump the owner revision when handed to the current id', async () => {
    const before = await cells();

    await token.transferOwnership(ISSUER, ISSUER_SK);

    expect(await cells()).toStrictEqual({
      ...before,
      ownerRevision: before.ownerRevision + 1n,
    });
    await mintAs(ALICE, 100n, ISSUER_SK, freshSeed());
  });

  it('should not accept a zero id', async () => {
    const before = await cells();

    await expectRejection(
      token.transferOwnership(ZERO_ACCOUNT, ISSUER_SK),
      ERR.invalidNewOwner,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should not accept a contract address', async () => {
    const before = await cells();

    await expectRejection(
      token.transferOwnership(CONTRACT, ISSUER_SK),
      ERR.unsafeTransfer,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it.each([
    { label: 'another secret', sk: MALLORY_SK },
    { label: "a holder's secret", sk: ALICE_SK },
  ])(
    'should not let $label hand over and leave the ledger unchanged',
    async ({ sk }) => {
      const before = await cells();

      await expectRejection(
        token.transferOwnership(preset.deriveIdentifier(ISSUER_SALT, sk), sk),
        ERR.notOwner,
      );
      expect(await cells()).toStrictEqual(before);
    },
  );

  it('should leave holder notes spendable', async () => {
    const note = await issue(ALICE, 100n);
    await token.transferOwnership(SUCCESSOR, ISSUER_SK);

    await burnAs(
      100n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(await isSpent(note)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The allowlist: who sends and receives
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: allowlist', () => {
  let note: Note;

  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
    note = await issue(ALICE, 100n);
  });

  it('should list an account for the issuer and let it receive', async () => {
    const before = await listCells();

    await token.allow(CAROL, ISSUER_SK);

    const after = await listCells();
    expect(after.allowed).toBe(before.allowed + 1n);
    expect(after.members).toStrictEqual(
      [...before.members, hex(preset.leafOf(CAROL))].sort(),
    );
    await expect(
      mintAs(CAROL, 10n, ISSUER_SK, freshSeed()),
    ).resolves.toMatchObject({
      value: 10n,
    });
  });

  it('should remove an account for the issuer', async () => {
    await token.disallow(BOB, await token.allowPathOf(BOB), ISSUER_SK);

    expect((await listCells()).members).toStrictEqual(
      [hex(preset.leafOf(ALICE))].sort(),
    );
    await expect(token.allowPathOf(BOB)).rejects.toThrow(
      'allowPathOf: leaf not found in tree',
    );
  });

  it('should not mint to an unlisted recipient', async () => {
    const before = await cells();

    await expectRejection(
      mintAs(CAROL, 10n, ISSUER_SK, freshSeed()),
      ERR.notAllowed,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should not transfer to an unlisted recipient', async () => {
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await expectRejection(
      transferAs(CAROL, 30n, note, path, ALICE_SK, freshSeed()),
      ERR.notAllowed,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should not mint or transfer to a removed recipient on its earlier path', async () => {
    const path = await token.pathOf(note, ALICE);
    const stale = await token.allowPathOf(BOB);
    await token.disallow(BOB, stale, ISSUER_SK);

    await expectRejection(
      mintAs(BOB, 10n, ISSUER_SK, freshSeed(), stale),
      ERR.notAllowed,
    );
    await expectRejection(
      mintAs(BOB, 10n, ISSUER_SK, freshSeed()),
      ERR.notAllowed,
    );
    await expectRejection(
      transferAs(BOB, 30n, note, path, ALICE_SK, freshSeed(), stale),
      ERR.notAllowed,
    );
    await expectRejection(
      transferAs(BOB, 30n, note, path, ALICE_SK, freshSeed()),
      ERR.notAllowed,
    );
  });

  it("should not mint or transfer with a path that proves another account's leaf", async () => {
    const path = await token.pathOf(note, ALICE);
    const alicePath = await token.allowPathOf(ALICE);
    const before = await cells();

    await expectRejection(
      mintAs(BOB, 10n, ISSUER_SK, freshSeed(), alicePath),
      ERR.notAllowed,
    );
    await expectRejection(
      transferAs(BOB, 30n, note, path, ALICE_SK, freshSeed(), alicePath),
      ERR.notAllowed,
    );
    expect(await cells()).toStrictEqual(before);
  });

  // Bob's path is fetched after the removal, so only the caller's check fails.
  it.each([
    { label: 'its earlier path', stale: true },
    { label: 'an all-zero path', stale: false },
  ])(
    'should not transfer from a removed account on $label and leave the ledger unchanged',
    async ({ stale }) => {
      const path = await token.pathOf(note, ALICE);
      const earlier = await token.allowPathOf(ALICE);
      await token.disallow(ALICE, earlier, ISSUER_SK);
      const before = [await cells(), await listCells()];

      await expectRejection(
        transferAs(
          BOB,
          30n,
          note,
          path,
          ALICE_SK,
          freshSeed(),
          undefined,
          AUDIT_KEY,
          ENC_PK,
          ENC_PK,
          stale ? earlier : undefined,
        ),
        ERR.notAllowed,
      );
      expect([await cells(), await listCells()]).toStrictEqual(before);
      expect(await isSpent(note)).toBe(false);
    },
  );

  it.each([
    { label: 'its earlier path', stale: true },
    { label: 'an all-zero path', stale: false },
  ])(
    'should not burn from a removed account on $label and leave the ledger unchanged',
    async ({ stale }) => {
      const path = await token.pathOf(note, ALICE);
      const earlier = await token.allowPathOf(ALICE);
      await token.disallow(ALICE, earlier, ISSUER_SK);
      const before = [await cells(), await listCells()];

      await expectRejection(
        burnAs(
          30n,
          note,
          path,
          ALICE_SK,
          freshSeed(),
          AUDIT_KEY,
          ENC_PK,
          stale ? earlier : undefined,
        ),
        ERR.notAllowed,
      );
      expect([await cells(), await listCells()]).toStrictEqual(before);
      expect(await isSpent(note)).toBe(false);
    },
  );

  it("should not transfer or burn with a path that proves another account's leaf", async () => {
    const path = await token.pathOf(note, ALICE);
    const bobPath = await token.allowPathOf(BOB);
    const before = [await cells(), await listCells()];

    await expectRejection(
      transferAs(
        BOB,
        30n,
        note,
        path,
        ALICE_SK,
        freshSeed(),
        undefined,
        AUDIT_KEY,
        ENC_PK,
        ENC_PK,
        bobPath,
      ),
      ERR.notAllowed,
    );
    await expectRejection(
      burnAs(
        30n,
        note,
        path,
        ALICE_SK,
        freshSeed(),
        AUDIT_KEY,
        ENC_PK,
        bobPath,
      ),
      ERR.notAllowed,
    );
    expect([await cells(), await listCells()]).toStrictEqual(before);
    expect(await isSpent(note)).toBe(false);
  });

  it.each([
    {
      circuit: 'transfer',
      spend: (path: MerkleTreePathEntry[]) =>
        transferAs(BOB, 30n, note, path, ALICE_SK, freshSeed()),
    },
    {
      circuit: 'burn',
      spend: (path: MerkleTreePathEntry[]) =>
        burnAs(30n, note, path, ALICE_SK, freshSeed()),
    },
  ])(
    'should check the caller before the blocklist in $circuit',
    async ({ spend }) => {
      const path = await token.pathOf(note, ALICE);
      await token.block(preset.nullifierOf(note), ISSUER_SK);
      await token.disallow(ALICE, await token.allowPathOf(ALICE), ISSUER_SK);

      await expectRejection(spend(path), ERR.notAllowed);
    },
  );

  it("should seize a removed account's note to a listed recovery account", async () => {
    await token.disallow(ALICE, await token.allowPathOf(ALICE), ISSUER_SK);

    const seized = await seizeAs(
      ALICE,
      BOB,
      note,
      await token.pathOf(note, ALICE),
      ISSUER_SK,
      freshSeed(),
    );

    expect(await isSpent(note)).toBe(true);
    expect(await isCommitted(seized, BOB)).toBe(true);
    expect(seized.value).toBe(note.value);
  });

  it('should transfer and burn again after the account is listed again', async () => {
    await token.disallow(ALICE, await token.allowPathOf(ALICE), ISSUER_SK);
    await token.allow(ALICE, ISSUER_SK);

    const [out, change] = await transferAs(
      BOB,
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );
    await burnAs(
      70n,
      change,
      await token.pathOf(change, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(await isCommitted(out, BOB)).toBe(true);
    expect(await isSpent(note)).toBe(true);
    expect(await isSpent(change)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The blocklist: which notes can move
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: block', () => {
  let note: Note;

  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
    note = await issue(ALICE, 100n);
  });

  it('should block a note under the left arm of its nullifier', async () => {
    const nullifier = preset.nullifierOf(note);

    await token.block(nullifier, ISSUER_SK);

    expect((await listCells()).blocked).toStrictEqual([
      blockedEntryOf(nullifier),
    ]);
  });

  it('should not let the owner transfer or burn a blocked note', async () => {
    const path = await token.pathOf(note, ALICE);
    await token.block(preset.nullifierOf(note), ISSUER_SK);
    const before = await cells();

    await expectRejection(
      transferAs(BOB, 30n, note, path, ALICE_SK, freshSeed()),
      ERR.blocked,
    );
    await expectRejection(
      burnAs(30n, note, path, ALICE_SK, freshSeed()),
      ERR.blocked,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it.each([
    {
      circuit: 'transfer',
      spend: (path: MerkleTreePathEntry[]) =>
        transferAs(BOB, 30n, note, path, ALICE_SK, freshSeed()),
    },
    {
      circuit: 'burn',
      spend: (path: MerkleTreePathEntry[]) =>
        burnAs(30n, note, path, ALICE_SK, freshSeed()),
    },
  ])('should restore $circuit of the note on unblock', async ({ spend }) => {
    const nullifier = preset.nullifierOf(note);
    await token.block(nullifier, ISSUER_SK);
    await token.unblock(nullifier, ISSUER_SK);

    await spend(await token.pathOf(note, ALICE));

    expect(await isSpent(note)).toBe(true);
    expect((await listCells()).blocked).toStrictEqual([]);
  });

  it('should not stop another note of the same owner', async () => {
    const other = await issue(ALICE, 50n);
    await token.block(preset.nullifierOf(note), ISSUER_SK);

    const [, change] = await transferAs(
      BOB,
      20n,
      other,
      await token.pathOf(other, ALICE),
      ALICE_SK,
      freshSeed(),
    );
    await burnAs(
      30n,
      change,
      await token.pathOf(change, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(await isSpent(other)).toBe(true);
    expect(await isSpent(change)).toBe(true);
    expect(await isSpent(note)).toBe(false);
  });

  it('should report the blocked set through isBlocked', async () => {
    const nullifier = preset.nullifierOf(note);
    const member = async () =>
      (await token.getPublicState()).Token__blocked.member(
        blockedEntryOf(nullifier),
      );

    expect(await token.isBlocked(nullifier)).toBe(false);
    expect(await member()).toBe(false);
    await token.block(nullifier, ISSUER_SK);
    expect(await token.isBlocked(nullifier)).toBe(true);
    expect(await member()).toBe(true);
    await token.unblock(nullifier, ISSUER_SK);
    expect(await token.isBlocked(nullifier)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Revisions: the counter each issuer call advances
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: revisions', () => {
  let nullifier: Uint8Array;

  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
    nullifier = preset.nullifierOf(await issue(ALICE, 100n));
  });

  const blockState = async () => {
    const { blocked, blockRevisions } = await listCells();
    return { blocked, blockRevisions };
  };

  // `bump` moves each revision to 1. `deployAs` already moved the auditor
  // revision to 1.
  const REVISIONED: ReadonlyArray<{
    circuit: string;
    revision: () => Promise<bigint>;
    bump: () => Promise<unknown>;
    call: () => Promise<[]>;
  }> = [
    {
      circuit: 'block',
      revision: () => token.blockRevisionOf(nullifier),
      bump: () => token.block(nullifier, ISSUER_SK),
      call: () => token.block(nullifier, ISSUER_SK),
    },
    {
      circuit: 'unblock',
      revision: () => token.blockRevisionOf(nullifier),
      bump: () => token.block(nullifier, ISSUER_SK),
      call: () => token.unblock(nullifier, ISSUER_SK),
    },
    {
      circuit: 'addAuditor',
      revision: () => token.auditorRevision(),
      bump: async () => undefined,
      call: () => token.addAuditor(OTHER_KEY, ISSUER_SK),
    },
    {
      circuit: 'removeAuditor',
      revision: () => token.auditorRevision(),
      bump: async () => undefined,
      call: () => token.removeAuditor(AUDIT_KEY, ISSUER_SK),
    },
    {
      circuit: 'transferOwnership',
      revision: () => token.ownerRevision(),
      bump: () => token.transferOwnership(ISSUER, ISSUER_SK),
      call: () => token.transferOwnership(SUCCESSOR, ISSUER_SK),
    },
  ];

  it.each(REVISIONED)(
    'should bump the revision by one on $circuit',
    async ({ revision, bump, call }) => {
      await bump();
      expect(await revision()).toBe(1n);

      await call();

      expect(await revision()).toBe(2n);
    },
  );

  it('should move a nullifier with no revision yet to revision 1 on block', async () => {
    expect((await listCells()).blockRevisions).toStrictEqual([]);

    await token.block(nullifier, ISSUER_SK);

    expect(await blockState()).toStrictEqual({
      blocked: [blockedEntryOf(nullifier)],
      blockRevisions: [[hex(nullifier), 1n]],
    });
  });

  it('should keep the revision of a nullifier after unblock', async () => {
    await token.block(nullifier, ISSUER_SK);
    await token.unblock(nullifier, ISSUER_SK);

    expect(await blockState()).toStrictEqual({
      blocked: [],
      blockRevisions: [[hex(nullifier), 2n]],
    });
  });

  it('should keep a revision per nullifier', async () => {
    const other = preset.nullifierOf(await issue(BOB, 50n));

    await token.block(nullifier, ISSUER_SK);

    expect(await token.blockRevisionOf(nullifier)).toBe(1n);
    expect(await token.blockRevisionOf(other)).toBe(0n);
    await token.block(other, ISSUER_SK);
    expect(await token.blockRevisionOf(other)).toBe(1n);
    expect(await token.blockRevisionOf(nullifier)).toBe(1n);
  });

  it('should bump the revision when a blocked note is blocked again', async () => {
    await token.block(nullifier, ISSUER_SK);
    await token.block(nullifier, ISSUER_SK);

    expect(await blockState()).toStrictEqual({
      blocked: [blockedEntryOf(nullifier)],
      blockRevisions: [[hex(nullifier), 2n]],
    });
  });
});

// ---------------------------------------------------------------------------
// Abnormal callers of the issuer's list and block circuits
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: abnormal callers of allow, disallow, block and unblock', () => {
  const NULLIFIER = secretKey('NULLIFIER');

  /** Each issuer circuit, called on a deployment that lists alice and bob. */
  const GATED: ReadonlyArray<{
    circuit: string;
    call: (path: MerkleTreePathEntry[], sk: Uint8Array) => Promise<[]>;
    /** The live leaves after the issuer's call, from those before it. */
    after: (members: string[]) => string[];
    /** The blocked-set size after the issuer's call. */
    blocked: number;
    /** Seeds the state the issuer's call starts from. */
    setup?: () => Promise<[]>;
  }> = [
    {
      circuit: 'allow',
      call: (_, sk) => token.allow(CAROL, sk),
      after: (members) => [...members, hex(preset.leafOf(CAROL))].sort(),
      blocked: 0,
    },
    {
      circuit: 'disallow',
      call: (path, sk) => token.disallow(ALICE, path, sk),
      after: (members) =>
        members.filter((leaf) => leaf !== hex(preset.leafOf(ALICE))),
      blocked: 0,
    },
    {
      circuit: 'block',
      call: async (_, sk) => token.block(NULLIFIER, sk),
      after: (members) => members,
      blocked: 1,
    },
    {
      circuit: 'unblock',
      call: async (_, sk) => token.unblock(NULLIFIER, sk),
      after: (members) => members,
      blocked: 0,
      setup: async () => token.block(NULLIFIER, ISSUER_SK),
    },
  ];

  it.each(GATED)(
    'should run $circuit for the issuer',
    async ({ call, after, blocked, setup }) => {
      token = await deployAs(ISSUER_SK);
      await setup?.();
      const before = await listCells();

      await call(await token.allowPathOf(ALICE), ISSUER_SK);

      const state = await listCells();
      expect(state.members).toStrictEqual(after(before.members));
      expect(state.blocked).toHaveLength(blocked);
    },
  );

  it.each(
    GATED.flatMap((gated) => [
      { ...gated, label: 'another secret', sk: MALLORY_SK },
      { ...gated, label: "a holder's secret", sk: ALICE_SK },
    ]),
  )(
    'should not run $circuit for $label and leave the ledger unchanged',
    async ({ call, sk }) => {
      token = await deployAs(ISSUER_SK);
      const path = await token.allowPathOf(ALICE);
      const before = [await cells(), await listCells()];

      await expectRejection(call(path, sk), ERR.notOwner);
      expect([await cells(), await listCells()]).toStrictEqual(before);
    },
  );

  it.each(GATED)(
    'should not run $circuit before initialize',
    async ({ call }) => {
      token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
        secretKey: ISSUER_SK,
        inits: 0n,
      });

      await expectRejection(
        call(UNUSED_PATH, ISSUER_SK),
        ERR.ownableNotInitialized,
      );
    },
  );
});

// ---------------------------------------------------------------------------
// seize
// ---------------------------------------------------------------------------

/** The 32 bytes of the active arm. */
const bytesOf = (owner: Identifier): Uint8Array =>
  owner.is_left ? owner.left : owner.right.bytes;

/** Bytes 0 to 15 and 16 to 31 of the active arm, each read little-endian. */
const limbsOf = (owner: Identifier): { ownerLo: bigint; ownerHi: bigint } => {
  const littleEndian = (bytes: Uint8Array): bigint =>
    bytes.reduceRight((acc, byte) => (acc << 8n) | BigInt(byte), 0n);
  const bytes = bytesOf(owner);
  return {
    ownerLo: littleEndian(bytes.subarray(0, 16)),
    ownerHi: littleEndian(bytes.subarray(16, 32)),
  };
};

/** What `readAuditRecord` must return for `note` owned by `owner`. */
const openingOf = (note: Note, owner: Identifier) => ({
  value: note.value,
  nonce: note.nonce,
  ...limbsOf(owner),
});

describe('CustodialConfidentialNoteFungibleToken: seize', () => {
  let note: Note;

  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
    note = await issue(ALICE, 100n);
    await token.allow(CAROL, ISSUER_SK);
  });

  /** Seizes alice's `note` to `recoveryPk` as the issuer. */
  const seizeTo = async (
    recoveryPk: Identifier,
    recoveryAllowPath?: MerkleTreePathEntry[],
  ): Promise<Note> =>
    seizeAs(
      ALICE,
      recoveryPk,
      note,
      await token.pathOf(note, ALICE),
      ISSUER_SK,
      freshSeed(),
      AUDIT_KEY,
      ENC_PK,
      recoveryAllowPath,
    );

  it('should not seize to an unlisted recovery account and leave the ledger unchanged', async () => {
    const before = [await cells(), await listCells()];

    await expectRejection(
      seizeTo(preset.deriveIdentifier(NOTE_SALT, secretKey('DAVE'))),
      ERR.notAllowed,
    );
    expect([await cells(), await listCells()]).toStrictEqual(before);
    expect(await isSpent(note)).toBe(false);
  });

  it.each([
    { label: 'its earlier path', stale: true },
    { label: 'an all-zero path', stale: false },
  ])(
    'should not seize to a removed recovery account on $label and leave the ledger unchanged',
    async ({ stale }) => {
      const earlier = await token.allowPathOf(CAROL);
      await token.disallow(CAROL, earlier, ISSUER_SK);
      const before = [await cells(), await listCells()];

      await expectRejection(
        seizeTo(CAROL, stale ? earlier : undefined),
        ERR.notAllowed,
      );
      expect([await cells(), await listCells()]).toStrictEqual(before);
      expect(await isSpent(note)).toBe(false);
    },
  );

  it("should not seize with a path that proves another account's leaf", async () => {
    const before = [await cells(), await listCells()];

    await expectRejection(
      seizeTo(CAROL, await token.allowPathOf(BOB)),
      ERR.notAllowed,
    );
    expect([await cells(), await listCells()]).toStrictEqual(before);
    expect(await isSpent(note)).toBe(false);
  });

  it('should spend the note and mint its whole value to the recovery account', async () => {
    const seized = await seizeTo(CAROL);

    expect(seized.value).toBe(note.value);
    expect(await isSpent(note)).toBe(true);
    expect(await isCommitted(seized, CAROL)).toBe(true);
    expect(await isCommitted(seized, ALICE)).toBe(false);
    const state = await cells();
    expect(state.commitments).toBe(2n);
    expect(state.nullifiers).toBe(1n);
  });

  it('should add one audit record that opens to the new note', async () => {
    const before = await token.trailOf(AUDIT_KEY);
    const seized = await seizeTo(CAROL);
    const [newest, ...rest] = await token.trailOf(AUDIT_KEY);

    expect(rest).toStrictEqual(before);
    expect(await token.readAuditRecord(newest, AUDIT_SCALAR)).toStrictEqual(
      openingOf(seized, CAROL),
    );
  });

  it('should let the recovery account spend the seized note', async () => {
    const seized = await seizeTo(CAROL);

    const change = await burnAs(
      40n,
      seized,
      await token.pathOf(seized, CAROL),
      CAROL_SK,
      freshSeed(),
    );

    expect(change.value).toBe(60n);
    expect(await isSpent(seized)).toBe(true);
  });

  it('should not let the target spend the seized note', async () => {
    const path = await token.pathOf(note, ALICE);
    await seizeTo(CAROL);

    await expectRejection(
      burnAs(10n, note, path, ALICE_SK, freshSeed()),
      ERR.alreadySpent,
    );
  });

  it('should not seize a note twice', async () => {
    const path = await token.pathOf(note, ALICE);
    await seizeTo(CAROL);

    await expectRejection(
      seizeAs(ALICE, CAROL, note, path, ISSUER_SK, freshSeed()),
      ERR.alreadySpent,
    );
  });

  it.each([
    { label: 'another secret', sk: MALLORY_SK },
    { label: "a holder's secret", sk: ALICE_SK },
  ])(
    'should not seize for $label and leave the ledger unchanged',
    async ({ sk }) => {
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        seizeAs(ALICE, CAROL, note, path, sk, freshSeed()),
        ERR.notOwner,
      );
      expect(await cells()).toStrictEqual(before);
    },
  );

  it('should not seize to a contract recovery account', async () => {
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await expectRejection(
      seizeAs(ALICE, CONTRACT, note, path, ISSUER_SK, freshSeed()),
      ERR.contractRecipient,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should not seize to a listed contract recovery account', async () => {
    await token.allow(CONTRACT, ISSUER_SK);
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await expectRejection(
      seizeAs(ALICE, CONTRACT, note, path, ISSUER_SK, freshSeed()),
      ERR.contractRecipient,
    );
    expect(await cells()).toStrictEqual(before);
    expect(await isSpent(note)).toBe(false);
  });

  it.each(ZERO_RECIPIENTS)(
    'should not seize to $label and leave the note unspent',
    async ({ recipient }) => {
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        seizeAs(ALICE, recipient, note, path, ISSUER_SK, freshSeed()),
        ERR.invalidRecipient,
      );
      expect(await cells()).toStrictEqual(before);
      expect(await isSpent(note)).toBe(false);
    },
  );

  it('should commit a note seized to a non-canonical recovery key under the canonical key', async () => {
    const seized = await seizeTo(nonCanonical(CAROL));
    const [newest] = await token.trailOf(AUDIT_KEY);

    expect(await token.readAuditRecord(newest, AUDIT_SCALAR)).toStrictEqual(
      openingOf(seized, CAROL),
    );
    await burnAs(
      100n,
      seized,
      await token.pathOf(seized, CAROL),
      CAROL_SK,
      freshSeed(),
    );
    expect(await isSpent(seized)).toBe(true);
  });

  it('should seize under a non-canonical form of the target key', async () => {
    const path = await token.pathOf(note, ALICE);

    const seized = await seizeAs(
      nonCanonical(ALICE),
      CAROL,
      note,
      path,
      ISSUER_SK,
      freshSeed(),
    );

    expect(await isSpent(note)).toBe(true);
    expect(await isCommitted(seized, CAROL)).toBe(true);
  });

  it.each([
    { label: 'another key', target: BOB },
    {
      label: 'another key with data in the unused arm',
      target: nonCanonical(BOB),
    },
  ])(
    'should not seize a note under $label it is not committed to',
    async ({ target }) => {
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        seizeAs(target, CAROL, note, path, ISSUER_SK, freshSeed()),
        ERR.rootNotRecognized,
      );
      expect(await cells()).toStrictEqual(before);
    },
  );

  // Seizing does not unblock: the spent note's entry stays in the blocked set.
  it('should seize a blocked note and leave its blocklist entry', async () => {
    const nullifier = preset.nullifierOf(note);
    await token.block(nullifier, ISSUER_SK);

    const seized = await seizeTo(CAROL);

    expect(await isSpent(note)).toBe(true);
    expect((await listCells()).blocked).toStrictEqual([
      blockedEntryOf(nullifier),
    ]);
    expect(await token.isBlocked(preset.nullifierOf(seized))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// A contract recipient
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: a contract recipient', () => {
  const ALICE_TWIN = contractOf(ALICE.left);

  let note: Note;

  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
    note = await issue(ALICE, 100n);
    await token.allow(CONTRACT, ISSUER_SK);
  });

  /** Every cell, the list and blocklist cells, each delivery and each record. */
  const everything = async () => [
    await cells(),
    await listCells(),
    await token.deliveries(),
    await token.trailOf(AUDIT_KEY),
  ];

  /** Mints to `recipient`, or transfers 30 of alice's note to it. */
  const send = async (
    circuit: string,
    recipient: Identifier,
  ): Promise<Note> => {
    if (circuit === 'mint') {
      return issue(recipient, 10n);
    }
    const path = await token.pathOf(note, ALICE);
    return (
      await transferAs(recipient, 30n, note, path, ALICE_SK, freshSeed())
    )[0];
  };

  it.each(
    ['mint', 'transfer'].flatMap((circuit) => [
      {
        circuit,
        label: 'an unlisted contract',
        recipient: contractOf(secretKey('UNLISTED')),
      },
      { circuit, label: 'a listed contract', recipient: CONTRACT },
      {
        circuit,
        label: 'a listed contract with data in the unused arm',
        recipient: nonCanonical(CONTRACT),
      },
      {
        circuit,
        label: 'a contract whose address is a listed key',
        recipient: ALICE_TWIN,
      },
      { circuit, label: 'the zero contract', recipient: contractOf(ZERO) },
      {
        circuit,
        label: 'the zero contract with data in the unused arm',
        recipient: nonCanonical(contractOf(ZERO)),
      },
    ]),
  )(
    'should not $circuit to $label and leave the ledger unchanged',
    async ({ circuit, recipient }) => {
      const before = await everything();

      await expectRejection(send(circuit, recipient), ERR.contractRecipient);
      expect(await everything()).toStrictEqual(before);
      expect(await isSpent(note)).toBe(false);
    },
  );

  it('should allow and disallow a contract for the issuer', async () => {
    const before = await listCells();

    await token.disallow(
      CONTRACT,
      await token.allowPathOf(CONTRACT),
      ISSUER_SK,
    );

    expect((await listCells()).members).toStrictEqual(
      before.members.filter((leaf) => leaf !== hex(preset.leafOf(CONTRACT))),
    );
    await token.allow(CONTRACT, ISSUER_SK);
    expect((await listCells()).members).toStrictEqual(before.members);
  });
});

// ---------------------------------------------------------------------------
// Auditors
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: auditors', () => {
  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
  });

  const registry = async () => {
    const trails = (await token.getPublicState()).Token__auditTrails;
    return {
      size: trails.size(),
      audit: trails.member(AUDIT_KEY),
      other: trails.member(OTHER_KEY),
    };
  };

  it('should register an auditor for the issuer', async () => {
    await token.addAuditor(OTHER_KEY, ISSUER_SK);

    expect(await registry()).toStrictEqual({
      size: 2n,
      audit: true,
      other: true,
    });
    expect(await token.trailOf(OTHER_KEY)).toStrictEqual([]);
  });

  it('should remove an auditor and its records for the issuer', async () => {
    await issue(ALICE, 100n);
    await token.removeAuditor(AUDIT_KEY, ISSUER_SK);

    expect(await registry()).toStrictEqual({
      size: 0n,
      audit: false,
      other: false,
    });
  });

  it.each([
    {
      label: 'the identity point',
      key: ecMulGenerator(0n),
      err: ERR.identityKey,
    },
    { label: 'a registered key', key: AUDIT_KEY, err: ERR.alreadyRegistered },
  ])('should not register $label', async ({ key, err }) => {
    const before = await registry();

    await expectRejection(token.addAuditor(key, ISSUER_SK), err);
    expect(await registry()).toStrictEqual(before);
  });

  it.each(
    [
      {
        circuit: 'addAuditor',
        call: async (sk: Uint8Array) => token.addAuditor(OTHER_KEY, sk),
      },
      {
        circuit: 'removeAuditor',
        call: async (sk: Uint8Array) => token.removeAuditor(AUDIT_KEY, sk),
      },
    ].flatMap((gated) => [
      { ...gated, label: 'another secret', sk: MALLORY_SK },
      { ...gated, label: "a holder's secret", sk: ALICE_SK },
    ]),
  )(
    'should not run $circuit for $label and leave the ledger unchanged',
    async ({ call, sk }) => {
      await issue(ALICE, 100n);
      const before = [await cells(), await registry()];

      await expectRejection(call(sk), ERR.notOwner);
      expect([await cells(), await registry()]).toStrictEqual(before);
    },
  );

  it.each([
    {
      circuit: 'addAuditor',
      call: async () => token.addAuditor(OTHER_KEY, ISSUER_SK),
    },
    {
      circuit: 'removeAuditor',
      call: async () => token.removeAuditor(AUDIT_KEY, ISSUER_SK),
    },
  ])('should not run $circuit before initialize', async ({ call }) => {
    token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
      secretKey: ISSUER_SK,
      inits: 0n,
    });

    await expectRejection(call(), ERR.ownableNotInitialized);
  });
});

// ---------------------------------------------------------------------------
// Audit records
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: audit records', () => {
  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
  });

  /**
   * Runs `circuit` on a fresh note of alice's and returns the notes it created
   * with their owners, newest record first.
   */
  const run = async (circuit: string): Promise<[Note, Identifier][]> => {
    if (circuit === 'mint') {
      return [[await issue(ALICE, 100n), ALICE]];
    }
    const note = await issue(ALICE, 100n);
    const path = await token.pathOf(note, ALICE);
    switch (circuit) {
      case 'transfer': {
        const [out, change] = await transferAs(
          BOB,
          30n,
          note,
          path,
          ALICE_SK,
          freshSeed(),
        );
        return [
          [change, ALICE],
          [out, BOB],
        ];
      }
      case 'burn': {
        return [[await burnAs(30n, note, path, ALICE_SK, freshSeed()), ALICE]];
      }
      default:
        return [
          [await seizeAs(ALICE, BOB, note, path, ISSUER_SK, freshSeed()), BOB],
        ];
    }
  };

  it.each([
    { circuit: 'mint', added: 1 },
    { circuit: 'transfer', added: 2 },
    { circuit: 'burn', added: 1 },
    { circuit: 'seize', added: 1 },
  ])(
    'should add $added record per new note on $circuit, each opening under the auditor scalar',
    async ({ circuit, added }) => {
      // A mint opens every other case, so count from after it.
      const armed = circuit === 'mint' ? 0 : 1;
      const created = await run(circuit);
      const trail = await token.trailOf(AUDIT_KEY);

      expect(trail).toHaveLength(armed + added);
      expect(created).toHaveLength(added);
      const opened = await Promise.all(
        trail
          .slice(0, added)
          .map((record) => token.readAuditRecord(record, AUDIT_SCALAR)),
      );
      expect(opened).toStrictEqual(
        created.map(([note, owner]) => openingOf(note, owner)),
      );
    },
  );

  it('should record to the key the caller names when two are registered', async () => {
    await token.addAuditor(OTHER_KEY, ISSUER_SK);
    const note = await mintAs(
      ALICE,
      100n,
      ISSUER_SK,
      freshSeed(),
      undefined,
      OTHER_KEY,
    );
    const [record] = await token.trailOf(OTHER_KEY);

    expect(await token.trailOf(AUDIT_KEY)).toStrictEqual([]);
    expect(await token.readAuditRecord(record, OTHER_SCALAR)).toStrictEqual(
      openingOf(note, ALICE),
    );
  });

  it('should open a record to values outside the filter under another scalar', async () => {
    await issue(ALICE, 100n);
    const [record] = await token.trailOf(AUDIT_KEY);
    const wrong = await token.readAuditRecord(record, OTHER_SCALAR);

    expect(
      wrong.value < 1n << 128n &&
        wrong.ownerLo < 1n << 128n &&
        wrong.ownerHi < 1n << 128n,
    ).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Deliveries
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: deliveries', () => {
  const ALICE_EK = 1234567890123n;
  const BOB_EK = 9876543210987n;
  const CAROL_EK = 5647382910564n;
  const ALICE_ENC = ecMulGenerator(ALICE_EK);
  const BOB_ENC = ecMulGenerator(BOB_EK);
  const CAROL_ENC = ecMulGenerator(CAROL_EK);
  const IDENTITY = ecMulGenerator(0n);

  /** A wrong scalar's opening: the wallet's `value < 2^128` filter drops it. */
  const isFiltered = (opened: { value: bigint }): boolean =>
    opened.value >= 1n << 128n;

  let note: Note;

  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
    note = await mintAs(
      ALICE,
      100n,
      ISSUER_SK,
      freshSeed(),
      undefined,
      AUDIT_KEY,
      ALICE_ENC,
    );
  });

  /** Alice sends `value` of `note` to bob: bob's note to `BOB_ENC`, change to `ALICE_ENC`. */
  const sendToBob = async (value = 30n): Promise<[Note, Note]> => {
    const path = await token.pathOf(note, ALICE);
    return transferAs(
      BOB,
      value,
      note,
      path,
      ALICE_SK,
      freshSeed(),
      undefined,
      AUDIT_KEY,
      BOB_ENC,
      ALICE_ENC,
    );
  };

  /** Alice burns `value` of `note`, change to `ALICE_ENC`. */
  const burnFromAlice = async (value = 30n): Promise<Note> => {
    const path = await token.pathOf(note, ALICE);
    return burnAs(
      value,
      note,
      path,
      ALICE_SK,
      freshSeed(),
      AUDIT_KEY,
      ALICE_ENC,
    );
  };

  it("should add one entry on mint that opens to the note under the recipient's scalar", async () => {
    const entries = await token.deliveries();
    const opened = await token.readDelivery(entries[0], ALICE_EK);

    expect(entries).toHaveLength(1);
    expect(opened).toStrictEqual({ value: 100n, nonce: note.nonce });
    expect(await isCommitted(opened, ALICE)).toBe(true);
  });

  it('should add two entries on transfer, each opening to its owner note', async () => {
    const [out, change] = await sendToBob();
    const entries = await token.deliveries();
    const [changeEntry, outEntry] = entries;

    expect(entries).toHaveLength(3);
    expect(await token.readDelivery(outEntry, BOB_EK)).toStrictEqual({
      value: 30n,
      nonce: out.nonce,
    });
    expect(await token.readDelivery(changeEntry, ALICE_EK)).toStrictEqual({
      value: 70n,
      nonce: change.nonce,
    });
    expect(await isCommitted(out, BOB)).toBe(true);
    expect(await isCommitted(change, ALICE)).toBe(true);
  });

  it("should not open either transfer entry under the other owner's scalar", async () => {
    await sendToBob();
    const [changeEntry, outEntry] = await token.deliveries();

    expect(isFiltered(await token.readDelivery(outEntry, ALICE_EK))).toBe(true);
    expect(isFiltered(await token.readDelivery(changeEntry, BOB_EK))).toBe(
      true,
    );
  });

  it("should add one entry on burn that opens to the change under the caller's scalar", async () => {
    const change = await burnFromAlice();
    const entries = await token.deliveries();

    expect(entries).toHaveLength(2);
    expect(await token.readDelivery(entries[0], ALICE_EK)).toStrictEqual({
      value: 70n,
      nonce: change.nonce,
    });
    expect(await isCommitted(change, ALICE)).toBe(true);
  });

  it.each([
    { circuit: 'transfer', spend: async () => (await sendToBob(100n))[1] },
    { circuit: 'burn', spend: () => burnFromAlice(100n) },
  ])('should deliver a zero-value change on $circuit', async ({ spend }) => {
    const change = await spend();
    const [entry] = await token.deliveries();

    expect(change.value).toBe(0n);
    expect(await token.readDelivery(entry, ALICE_EK)).toStrictEqual({
      value: 0n,
      nonce: change.nonce,
    });
    expect(await isCommitted(change, ALICE)).toBe(true);
  });

  it('should add one entry on seize that opens to the new note under the recovery scalar', async () => {
    await token.allow(CAROL, ISSUER_SK);
    const seized = await seizeAs(
      ALICE,
      CAROL,
      note,
      await token.pathOf(note, ALICE),
      ISSUER_SK,
      freshSeed(),
      AUDIT_KEY,
      CAROL_ENC,
    );
    const entries = await token.deliveries();

    expect(entries).toHaveLength(2);
    expect(await token.readDelivery(entries[0], CAROL_EK)).toStrictEqual({
      value: 100n,
      nonce: seized.nonce,
    });
    expect(await isCommitted(seized, CAROL)).toBe(true);
    expect(isFiltered(await token.readDelivery(entries[0], ALICE_EK))).toBe(
      true,
    );
  });

  it.each([
    { label: "another holder's scalar", scalar: BOB_EK },
    { label: 'the auditor scalar', scalar: AUDIT_SCALAR },
  ])(
    'should open the mint entry to a value outside the filter under $label',
    async ({ scalar }) => {
      const [entry] = await token.deliveries();

      expect(isFiltered(await token.readDelivery(entry, scalar))).toBe(true);
    },
  );

  it.each([
    {
      label: 'a mint to an unlisted recipient',
      err: ERR.notAllowed,
      call: () =>
        mintAs(
          CAROL,
          10n,
          ISSUER_SK,
          freshSeed(),
          undefined,
          AUDIT_KEY,
          CAROL_ENC,
        ),
    },
    {
      label: 'a mint by a holder',
      err: ERR.notOwner,
      call: () => {
        return mintAs(
          BOB,
          10n,
          ALICE_SK,
          freshSeed(),
          undefined,
          AUDIT_KEY,
          BOB_ENC,
        );
      },
    },
    {
      label: 'a mint under a zero seed',
      err: ERR.zeroSeed,
      call: () => {
        return mintAs(BOB, 10n, ISSUER_SK, ZERO, undefined, AUDIT_KEY, BOB_ENC);
      },
    },
    {
      label: 'a mint to the identity key',
      err: ERR.identityEncPk,
      call: () =>
        mintAs(
          BOB,
          10n,
          ISSUER_SK,
          freshSeed(),
          undefined,
          AUDIT_KEY,
          IDENTITY,
        ),
    },
    {
      label: 'a transfer to an unlisted recipient',
      err: ERR.notAllowed,
      call: async () => {
        const path = await token.pathOf(note, ALICE);
        return transferAs(
          CAROL,
          30n,
          note,
          path,
          ALICE_SK,
          freshSeed(),
          undefined,
          AUDIT_KEY,
        );
      },
    },
    {
      label: 'a transfer of a blocked note',
      err: ERR.blocked,
      call: async () => {
        const path = await token.pathOf(note, ALICE);
        await token.block(preset.nullifierOf(note), ISSUER_SK);
        return transferAs(BOB, 30n, note, path, ALICE_SK, freshSeed());
      },
    },
    {
      label: 'a transfer by a holder who does not own the note',
      err: ERR.rootNotRecognized,
      call: async () => {
        const path = await token.pathOf(note, ALICE);
        return transferAs(ALICE, 30n, note, path, BOB_SK, freshSeed());
      },
    },
    {
      label: 'a transfer under a zero seed',
      err: ERR.zeroSeed,
      call: async () => {
        const path = await token.pathOf(note, ALICE);
        return transferAs(BOB, 30n, note, path, ALICE_SK, ZERO);
      },
    },
    {
      label: "a transfer to the recipient's identity key",
      err: ERR.identityEncPk,
      call: async () => {
        const path = await token.pathOf(note, ALICE);
        return transferAs(
          BOB,
          30n,
          note,
          path,
          ALICE_SK,
          freshSeed(),
          undefined,
          AUDIT_KEY,
          IDENTITY,
          ALICE_ENC,
        );
      },
    },
    {
      label: "a transfer to the caller's identity key",
      err: ERR.identityEncPk,
      call: async () => {
        const path = await token.pathOf(note, ALICE);
        return transferAs(
          BOB,
          30n,
          note,
          path,
          ALICE_SK,
          freshSeed(),
          undefined,
          AUDIT_KEY,
          BOB_ENC,
          IDENTITY,
        );
      },
    },
    {
      label: 'a burn of a blocked note',
      err: ERR.blocked,
      call: async () => {
        await token.block(preset.nullifierOf(note), ISSUER_SK);
        return burnFromAlice();
      },
    },
    {
      label: "a burn to the caller's identity key",
      err: ERR.identityEncPk,
      call: async () => {
        const path = await token.pathOf(note, ALICE);
        return burnAs(
          30n,
          note,
          path,
          ALICE_SK,
          freshSeed(),
          AUDIT_KEY,
          IDENTITY,
        );
      },
    },
    {
      label: 'a seize by a holder',
      err: ERR.notOwner,
      call: async () => {
        const path = await token.pathOf(note, ALICE);
        return seizeAs(
          ALICE,
          CAROL,
          note,
          path,
          ALICE_SK,
          freshSeed(),
          AUDIT_KEY,
          CAROL_ENC,
        );
      },
    },
    {
      label: 'a seize to an unlisted recovery account',
      err: ERR.notAllowed,
      call: async () =>
        seizeAs(
          ALICE,
          CAROL,
          note,
          await token.pathOf(note, ALICE),
          ISSUER_SK,
          freshSeed(),
          AUDIT_KEY,
          CAROL_ENC,
        ),
    },
    {
      label: 'a seize to the identity key',
      err: ERR.identityEncPk,
      call: async () =>
        seizeAs(
          ALICE,
          BOB,
          note,
          await token.pathOf(note, ALICE),
          ISSUER_SK,
          freshSeed(),
          AUDIT_KEY,
          IDENTITY,
        ),
    },
  ])(
    'should leave the deliveries unchanged on $label',
    async ({ call, err }) => {
      const before = await token.deliveries();
      const cellsBefore = await cells();

      await expectRejection(call(), err);
      expect(await token.deliveries()).toStrictEqual(before);
      expect(await cells()).toStrictEqual(cellsBefore);
    },
  );
});

// ---------------------------------------------------------------------------
// An unregistered audit key
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: an unregistered audit key', () => {
  let note: Note;

  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
    note = await issue(ALICE, 100n);
  });

  /** Each note-creating circuit, called by the party it needs. */
  const CIRCUITS: ReadonlyArray<{
    circuit: string;
    call: (
      path: MerkleTreePathEntry[],
      key: typeof AUDIT_KEY,
    ) => Promise<unknown>;
  }> = [
    {
      circuit: 'mint',
      call: (_, key) =>
        mintAs(BOB, 10n, ISSUER_SK, freshSeed(), undefined, key),
    },
    {
      circuit: 'transfer',
      call: (path, key) => {
        return transferAs(
          BOB,
          30n,
          note,
          path,
          ALICE_SK,
          freshSeed(),
          undefined,
          key,
        );
      },
    },
    {
      circuit: 'burn',
      call: (path, key) => {
        return burnAs(30n, note, path, ALICE_SK, freshSeed(), key);
      },
    },
    {
      circuit: 'seize',
      call: (path, key) =>
        seizeAs(ALICE, BOB, note, path, ISSUER_SK, freshSeed(), key),
    },
  ];

  it.each(
    CIRCUITS.flatMap((entry) => [
      { ...entry, label: 'a key never registered', removeAll: false },
      { ...entry, label: 'no key registered', removeAll: true },
    ]),
  )(
    'should not $circuit with $label and leave the ledger unchanged',
    async ({ call, removeAll }) => {
      const path = await token.pathOf(note, ALICE);
      if (removeAll) await token.removeAuditor(AUDIT_KEY, ISSUER_SK);
      const before = [await cells(), await listCells()];

      await expectRejection(
        call(path, removeAll ? AUDIT_KEY : OTHER_KEY),
        ERR.unknownAuditor,
      );
      expect([await cells(), await listCells()]).toStrictEqual(before);
    },
  );

  it('should not mint before the first auditor is added', async () => {
    token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
      secretKey: ISSUER_SK,
    });
    await token.allow(ALICE, ISSUER_SK);
    const before = await cells();

    await expectRejection(
      mintAs(ALICE, 100n, ISSUER_SK, freshSeed()),
      ERR.unknownAuditor,
    );
    expect(await cells()).toStrictEqual(before);
  });
});

// ---------------------------------------------------------------------------
// Pure views
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: pure views', () => {
  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
  });

  it('should commit to the leaf the tree holds', async () => {
    const note = await mintAs(ALICE, 100n, ISSUER_SK, freshSeed());
    const leaf = await token.commitOf(note, ALICE);

    expect(leaf).toStrictEqual(preset.commitOf(note, ALICE));
    expect(
      (await token.getPublicState()).Token__commitments.findPathForLeaf(leaf),
    ).toBeDefined();
  });

  it.each([
    { label: 'a key', pk: ALICE },
    { label: 'a contract address', pk: CONTRACT },
  ])(
    'should commit $label with data in its unused arm to the digest of its canonical form',
    async ({ pk }) => {
      const note: Note = { value: 100n, nonce: 7n };

      expect(await token.commitOf(note, nonCanonical(pk))).toStrictEqual(
        preset.commitOf(note, pk),
      );
    },
  );

  it('should nullify to the value a spend publishes', async () => {
    const note = await mintAs(ALICE, 100n, ISSUER_SK, freshSeed());
    const nullifier = await token.nullifierOf(note);

    await burnAs(
      100n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(nullifier).toStrictEqual(preset.nullifierOf(note));
    expect(
      (await token.getPublicState()).Token__nullifiers.member(nullifier),
    ).toBe(true);
  });

  it('should derive the same account through the simulator and off-chain', async () => {
    expect(await token.deriveIdentifier(NOTE_SALT, BOB_SK)).toStrictEqual(BOB);
  });

  it("should give the allowlist module's leaf, the one the tree holds", async () => {
    const leaf = await token.leafOf(ALICE);

    expect(leaf).toStrictEqual(allowlist.leafOf(ALICE));
    expect(
      (await token.getPublicState()).Token__allowed.findPathForLeaf(leaf),
    ).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Simulator wiring
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: simulator wiring', () => {
  it('should key a default deployment to a fresh secret', async () => {
    token = await CustodialConfidentialNoteFungibleTokenSimulator.create();
    const other =
      await CustodialConfidentialNoteFungibleTokenSimulator.create();
    const owner = await token.owner();

    expect(owner.is_left).toBe(true);
    expect(owner).not.toStrictEqual(await other.owner());
    await expectRejection(
      mintAs(ALICE, 1n, ISSUER_SK, freshSeed()),
      ERR.notOwner,
    );
  });
});
