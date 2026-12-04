import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { pureCircuits as preset } from '../../../../artifacts/token/presets/test/mocks/MockCustodialConfidentialNoteFungibleToken/contract/index.js';
import {
  CustodialConfidentialNoteFungibleTokenSimulator,
  type Identifier,
  type Note,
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
const ZERO = new Uint8Array(32);

const OTHER_SALT = secretKey('OTHER-SALT');

// Every deployment below uses `ISSUER_SALT` and `NOTE_SALT` unless it says
// otherwise. Issuer ids are accounts under the issuer salt, note keys
// accounts under the note salt.
const ISSUER = preset.deriveIdentifier(ISSUER_SALT, ISSUER_SK);
const SUCCESSOR = preset.deriveIdentifier(ISSUER_SALT, SUCCESSOR_SK);
const ALICE = preset.deriveIdentifier(NOTE_SALT, ALICE_SK);
const BOB = preset.deriveIdentifier(NOTE_SALT, BOB_SK);

const CONTRACT: Identifier = {
  is_left: false,
  left: ZERO,
  right: { bytes: secretKey('CONTRACT') },
};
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
    'CustodialConfidentialNoteFungibleToken: contract recipient',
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
  zeroSecretKey: 'AuthPrfPseudonym: zero secret key',
} as const;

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

const deployAs = (sk: Uint8Array) =>
  CustodialConfidentialNoteFungibleTokenSimulator.create({ secretKey: sk });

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
  };
};

/** Mints as the issuer. */
const issue = (recipientPk: Identifier, value: bigint): Promise<Note> =>
  token.mint(recipientPk, value, ISSUER_SK, freshSeed());

const isCommitted = async (note: Note, ownerPk: Identifier): Promise<boolean> =>
  (await token.getPublicState()).Token__commitments.findPathForLeaf(
    preset.commitOf(note, ownerPk),
  ) !== undefined;

const isSpent = async (note: Note): Promise<boolean> =>
  (await token.getPublicState()).Token__nullifiers.member(
    preset.nullifierOf(note),
  );

