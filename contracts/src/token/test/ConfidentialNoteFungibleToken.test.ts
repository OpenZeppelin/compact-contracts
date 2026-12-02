import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { ConfidentialNoteFungibleTokenUtilsSimulator } from '../utils/test/simulators/ConfidentialNoteFungibleTokenUtilsSimulator.js';
import {
  ALICE,
  BOB,
  CAROL,
  freshSeed,
  labelledSeed,
  pathFor,
  ZERO_PATH,
  ZERO_SEED,
} from './ConfidentialNoteFungibleTokenTestUtils.js';
import {
  ConfidentialNoteFungibleTokenSimulator,
  type Note,
} from './simulators/ConfidentialNoteFungibleTokenSimulator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FIXED_SEED = labelledSeed('FIXED-NONCE-SEED');
const ZERO_SEED_ERROR = 'ConfidentialNoteFungibleToken: zero seed';

let token: ConfidentialNoteFungibleTokenSimulator;
let utils: ConfidentialNoteFungibleTokenUtilsSimulator;

beforeAll(async () => {
  utils = await ConfidentialNoteFungibleTokenUtilsSimulator.create();
});

const commitOf = (note: Note, ownerPk: bigint): Promise<Uint8Array> =>
  utils.commitOfField(note, ownerPk);

const publicState = () => token.getPublicState();

/** Is `note` committed to `ownerPk` in the tree? */
const isCommitted = async (note: Note, ownerPk: bigint): Promise<boolean> =>
  (await publicState()).Core__commitments.findPathForLeaf(
    await commitOf(note, ownerPk),
  ) !== undefined;

/** Has `note` been spent (is its nullifier published)? */
const isSpent = async (note: Note): Promise<boolean> =>
  (await publicState()).Core__nullifiers.member(await utils.nullifierOf(note));

/** Has `note`'s nonce been reserved (is its issued tag published)? */
const isIssued = async (note: Note): Promise<boolean> =>
  (await publicState()).Core__issuedNonces.member(
    await utils.issuedTagOf(note),
  );

/** Number of leaves inserted so far. */
const commitmentCount = async (): Promise<bigint> =>
  (await publicState()).Core__commitments.firstFree();

/** Number of notes spent so far. */
const nullifierCount = async (): Promise<bigint> =>
  (await publicState()).Core__nullifiers.size();

/** Number of nonces reserved so far. */
const issuedCount = async (): Promise<bigint> =>
  (await publicState()).Core__issuedNonces.size();

const pathOf = async (note: Note, ownerPk: bigint) =>
  pathFor(await publicState(), commitOf, note, ownerPk);

const mint = (recipientPk: bigint, value: bigint, seed = freshSeed()) =>
  token._mint(recipientPk, value, seed);

/** `_burn` by `ownerPk`, with the note's own path. */
const burn = async (
  ownerPk: bigint,
  value: bigint,
  note: Note,
  seed = freshSeed(),
): Promise<Note> =>
  token._burn(ownerPk, value, note, await pathOf(note, ownerPk), seed);

/** `_transfer` by `ownerPk`, with the note's own path. */
const transfer = async (
  ownerPk: bigint,
  recipientPk: bigint,
  value: bigint,
  note: Note,
  seed = freshSeed(),
): Promise<[Note, Note]> =>
  token._transfer(
    ownerPk,
    recipientPk,
    value,
    note,
    await pathOf(note, ownerPk),
    seed,
  );

/** `_consumeNote` of a note owned by `ownerPk`, with its own path. */
const consume = async (note: Note, ownerPk: bigint): Promise<[]> =>
  token._consumeNote(note, ownerPk, await pathOf(note, ownerPk));

