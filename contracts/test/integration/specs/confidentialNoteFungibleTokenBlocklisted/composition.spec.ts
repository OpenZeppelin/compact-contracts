import { randomBytes } from 'node:crypto';
import type { MerkleTreePathEntry } from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { pureCircuits as composed } from '../../../../artifacts/integration/ConfidentialNoteFungibleTokenBlocklisted/contract/index.js';
import { NOTE_SALT } from '../../../../src/token/presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';
import {
  ConfidentialNoteFungibleTokenBlocklistedSimulator,
  type Identifier,
  type Note,
} from '../../fixtures/confidentialNoteFungibleTokenBlocklisted.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A deterministic 32-byte value from a label; also Compact's `pad(32, label)`. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

const ERR = {
  blocked: 'ConfidentialNoteFungibleTokenBlocklisted: note blocked',
  rootNotRecognized: 'ConfidentialNoteFungibleToken: input root not recognized',
  spent: 'ConfidentialNoteFungibleToken: note already spent',
} as const;

const UNKNOWN_NF = bytes32('UNKNOWN-NULLIFIER');

const ZERO = new Uint8Array(32);

/** A fresh secret seed, the default for every seed argument. */
const freshSeed = (): Uint8Array => new Uint8Array(randomBytes(32));

/** The canonical `_blocked` entry of a nullifier: `left(nf)`, right arm zero. */
const blockedEntryOf = (nf: Uint8Array): Identifier => ({
  is_left: true,
  left: nf,
  right: { bytes: ZERO },
});

/** The nullifier a `_blocked` entry holds, as hex. Throws on a non-canonical entry. */
const nullifierIn = (entry: Identifier): string => {
  if (!entry.is_left || entry.right.bytes.some((byte) => byte !== 0)) {
    throw new Error(`not a canonical left entry: ${hex(entry.right.bytes)}`);
  }
  return hex(entry.left);
};

/** A set of 32-byte values, sorted, in a form `toStrictEqual` compares. */
const sortedHex = (set: Iterable<Uint8Array>): string[] =>
  [...set].map(hex).sort();