// ---------------------------------------------------------------------------
// initialize
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: initialize', () => {
  it('should store both salts and the issuer', async () => {
    token = await deployAs(ISSUER_SK);

    expect(await cells()).toStrictEqual({
      issuerSalt: hex(ISSUER_SALT),
      noteSalt: hex(NOTE_SALT),
      commitments: 0n,
      nullifiers: 0n,
      issuedNonces: 0n,
      initialized: true,
      owner: ISSUER,
    });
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
      token.transfer(BOB, 30n, NOTE, UNUSED_PATH, ALICE_SK, freshSeed()),
      ERR.notInitialized,
    );
  });

  it('should not burn', async () => {
    await expectRejection(
      token.burn(30n, NOTE, UNUSED_PATH, ALICE_SK, freshSeed()),
      ERR.notInitialized,
    );
  });

  it('should not mint, failing in the owner check', async () => {
    await expectRejection(
      token.mint(ALICE, 100n, ISSUER_SK, freshSeed()),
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

    await token.transfer(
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
    const note = await issue(wrongKey, 100n);

    await expectRejection(
      token.transfer(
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
      token.mint(ALICE, 100n, ISSUER_SK, freshSeed()),
      ERR.notOwner,
    );
  });

  it('should let the issuer mint under another issuer salt with its id derived under that salt', async () => {
    token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
      secretKey: ISSUER_SK,
      issuerSalt: OTHER_SALT,
    });

    expect(await token.owner()).toStrictEqual(
      preset.deriveIdentifier(OTHER_SALT, ISSUER_SK),
    );
    expect(await token.owner()).not.toStrictEqual(ISSUER);
    await expect(
      token.mint(ALICE, 100n, ISSUER_SK, freshSeed()),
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
    const note = await token.mint(ALICE, 100n, ISSUER_SK, freshSeed());

    expect(note.value).toBe(100n);
    expect(await isCommitted(note, ALICE)).toBe(true);
    expect(await isSpent(note)).toBe(false);
    const state = await cells();
    expect(state.commitments).toBe(1n);
    expect(state.issuedNonces).toBe(1n);
  });

  it('should not commit the note to any other key', async () => {
    const note = await token.mint(ALICE, 100n, ISSUER_SK, freshSeed());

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

      await expectRejection(token.mint(ALICE, 100n, sk, freshSeed()), error);
      expect(await cells()).toStrictEqual(before);
    },
  );

  // The gate consumes nothing; the core's issued-nonce set is what makes each
  // mint single-use.
  it('should mint twice in a row with one secret', async () => {
    const first = await token.mint(ALICE, 100n, ISSUER_SK, freshSeed());
    const second = await token.mint(ALICE, 100n, ISSUER_SK, freshSeed());

    expect(second.nonce).not.toBe(first.nonce);
    const state = await cells();
    expect(state.commitments).toBe(2n);
    expect(state.issuedNonces).toBe(2n);
  });

  it('should not mint to a contract recipient', async () => {
    const before = await cells();

    await expectRejection(
      token.mint(CONTRACT, 100n, ISSUER_SK, freshSeed()),
      ERR.contractRecipient,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should check the issuer before the recipient', async () => {
    await expectRejection(
      token.mint(CONTRACT, 100n, MALLORY_SK, freshSeed()),
      ERR.notOwner,
    );
  });

  it('should add one tag and one leaf, and no nullifier', async () => {
    const before = await cells();

    await token.mint(ALICE, 100n, ISSUER_SK, freshSeed());

    expect(await cells()).toStrictEqual({
      ...before,
      commitments: before.commitments + 1n,
      issuedNonces: before.issuedNonces + 1n,
    });
  });

  it('should let the owner spend a note minted to a non-canonical form of its key', async () => {
    const note = await token.mint(
      nonCanonical(ALICE),
      100n,
      ISSUER_SK,
      freshSeed(),
    );

    expect(await isCommitted(note, ALICE)).toBe(true);
    expect((await cells()).commitments).toBe(1n);
    await token.burn(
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
        token.mint(recipient, 100n, ISSUER_SK, freshSeed()),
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
    const [out, change] = await token.transfer(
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
    const [out] = await token.transfer(
      BOB,
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    const [back] = await token.transfer(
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
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        token.transfer(BOB, 30n, note, path, sk, freshSeed()),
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

  it('should not transfer to a contract recipient', async () => {
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await expectRejection(
      token.transfer(CONTRACT, 30n, note, path, ALICE_SK, freshSeed()),
      ERR.contractRecipient,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should let the recipient spend a note transferred to a non-canonical form of its key', async () => {
    const [out] = await token.transfer(
      nonCanonical(BOB),
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(await isCommitted(out, BOB)).toBe(true);
    await token.burn(
      30n,
      out,
      await token.pathOf(out, BOB),
      BOB_SK,
      freshSeed(),
    );
    expect(await isSpent(out)).toBe(true);
  });

  it.each(ZERO_RECIPIENTS)(
    'should not transfer to $label and leave the note unspent',
    async ({ recipient }) => {
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        token.transfer(recipient, 30n, note, path, ALICE_SK, freshSeed()),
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
        token.transfer(BOB, value, alter(note), path, ALICE_SK, freshSeed()),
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
      token.transfer(BOB, 101n, note, path, ALICE_SK, freshSeed()),
      ERR.insufficientValue,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should not transfer one note twice', async () => {
    await token.transfer(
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
      token.transfer(BOB, 30n, note, path, ALICE_SK, freshSeed()),
      ERR.alreadySpent,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should let the sender spend the change', async () => {
    const [, change] = await token.transfer(
      BOB,
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    await token.burn(
      70n,
      change,
      await token.pathOf(change, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(await isSpent(change)).toBe(true);
  });

  it('should leave a zero-value change note on a full-value transfer', async () => {
    const [out, change] = await token.transfer(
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

  it('should add one nullifier, two tags and two leaves', async () => {
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await token.transfer(BOB, 30n, note, path, ALICE_SK, freshSeed());

    expect(await cells()).toStrictEqual({
      ...before,
      commitments: before.commitments + 2n,
      nullifiers: before.nullifiers + 1n,
      issuedNonces: before.issuedNonces + 2n,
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
    const change = await token.burn(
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
      const path = await token.pathOf(note, ALICE);
      const before = await cells();

      await expectRejection(
        token.burn(30n, note, path, sk, freshSeed()),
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
        token.burn(value, alter(note), path, ALICE_SK, freshSeed()),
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
      token.burn(101n, note, path, ALICE_SK, freshSeed()),
      ERR.insufficientValue,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should not burn one note twice', async () => {
    await token.burn(
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await expectRejection(
      token.burn(30n, note, path, ALICE_SK, freshSeed()),
      ERR.alreadySpent,
    );
    expect(await cells()).toStrictEqual(before);
  });

  it('should let the owner spend the change', async () => {
    const change = await token.burn(
      30n,
      note,
      await token.pathOf(note, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    await token.transfer(
      BOB,
      70n,
      change,
      await token.pathOf(change, ALICE),
      ALICE_SK,
      freshSeed(),
    );

    expect(await isSpent(change)).toBe(true);
  });

  it('should add one nullifier, one tag and one leaf', async () => {
    const path = await token.pathOf(note, ALICE);
    const before = await cells();

    await token.burn(30n, note, path, ALICE_SK, freshSeed());

    expect(await cells()).toStrictEqual({
      ...before,
      commitments: before.commitments + 1n,
      nullifiers: before.nullifiers + 1n,
      issuedNonces: before.issuedNonces + 1n,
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
      call: (seed: Uint8Array) => token.mint(BOB, 100n, ISSUER_SK, seed),
    },
    {
      circuit: 'transfer',
      call: async (seed: Uint8Array) =>
        token.transfer(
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
        token.burn(30n, note, await token.pathOf(note, ALICE), ALICE_SK, seed),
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
    await token.mint(BOB, 100n, ISSUER_SK, SEED);
    const before = await cells();

    await expectRejection(
      token.mint(BOB, 100n, ISSUER_SK, SEED),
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

  it('should set the owner and nothing else', async () => {
    const before = await cells();

    await token.transferOwnership(SUCCESSOR, ISSUER_SK);

    expect(await cells()).toStrictEqual({ ...before, owner: SUCCESSOR });
    expect(await token.owner()).toStrictEqual(SUCCESSOR);
  });

  it('should move minting to the new issuer', async () => {
    await token.transferOwnership(SUCCESSOR, ISSUER_SK);

    await expectRejection(
      token.mint(ALICE, 100n, ISSUER_SK, freshSeed()),
      ERR.notOwner,
    );
    await expect(
      token.mint(ALICE, 100n, SUCCESSOR_SK, freshSeed()),
    ).resolves.toMatchObject({
      value: 100n,
    });
  });

  it('should let the new issuer hand the role back', async () => {
    await token.transferOwnership(SUCCESSOR, ISSUER_SK);
    await token.transferOwnership(ISSUER, SUCCESSOR_SK);

    expect(await token.owner()).toStrictEqual(ISSUER);
    await expectRejection(
      token.mint(ALICE, 100n, SUCCESSOR_SK, freshSeed()),
      ERR.notOwner,
    );
    await token.mint(ALICE, 100n, ISSUER_SK, freshSeed());
  });

  it('should keep the issuer when handed to the current id', async () => {
    const before = await cells();

    await token.transferOwnership(ISSUER, ISSUER_SK);

    expect(await cells()).toStrictEqual(before);
    await token.mint(ALICE, 100n, ISSUER_SK, freshSeed());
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

    await token.burn(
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
// Pure views
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken: pure views', () => {
  beforeEach(async () => {
    token = await deployAs(ISSUER_SK);
  });

  it('should commit to the leaf the tree holds', async () => {
    const note = await token.mint(ALICE, 100n, ISSUER_SK, freshSeed());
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
    const note = await token.mint(ALICE, 100n, ISSUER_SK, freshSeed());
    const nullifier = await token.nullifierOf(note);

    await token.burn(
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
      token.mint(ALICE, 1n, ISSUER_SK, freshSeed()),
      ERR.notOwner,
    );
  });
});