// ---------------------------------------------------------------------------
// Deployment baseline
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken: initial state', () => {
  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenSimulator.create();
  });

  it('should start with an empty commitment tree', async () => {
    const ledger = await publicState();
    expect(ledger.Core__commitments.firstFree()).toBe(0n);
    expect(ledger.Core__commitments.isFull()).toBe(false);
  });

  it('should start with an empty nullifier set', async () => {
    const ledger = await publicState();
    expect(ledger.Core__nullifiers.isEmpty()).toBe(true);
    expect(ledger.Core__nullifiers.size()).toBe(0n);
  });

  // The core holds no roles: value creation is available on a fresh
  // deployment, and the composing contract is what gates it.
  it('should mint on a fresh deployment', async () => {
    const note = await mint(ALICE, 100n);
    expect(await isCommitted(note, ALICE)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// _mint
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken: _mint', () => {
  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenSimulator.create();
  });

  it('should publish exactly one commitment and no nullifier', async () => {
    const note = await mint(ALICE, 100n);

    expect(await commitmentCount()).toBe(1n);
    expect(await nullifierCount()).toBe(0n);
    expect(await isCommitted(note, ALICE)).toBe(true);
    expect(await isSpent(note)).toBe(false);
  });

  it('should return the requested value with a non-zero nonce', async () => {
    const note = await mint(ALICE, 100n);

    expect(note.value).toBe(100n);
    expect(note.nonce).not.toBe(0n);
  });

  it('should not commit the note to any other owner', async () => {
    const note = await mint(ALICE, 100n);
    expect(await isCommitted(note, BOB)).toBe(false);
  });

  it('should derive a distinct nonce per mint', async () => {
    const first = await mint(ALICE, 100n);
    const second = await mint(ALICE, 100n);

    expect(second.nonce).not.toBe(first.nonce);
    expect(await commitmentCount()).toBe(2n);
  });

  it('should reserve the minted nonce', async () => {
    const note = await mint(ALICE, 100n);
    expect(await isIssued(note)).toBe(true);
  });

  // The mint nonce binds the recipient, so one seed serving two recipients
  // still yields two live notes.
  it('should derive distinct nonces for two recipients under a reused seed', async () => {
    const forAlice = await mint(ALICE, 100n, FIXED_SEED);
    const forBob = await mint(BOB, 100n, FIXED_SEED);

    expect(forBob.nonce).not.toBe(forAlice.nonce);

    await burn(ALICE, 100n, forAlice);
    await burn(BOB, 100n, forBob);

    expect(await isSpent(forAlice)).toBe(true);
    expect(await isSpent(forBob)).toBe(true);
  });

  it('should mint a zero-value note that is spendable padding', async () => {
    const note = await mint(ALICE, 0n);
    expect(note.value).toBe(0n);
    expect(await isCommitted(note, ALICE)).toBe(true);

    await burn(ALICE, 0n, note);
    expect(await isSpent(note)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Nonce hygiene
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken: nonce hygiene', () => {
  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenSimulator.create();
  });

  it('should derive unpredictable nonces from the default fresh randomness', async () => {
    const first = await mint(ALICE, 100n);
    const second = await mint(ALICE, 100n);

    expect(second.nonce).not.toBe(first.nonce);
    expect(await utils.nullifierOf(second)).not.toEqual(
      await utils.nullifierOf(first),
    );
  });

  // A reused seed re-derives the same nonce for one recipient, and two notes
  // sharing a nonce share a nullifier. The issued-nonce set turns that into a
  // failed transaction rather than a note that is born dead.
  it('should reject a second mint when a reused seed repeats the nonce', async () => {
    const first = await mint(ALICE, 100n, FIXED_SEED);

    await expect(mint(ALICE, 100n, FIXED_SEED)).rejects.toThrow(
      'ConfidentialNoteFungibleToken: nonce already issued',
    );

    expect(await commitmentCount()).toBe(1n);
    expect(await isCommitted(first, ALICE)).toBe(true);
    expect(await isSpent(first)).toBe(false);
  });

  it('should reject a zero seed on _mint and commit nothing', async () => {
    await expect(mint(ALICE, 100n, ZERO_SEED)).rejects.toThrow(ZERO_SEED_ERROR);
    expect(await commitmentCount()).toBe(0n);
    expect(await issuedCount()).toBe(0n);
  });

  it.each([
    {
      circuit: '_burn',
      call: (note: Note) => burn(ALICE, 30n, note, ZERO_SEED),
    },
    {
      circuit: '_transfer',
      call: (note: Note) => transfer(ALICE, BOB, 30n, note, ZERO_SEED),
    },
  ])(
    'should reject a zero seed on $circuit and leave the note unspent',
    async ({ call }) => {
      const note = await mint(ALICE, 100n);

      await expect(call(note)).rejects.toThrow(ZERO_SEED_ERROR);
      expect(await isSpent(note)).toBe(false);
      expect(await commitmentCount()).toBe(1n);
      expect(await issuedCount()).toBe(1n);
    },
  );
});