// ---------------------------------------------------------------------------
// Composed with the core
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenBlocklisted: composed with the core',
  () => {
    const ALICE_SK = bytes32('ALICE');
    const BOB_SK = bytes32('BOB');
    const RECOVERY_SK = bytes32('RECOVERY');
    const ALICE = composed.deriveIdentifier(NOTE_SALT, ALICE_SK);
    const BOB = composed.deriveIdentifier(NOTE_SALT, BOB_SK);
    const RECOVERY = composed.deriveIdentifier(NOTE_SALT, RECOVERY_SK);

    let token: ConfidentialNoteFungibleTokenBlocklistedSimulator;
    let note: Note;

    /** Every cell the mock publishes, in a form `toStrictEqual` compares. */
    const cells = async () => {
      const state = await token.getPublicState();
      return {
        commitments: state.Core__commitments.firstFree(),
        nullifiers: sortedHex(state.Core__nullifiers),
        issuedNonces: state.Core__issuedNonces.size(),
        blocked: [...state.Blocklist__blocked].map(nullifierIn).sort(),
      };
    };

    /** The secret the next spend authenticates with. */
    let secretKey: Uint8Array;

    const actAs = (sk: Uint8Array): void => {
      secretKey = sk;
    };

    const mint = (recipientPk: Identifier, value: bigint): Promise<Note> =>
      token.mint(recipientPk, value, freshSeed());

    /** Transfers as the acting secret, under a fresh seed. */
    const transfer = (
      recipientPk: Identifier,
      value: bigint,
      n: Note,
      path: MerkleTreePathEntry[],
    ): Promise<[Note, Note]> =>
      token.transfer(recipientPk, value, n, path, secretKey, freshSeed());

    /** Burns as the acting secret, under a fresh seed. */
    const burn = (
      value: bigint,
      n: Note,
      path: MerkleTreePathEntry[],
    ): Promise<Note> => token.burn(value, n, path, secretKey, freshSeed());

    const seizeAt = (
      targetPk: Identifier,
      recoveryPk: Identifier,
      n: Note,
      path: MerkleTreePathEntry[],
    ): Promise<Note> => token.seize(targetPk, recoveryPk, n, path, freshSeed());

    const isCommitted = async (
      n: Note,
      ownerPk: Identifier,
    ): Promise<boolean> =>
      (await token.getPublicState()).Core__commitments.findPathForLeaf(
        composed.commitOf(n, ownerPk),
      ) !== undefined;

    const isSpent = async (n: Note): Promise<boolean> =>
      (await token.getPublicState()).Core__nullifiers.member(
        composed.nullifierOf(n),
      );

    const isBlocked = async (n: Note): Promise<boolean> =>
      (await token.getPublicState()).Blocklist__blocked.member(
        blockedEntryOf(composed.nullifierOf(n)),
      );

    const blockNote = (n: Note): Promise<[]> =>
      token._block(composed.nullifierOf(n));

    const seize = async (
      n: Note,
      targetPk: Identifier = ALICE,
    ): Promise<Note> =>
      seizeAt(targetPk, RECOVERY, n, await token.pathOf(n, targetPk));

    beforeEach(async () => {
      token = await ConfidentialNoteFungibleTokenBlocklistedSimulator.create();
      note = await mint(ALICE, 100n);
      actAs(ALICE_SK);
    });

    describe('a blocked note', () => {
      beforeEach(async () => {
        await blockNote(note);
      });

      it('should hold against its owner and pass to the recovery key through seize', async () => {
        const path = await token.pathOf(note, ALICE);
        const before = await cells();

        await expectRejection(transfer(BOB, 30n, note, path), ERR.blocked);
        await expectRejection(burn(30n, note, path), ERR.blocked);
        expect(await cells()).toStrictEqual(before);

        const seized = await seizeAt(ALICE, RECOVERY, note, path);
        actAs(RECOVERY_SK);
        await burn(100n, seized, await token.pathOf(seized, RECOVERY));

        expect(await isSpent(note)).toBe(true);
        expect(await isSpent(seized)).toBe(true);
      });

      it('should not be transferred by its owner and leave the ledger unchanged', async () => {
        const path = await token.pathOf(note, ALICE);
        const before = await cells();

        await expectRejection(transfer(BOB, 30n, note, path), ERR.blocked);
        expect(await cells()).toStrictEqual(before);
      });

      it('should not be burned by its owner and leave the ledger unchanged', async () => {
        const path = await token.pathOf(note, ALICE);
        const before = await cells();

        await expectRejection(burn(30n, note, path), ERR.blocked);
        expect(await cells()).toStrictEqual(before);
      });

      // The block check runs before the core, so it decides even a spend the
      // core would also reject.
      it('should fail on the blocklist check before the value check', async () => {
        await expectRejection(
          burn(101n, note, await token.pathOf(note, ALICE)),
          ERR.blocked,
        );
      });

      it('should be seized into a note of its value for the recovery key', async () => {
        const before = await cells();

        const seized = await seize(note);

        expect(seized.value).toBe(note.value);
        expect(await isCommitted(seized, RECOVERY)).toBe(true);
        expect(await isCommitted(seized, ALICE)).toBe(false);
        expect(await isSpent(note)).toBe(true);
        expect(await cells()).toStrictEqual({
          ...before,
          commitments: before.commitments + 1n,
          nullifiers: [hex(composed.nullifierOf(note))],
          issuedNonces: before.issuedNonces + 1n,
        });
      });

      it('should let the recovery key holder spend the seized note', async () => {
        const seized = await seize(note);
        actAs(RECOVERY_SK);

        const [out, change] = await transfer(
          BOB,
          40n,
          seized,
          await token.pathOf(seized, RECOVERY),
        );

        expect(out.value).toBe(40n);
        expect(change.value).toBe(60n);
        expect(await isCommitted(out, BOB)).toBe(true);
        expect(await isSpent(seized)).toBe(true);
      });

      it('should not block the seized note', async () => {
        const seized = await seize(note);

        expect(await isBlocked(seized)).toBe(false);
        expect(await token.isBlocked(composed.nullifierOf(seized))).toBe(false);
      });

      it('should keep the nullifier of a seized note in the blocked set', async () => {
        await seize(note);

        expect(await isBlocked(note)).toBe(true);
        expect(await isSpent(note)).toBe(true);
      });

      it('should be spent by its owner after _unblock', async () => {
        await token._unblock(composed.nullifierOf(note));

        const [out, change] = await transfer(
          BOB,
          30n,
          note,
          await token.pathOf(note, ALICE),
        );

        expect(await isCommitted(out, BOB)).toBe(true);
        expect(await isCommitted(change, ALICE)).toBe(true);
        expect(await isSpent(note)).toBe(true);
      });

      it('should not block another note of the same owner', async () => {
        const other = await mint(ALICE, 50n);

        const change = await burn(20n, other, await token.pathOf(other, ALICE));

        expect(change.value).toBe(30n);
        expect(await isSpent(other)).toBe(true);
        expect(await isSpent(note)).toBe(false);
      });
    });

    describe('the nullifier', () => {
      it('should derive the nullifier from the nonce alone', () => {
        const nf = composed.nullifierOf(note);

        expect(
          composed.nullifierOf({ value: 5n, nonce: note.nonce }),
        ).toStrictEqual(nf);
        expect(
          composed.nullifierOf({ ...note, nonce: note.nonce + 1n }),
        ).not.toStrictEqual(nf);
      });

      // A `_block` and a check derived wrong in the same way pass every
      // behavioural case, so this pins the stored entry and both sides of the gate.
      it('should block a note under the left arm of its nullifier and stop only its owner', async () => {
        const nf = composed.nullifierOf(note);
        const path = await token.pathOf(note, ALICE);

        await token._block(nf);

        expect([
          ...(await token.getPublicState()).Blocklist__blocked,
        ]).toStrictEqual([blockedEntryOf(nf)]);
        await expectRejection(transfer(BOB, 30n, note, path), ERR.blocked);
        await expectRejection(burn(30n, note, path), ERR.blocked);
        const seized = await seizeAt(ALICE, RECOVERY, note, path);
        expect(await isCommitted(seized, RECOVERY)).toBe(true);
      });

      it('should not stop a spend when another value of the note is blocked', async () => {
        await token._block(composed.commitOf(note, ALICE));

        await burn(30n, note, await token.pathOf(note, ALICE));

        expect(await isSpent(note)).toBe(true);
      });

      it('should derive the nullifier a burn adds to the core', async () => {
        const nf = await token.nullifierOf(note);
        await burn(100n, note, await token.pathOf(note, ALICE));

        expect(nf).toStrictEqual(composed.nullifierOf(note));
        expect((await cells()).nullifiers).toStrictEqual([hex(nf)]);
      });

      it('should hold one value in the blocked set and the spent set after a seize', async () => {
        await blockNote(note);
        await seize(note);
        const state = await cells();

        expect(state.blocked).toStrictEqual(state.nullifiers);
      });

      it('should report the blocked state through isBlocked', async () => {
        const nf = composed.nullifierOf(note);
        expect(await token.isBlocked(nf)).toBe(false);

        await token._block(nf);

        expect(await token.isBlocked(nf)).toBe(true);
      });
    });

    describe('seize', () => {
      it('should conserve the value of an unblocked note', async () => {
        const seized = await seize(note);

        expect(seized.value).toBe(note.value);
        expect(await isCommitted(seized, RECOVERY)).toBe(true);
        expect(await isSpent(note)).toBe(true);
      });

      it('should not seize a spent note', async () => {
        const path = await token.pathOf(note, ALICE);
        await burn(100n, note, path);
        const before = await cells();

        await expectRejection(seizeAt(ALICE, RECOVERY, note, path), ERR.spent);
        expect(await cells()).toStrictEqual(before);
      });

      it('should not seize a note under a target it is not committed to', async () => {
        const path = await token.pathOf(note, ALICE);

        await expectRejection(
          seizeAt(BOB, RECOVERY, note, path),
          ERR.rootNotRecognized,
        );
      });
    });

    describe('spends of unblocked notes', () => {
      it('should not block the outputs of a transfer', async () => {
        const [out, change] = await transfer(
          BOB,
          30n,
          note,
          await token.pathOf(note, ALICE),
        );

        expect(await isBlocked(out)).toBe(false);
        expect(await isBlocked(change)).toBe(false);
        expect((await cells()).blocked).toStrictEqual([]);
      });

      it('should let a spend pass while another nullifier is blocked', async () => {
        await token._block(UNKNOWN_NF);

        await burn(10n, note, await token.pathOf(note, ALICE));

        expect(await isSpent(note)).toBe(true);
      });

      it('should accept blocking a spent note and change nothing else', async () => {
        await burn(100n, note, await token.pathOf(note, ALICE));
        const before = await cells();

        await blockNote(note);

        expect(await cells()).toStrictEqual({
          ...before,
          blocked: [hex(composed.nullifierOf(note))],
        });
      });

      it('should accept blocking an unknown nullifier and change nothing else', async () => {
        const before = await cells();

        await token._block(UNKNOWN_NF);

        expect(await cells()).toStrictEqual({
          ...before,
          blocked: [hex(UNKNOWN_NF)],
        });
      });
    });

    it('should find no commitment path for a note never minted', async () => {
      await expect(
        token.pathOf({ value: 1n, nonce: 1n }, ALICE),
      ).rejects.toThrow('pathOf: commitment not found in tree');
    });
  },
);