// ---------------------------------------------------------------------------
// _mintNote
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken: _mintNote', () => {
  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenSimulator.create();
  });

  it('should commit a caller-built note with a caller-chosen nonce', async () => {
    const note = { value: 42n, nonce: 12345n };
    await token._mintNote(note, ALICE);

    expect(await isCommitted(note, ALICE)).toBe(true);
    expect(await commitmentCount()).toBe(1n);
  });

  it('should commit distinct leaves for equal notes to distinct owners', async () => {
    const forAlice = { value: 100n, nonce: 111n };
    const forBob = { value: 100n, nonce: 222n };
    await token._mintNote(forAlice, ALICE);
    await token._mintNote(forBob, BOB);

    expect(await commitOf(forAlice, ALICE)).not.toEqual(
      await commitOf(forBob, BOB),
    );
    expect(await isCommitted(forAlice, ALICE)).toBe(true);
    expect(await isCommitted(forBob, BOB)).toBe(true);
  });

  it('should reserve the nonce of a caller-built note', async () => {
    const note = { value: 42n, nonce: 12345n };
    await token._mintNote(note, ALICE);

    expect(await isIssued(note)).toBe(true);
  });

  // The tree is append-only and does not deduplicate, so the issued-nonce set
  // is what stops a second note from being committed onto one nullifier.
  it('should reject the same note minted twice', async () => {
    const note = { value: 42n, nonce: 12345n };
    await token._mintNote(note, ALICE);

    await expect(token._mintNote(note, ALICE)).rejects.toThrow(
      'ConfidentialNoteFungibleToken: nonce already issued',
    );
    expect(await commitmentCount()).toBe(1n);
  });

  it('should leave the ledger untouched when the nonce is already issued', async () => {
    const note = { value: 42n, nonce: 12345n };
    await token._mintNote(note, ALICE);
    const commitments = await commitmentCount();
    const nullifiers = await nullifierCount();
    const issued = await issuedCount();

    await expect(token._mintNote(note, ALICE)).rejects.toThrow();

    expect(await commitmentCount()).toBe(commitments);
    expect(await nullifierCount()).toBe(nullifiers);
    expect(await issuedCount()).toBe(issued);
  });

  // The nonce alone is reserved, so a different owner or value does not free it.
  it('should let an earlier mint reserve a nonce another caller intended', async () => {
    const intended = { value: 100n, nonce: 7n };
    await token._mintNote({ value: 1n, nonce: 7n }, BOB);

    await expectRejection(
      token._mintNote(intended, ALICE),
      'ConfidentialNoteFungibleToken: nonce already issued',
    );
    expect(await isCommitted(intended, ALICE)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// commitOf
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken: commitOf', () => {
  it('should commit to value, nonce, and owner together', async () => {
    const note = { value: 100n, nonce: 7n };
    const commitment = await commitOf(note, ALICE);

    expect(await commitOf({ value: 101n, nonce: 7n }, ALICE)).not.toEqual(
      commitment,
    );
    expect(await commitOf({ value: 100n, nonce: 8n }, ALICE)).not.toEqual(
      commitment,
    );
    expect(await commitOf(note, BOB)).not.toEqual(commitment);
    expect(await commitOf({ value: 100n, nonce: 7n }, ALICE)).toEqual(
      commitment,
    );
  });
});

// ---------------------------------------------------------------------------
// _burn
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken: _burn', () => {
  let input: Note;

  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenSimulator.create();
    input = await mint(ALICE, 100n);
  });

  it('should spend the note and re-issue only the change', async () => {
    const change = await burn(ALICE, 30n, input);

    expect(change.value).toBe(70n);
    expect(await isCommitted(change, ALICE)).toBe(true);
    expect(await isSpent(input)).toBe(true);
    expect(await commitmentCount()).toBe(2n); // the mint plus the change
    expect(await nullifierCount()).toBe(1n);
  });

  it('should leave a zero-value change note when the whole note is burned', async () => {
    const change = await burn(ALICE, 100n, input);

    expect(change.value).toBe(0n);
    expect(await isCommitted(change, ALICE)).toBe(true);
  });

  it('should let the owner spend the change', async () => {
    const change = await burn(ALICE, 30n, input);

    const [out] = await transfer(ALICE, BOB, 70n, change);

    expect(out.value).toBe(70n);
    expect(await isCommitted(out, BOB)).toBe(true);
  });

  it('should not burn more than the note holds', async () => {
    await expect(burn(ALICE, 101n, input)).rejects.toThrow(
      'ConfidentialNoteFungibleToken: insufficient note value',
    );
  });

  it('should not burn the same note twice', async () => {
    await burn(ALICE, 30n, input);

    await expect(burn(ALICE, 30n, input)).rejects.toThrow(
      'ConfidentialNoteFungibleToken: note already spent',
    );
  });

  // A non-owner's key commits to a leaf the tree does not hold, so no path
  // exists for it.
  it('should not let anyone other than the owner burn', async () => {
    expect(await isCommitted(input, BOB)).toBe(false);

    await expectRejection(
      token._burn(BOB, 30n, input, ZERO_PATH, freshSeed()),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
    expect(await isSpent(input)).toBe(false);
  });

  it("should not let a non-owner burn with the owner's path", async () => {
    await expectRejection(
      token._burn(BOB, 30n, input, await pathOf(input, ALICE), freshSeed()),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
    expect(await isSpent(input)).toBe(false);
  });

  it('should not burn more than the note holds by inflating its value', async () => {
    await expectRejection(
      token._burn(
        ALICE,
        500n,
        { ...input, value: 1000n },
        await pathOf(input, ALICE),
        freshSeed(),
      ),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
    expect(await isSpent(input)).toBe(false);
    expect(await commitmentCount()).toBe(1n);
  });
});

// ---------------------------------------------------------------------------
// _consumeNote
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken: _consumeNote', () => {
  let input: Note;

  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenSimulator.create();
    input = await mint(ALICE, 100n);
  });

  it('should publish the nullifier and re-issue nothing', async () => {
    expect(await consume(input, ALICE)).toStrictEqual([]);

    expect(await isSpent(input)).toBe(true);
    expect(await nullifierCount()).toBe(1n);
    expect(await commitmentCount()).toBe(1n);
  });

  it('should not consume the same note twice', async () => {
    await consume(input, ALICE);

    await expect(consume(input, ALICE)).rejects.toThrow(
      'ConfidentialNoteFungibleToken: note already spent',
    );
  });

  it('should not consume a note whose commitment is not in the tree', async () => {
    const unknown = { value: 100n, nonce: 999n };
    expect(await isCommitted(unknown, ALICE)).toBe(false);

    await expectRejection(
      token._consumeNote(unknown, ALICE, ZERO_PATH),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
  });

  // The path is the real note's, so the circuit's rebuilt leaf is what refuses
  // the altered note.
  it('should not consume a note with an inflated value even with its real path', async () => {
    await expectRejection(
      token._consumeNote(
        { ...input, value: input.value + 1n },
        ALICE,
        await pathOf(input, ALICE),
      ),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
    expect(await isSpent(input)).toBe(false);
    expect(await nullifierCount()).toBe(0n);
  });

  it('should not consume a note with a changed nonce even with its real path', async () => {
    await expectRejection(
      token._consumeNote(
        { ...input, nonce: input.nonce + 1n },
        ALICE,
        await pathOf(input, ALICE),
      ),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
    expect(await isSpent(input)).toBe(false);
    expect(await nullifierCount()).toBe(0n);
  });

  it('should not consume a note under an owner pk it was not committed to', async () => {
    expect(await isCommitted(input, BOB)).toBe(false);

    await expectRejection(
      token._consumeNote(input, BOB, ZERO_PATH),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
  });

  it('should not consume a note under another owner pk even with its real path', async () => {
    await expectRejection(
      token._consumeNote(input, BOB, await pathOf(input, ALICE)),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
    expect(await isSpent(input)).toBe(false);
  });

  it('should consume a zero-value note', async () => {
    const padding = await mint(ALICE, 0n);

    expect(await consume(padding, ALICE)).toStrictEqual([]);
    expect(await isSpent(padding)).toBe(true);
  });

  // A proof is built against the tree the wallet last saw. Later inserts move
  // the root, and the historical root set is what keeps such a proof valid.
  it('should accept a proof against a stale root', async () => {
    const stalePath = await pathOf(input, ALICE);
    const staleRoot = (await publicState()).Core__commitments.root();

    await mint(CAROL, 5n); // moves the tree on
    expect((await publicState()).Core__commitments.root()).not.toStrictEqual(
      staleRoot,
    );

    expect(await token._consumeNote(input, ALICE, stalePath)).toStrictEqual([]);
    expect(await isSpent(input)).toBe(true);
  });

  it('should not accept a path whose leaf is not the input commitment', async () => {
    const other = await mint(ALICE, 7n);
    const otherPath = await pathOf(other, ALICE);

    await expect(token._consumeNote(input, ALICE, otherPath)).rejects.toThrow(
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
  });

  it('should not accept a path rooted in a tree this contract never had', async () => {
    const foreign = await ConfidentialNoteFungibleTokenSimulator.create();
    const foreignNote = await foreign._mint(ALICE, 100n, freshSeed());
    const foreignPath = await pathFor(
      await foreign.getPublicState(),
      commitOf,
      foreignNote,
      ALICE,
    );

    await expect(
      token._consumeNote(foreignNote, ALICE, foreignPath),
    ).rejects.toThrow(
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
  });
});

// ---------------------------------------------------------------------------
// nullifierOf
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken: nullifierOf', () => {
  // The design decision behind escrow-free clawback: the nullifier preimage is
  // the nonce alone, so every party that learns a nonce derives the same
  // nullifier and races the owner for the single spend.
  it('should derive the nullifier from the nonce alone, ignoring value and owner', async () => {
    const nullifier = await utils.nullifierOf({ value: 100n, nonce: 7n });

    expect(await utils.nullifierOf({ value: 999n, nonce: 7n })).toEqual(
      nullifier,
    );
    expect(await utils.nullifierOf({ value: 100n, nonce: 8n })).not.toEqual(
      nullifier,
    );
  });

  it('should not equate a commitment with a nullifier for the same note', async () => {
    const note = { value: 100n, nonce: 7n };
    expect(await commitOf(note, ALICE)).not.toEqual(
      await utils.nullifierOf(note),
    );
  });
});

// ---------------------------------------------------------------------------
// _transfer
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken: _transfer', () => {
  let input: Note;

  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenSimulator.create();
    input = await mint(ALICE, 100n);
  });

  it('should split the input into a recipient note and change, conserving value', async () => {
    const [out, change] = await transfer(ALICE, BOB, 30n, input);

    expect(out.value).toBe(30n);
    expect(change.value).toBe(70n);
    expect(out.value + change.value).toBe(input.value);
  });

  it('should commit the output to the recipient and the change to the sender', async () => {
    const [out, change] = await transfer(ALICE, BOB, 30n, input);

    expect(await isCommitted(out, BOB)).toBe(true);
    expect(await isCommitted(change, ALICE)).toBe(true);
    expect(await isCommitted(out, ALICE)).toBe(false);
    expect(await isCommitted(change, BOB)).toBe(false);
  });

  it('should publish one nullifier and two commitments', async () => {
    await transfer(ALICE, BOB, 30n, input);

    expect(await commitmentCount()).toBe(3n); // the mint plus two outputs
    expect(await nullifierCount()).toBe(1n);
    expect(await isSpent(input)).toBe(true);
  });

  it('should give the output and the change distinct nonces', async () => {
    const [out, change] = await transfer(ALICE, BOB, 30n, input);
    expect(out.nonce).not.toBe(change.nonce);
  });

  // Both nonces are derived from one seed here, so they must be separated by
  // their slot tag rather than by the randomness itself.
  it('should keep the output and change nonces distinct under a reused seed', async () => {
    const [out, change] = await transfer(ALICE, BOB, 30n, input, FIXED_SEED);

    expect(out.nonce).not.toBe(change.nonce);
  });

  it('should let the recipient spend what it received', async () => {
    const [out] = await transfer(ALICE, BOB, 30n, input);

    const [onward, bobChange] = await transfer(BOB, CAROL, 10n, out);

    expect(onward.value).toBe(10n);
    expect(bobChange.value).toBe(20n);
    expect(await isSpent(out)).toBe(true);
    expect(await isCommitted(onward, CAROL)).toBe(true);
  });

  it('should leave a zero-value change note when the whole note is sent', async () => {
    const [out, change] = await transfer(ALICE, BOB, 100n, input);

    expect(out.value).toBe(100n);
    expect(change.value).toBe(0n);
    expect(await isCommitted(change, ALICE)).toBe(true);
  });

  it('should send to the sender itself', async () => {
    const [out, change] = await transfer(ALICE, ALICE, 30n, input);

    expect(await isCommitted(out, ALICE)).toBe(true);
    expect(await isCommitted(change, ALICE)).toBe(true);
    expect(await nullifierCount()).toBe(1n);
  });

  it('should not send more than the note holds', async () => {
    await expect(transfer(ALICE, BOB, 101n, input)).rejects.toThrow(
      'ConfidentialNoteFungibleToken: insufficient note value',
    );
  });

  it('should not spend the same note twice', async () => {
    await transfer(ALICE, BOB, 30n, input);

    await expect(transfer(ALICE, BOB, 30n, input)).rejects.toThrow(
      'ConfidentialNoteFungibleToken: note already spent',
    );
  });

  it('should not spend a note that was never committed', async () => {
    const unknown = { value: 100n, nonce: 999n };
    expect(await isCommitted(unknown, ALICE)).toBe(false);

    await expectRejection(
      token._transfer(ALICE, BOB, 30n, unknown, ZERO_PATH, freshSeed()),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
  });

  // Ownership is enforced by the commitment: a non-owner's pk hashes to a leaf
  // that is not in the tree, so no membership proof exists.
  it('should not let anyone other than the owner spend', async () => {
    expect(await isCommitted(input, BOB)).toBe(false);

    await expectRejection(
      token._transfer(BOB, CAROL, 30n, input, ZERO_PATH, freshSeed()),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
    expect(await isSpent(input)).toBe(false);
  });

  it("should not let a non-owner spend with the owner's path", async () => {
    await expectRejection(
      token._transfer(
        BOB,
        CAROL,
        30n,
        input,
        await pathOf(input, ALICE),
        freshSeed(),
      ),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
    expect(await isSpent(input)).toBe(false);
  });

  it('should not send more than the note holds by inflating its value', async () => {
    await expectRejection(
      token._transfer(
        ALICE,
        BOB,
        500n,
        { ...input, value: 1000n },
        await pathOf(input, ALICE),
        freshSeed(),
      ),
      'ConfidentialNoteFungibleToken: input root not recognized',
    );
    expect(await isSpent(input)).toBe(false);
    expect(await commitmentCount()).toBe(1n);
  });

  it('should leave the ledger untouched when a transfer reverts', async () => {
    const before = await commitmentCount();

    await expect(transfer(ALICE, BOB, 101n, input)).rejects.toThrow();

    expect(await commitmentCount()).toBe(before);
    expect(await nullifierCount()).toBe(0n);
  });
});

// ---------------------------------------------------------------------------
// Value bounds
// ---------------------------------------------------------------------------

const UINT128_MAX = (1n << 128n) - 1n;

describe('ConfidentialNoteFungibleToken: value bounds', () => {
  let input: Note;

  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenSimulator.create();
    input = await mint(ALICE, UINT128_MAX);
  });

  it('should mint the maximum value', async () => {
    expect(input.value).toBe(UINT128_MAX);
    expect(await isCommitted(input, ALICE)).toBe(true);
  });

  it('should transfer the whole maximum value', async () => {
    const before = await commitmentCount();
    const [out, change] = await transfer(ALICE, BOB, UINT128_MAX, input);

    expect(out.value).toBe(UINT128_MAX);
    expect(change.value).toBe(0n);
    expect(await isCommitted(out, BOB)).toBe(true);
    expect(await isCommitted(change, ALICE)).toBe(true);
    expect(await isSpent(input)).toBe(true);
    expect(await commitmentCount()).toBe(before + 2n);
  });

  it('should burn the whole maximum value', async () => {
    const change = await burn(ALICE, UINT128_MAX, input);

    expect(change.value).toBe(0n);
    expect(await isCommitted(change, ALICE)).toBe(true);
    expect(await isSpent(input)).toBe(true);
  });
});
