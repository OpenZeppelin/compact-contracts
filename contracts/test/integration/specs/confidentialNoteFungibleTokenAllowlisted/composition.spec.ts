import { randomBytes } from 'node:crypto';
import type { MerkleTreePathEntry } from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { pureCircuits as composed } from '../../../../artifacts/integration/ConfidentialNoteFungibleTokenAllowlisted/contract/index.js';
import { NOTE_SALT } from '../../../../src/token/presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';
import {
  ConfidentialNoteFungibleTokenAllowlistedSimulator,
  type Identifier,
  type Note,
  slotOf,
} from '../../fixtures/confidentialNoteFungibleTokenAllowlisted.js';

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

const ZERO = new Uint8Array(32);

/** A fresh secret seed, as a wallet draws one per call. */
const freshSeed = (): Uint8Array => new Uint8Array(randomBytes(32));

/** A key-arm account. */
const keyAccount = (label: string): Identifier => ({
  is_left: true,
  left: bytes32(label),
  right: { bytes: ZERO },
});

/** A contract-arm account. */
const contractAccount = (label: string): Identifier => ({
  is_left: false,
  left: ZERO,
  right: { bytes: bytes32(label) },
});

/** `account` with data planted in its unused arm. */
const nonCanonical = (account: Identifier): Identifier =>
  account.is_left
    ? { ...account, right: { bytes: bytes32('JUNK') } }
    : { ...account, left: bytes32('JUNK') };

const ERR = {
  notAllowed: 'AllowlistPrivate: account not allowed',
  spent: 'ConfidentialNoteFungibleToken: note already spent',
} as const;

/** Any 32 entries: no live leaf has this path. */
const ZERO_PATH: MerkleTreePathEntry[] = Array.from({ length: 32 }, () => ({
  sibling: { field: 0n },
  goes_left: false,
}));

// ---------------------------------------------------------------------------
// leafOf
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAllowlisted: leafOf',
  () => {
    it('should agree between the standalone and the composed mock', async () => {
      // Live builds only the integration slice, which has no standalone mock.
      const { pureCircuits: allowlist } = await import(
        '../../../../artifacts/security/test/mocks/MockAllowlistPrivate/contract/index.js'
      );
      for (const account of [keyAccount('A'), contractAccount('A')]) {
        expect(composed.leafOf(account)).toStrictEqual(
          allowlist.leafOf(account),
        );
      }
    });
  },
);

// ---------------------------------------------------------------------------
// Composed with the core
// ---------------------------------------------------------------------------

/**
 * Every check fails with the same message, so each rejection below is paired
 * with the call that passes once the one input under test is corrected.
 */
describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAllowlisted: composed with the core',
  () => {
    const ALICE_SK = bytes32('ALICE');
    const BOB_SK = bytes32('BOB');
    const CAROL_SK = bytes32('CAROL');
    const MALLORY_SK = bytes32('MALLORY');
    const ALICE = composed.deriveIdentifier(NOTE_SALT, ALICE_SK);
    const BOB = composed.deriveIdentifier(NOTE_SALT, BOB_SK);
    const CAROL = composed.deriveIdentifier(NOTE_SALT, CAROL_SK);
    const MALLORY = composed.deriveIdentifier(NOTE_SALT, MALLORY_SK);

    let token: ConfidentialNoteFungibleTokenAllowlistedSimulator;
    let note: Note;

    /** The secret the next spend authenticates with. */
    let actingSk: Uint8Array;

    const actAs = (sk: Uint8Array): void => {
      actingSk = sk;
    };

    /** Mints with a fresh seed. */
    const mint = (
      recipientPk: Identifier,
      value: bigint,
      recipientAllowPath: MerkleTreePathEntry[],
    ): Promise<Note> =>
      token.mint(recipientPk, value, recipientAllowPath, freshSeed());

    /** Transfers as the acting secret with a fresh seed. */
    const transfer = (
      recipientPk: Identifier,
      value: bigint,
      n: Note,
      path: MerkleTreePathEntry[],
      spenderAllowPath: MerkleTreePathEntry[],
      recipientAllowPath: MerkleTreePathEntry[],
    ): Promise<[Note, Note]> =>
      token.transfer(
        recipientPk,
        value,
        n,
        path,
        spenderAllowPath,
        recipientAllowPath,
        actingSk,
        freshSeed(),
      );

    /** Burns as the acting secret with a fresh seed. */
    const burn = (
      value: bigint,
      n: Note,
      path: MerkleTreePathEntry[],
      spenderAllowPath: MerkleTreePathEntry[],
    ): Promise<Note> =>
      token.burn(value, n, path, spenderAllowPath, actingSk, freshSeed());

    /** Every cell the mock publishes, in a form `toStrictEqual` compares. */
    const state = async () => {
      const s = await token.getPublicState();
      return {
        commitments: s.Core__commitments.firstFree(),
        nullifiers: s.Core__nullifiers.size(),
        issuedNonces: s.Core__issuedNonces.size(),
        allowRoot: s.AllowlistPrivate__allowed.root(),
        allowFirstFree: s.AllowlistPrivate__allowed.firstFree(),
        members: [...s.AllowlistPrivate__members].map(hex).sort(),
      };
    };

    const isCommitted = async (
      n: Note,
      ownerPk: Identifier,
    ): Promise<boolean> =>
      (await token.getPublicState()).Core__commitments.findPathForLeaf(
        composed.commitOf(n, ownerPk),
      ) !== undefined;

    /** Asserts `call` fails the allowlist and leaves the ledger as it was. */
    const expectNotAllowed = async (call: () => Promise<unknown>) => {
      const before = await state();
      await expectRejection(call(), ERR.notAllowed);
      expect(await state()).toStrictEqual(before);
    };

    beforeEach(async () => {
      token = await ConfidentialNoteFungibleTokenAllowlistedSimulator.create();
      for (const account of [ALICE, BOB, CAROL]) {
        await token._allow(account);
      }
      note = await mint(ALICE, 100n, await token.allowPathOf(ALICE));
      actAs(ALICE_SK);
    });

    describe('mint', () => {
      it('should mint to a listed recipient', async () => {
        expect(note.value).toBe(100n);
        expect(await isCommitted(note, ALICE)).toBe(true);
      });

      it.each([
        { label: 'a zero path', path: async () => ZERO_PATH },
        { label: "a member's path", path: () => token.allowPathOf(BOB) },
      ])('should not mint to a non-member with $label', async ({ path }) => {
        const allowPath = await path();
        await expectNotAllowed(() => mint(MALLORY, 10n, allowPath));
      });

      it('should let the recipient spend a note minted to a non-canonical form of its key', async () => {
        const minted = await mint(
          nonCanonical(BOB),
          40n,
          await token.allowPathOf(BOB),
        );

        expect(await isCommitted(minted, BOB)).toBe(true);
        actAs(BOB_SK);
        const change = await burn(
          40n,
          minted,
          await token.pathOf(minted, BOB),
          await token.allowPathOf(BOB),
        );
        expect(change.value).toBe(0n);
      });

      it('should find no commitment path for a note never minted', async () => {
        await expect(
          token.pathOf({ value: 1n, nonce: 1n }, ALICE),
        ).rejects.toThrow('pathOf: commitment not found in tree');
      });
    });

    describe('transfer', () => {
      it('should move value between two members', async () => {
        const [out, change] = await transfer(
          BOB,
          30n,
          note,
          await token.pathOf(note, ALICE),
          await token.allowPathOf(ALICE),
          await token.allowPathOf(BOB),
        );

        expect(out.value).toBe(30n);
        expect(change.value).toBe(70n);
        expect(await isCommitted(out, BOB)).toBe(true);
        expect(await isCommitted(change, ALICE)).toBe(true);
      });

      it('should let the recipient spend a note transferred to a non-canonical form of its key', async () => {
        const [out] = await transfer(
          nonCanonical(BOB),
          30n,
          note,
          await token.pathOf(note, ALICE),
          await token.allowPathOf(ALICE),
          await token.allowPathOf(BOB),
        );

        expect(await isCommitted(out, BOB)).toBe(true);
        actAs(BOB_SK);
        const change = await burn(
          30n,
          out,
          await token.pathOf(out, BOB),
          await token.allowPathOf(BOB),
        );
        expect(change.value).toBe(0n);
      });

      it.each([
        { label: 'a zero path', path: async () => ZERO_PATH },
        { label: "a member's path", path: () => token.allowPathOf(BOB) },
      ])(
        'should not transfer to a non-member with $label',
        async ({ path }) => {
          const notePath = await token.pathOf(note, ALICE);
          const spenderPath = await token.allowPathOf(ALICE);
          const recipientPath = await path();

          await expectNotAllowed(() =>
            transfer(MALLORY, 30n, note, notePath, spenderPath, recipientPath),
          );
          await transfer(
            BOB,
            30n,
            note,
            notePath,
            spenderPath,
            await token.allowPathOf(BOB),
          );
        },
      );

      // Only the acting secret differs from the passing call, so the spender
      // check is the one that fired.
      it("should not let a non-member spend with a member's path", async () => {
        const notePath = await token.pathOf(note, ALICE);
        const alicePath = await token.allowPathOf(ALICE);
        const bobPath = await token.allowPathOf(BOB);
        actAs(MALLORY_SK);

        await expectNotAllowed(() =>
          transfer(BOB, 30n, note, notePath, alicePath, bobPath),
        );
        actAs(ALICE_SK);
        await transfer(BOB, 30n, note, notePath, alicePath, bobPath);
      });

      it("should not let a member spend with another member's path", async () => {
        const notePath = await token.pathOf(note, ALICE);
        const bobPath = await token.allowPathOf(BOB);

        await expectNotAllowed(() =>
          transfer(BOB, 30n, note, notePath, bobPath, bobPath),
        );
        await transfer(
          BOB,
          30n,
          note,
          notePath,
          await token.allowPathOf(ALICE),
          bobPath,
        );
      });

      it('should not spend one note twice', async () => {
        const notePath = await token.pathOf(note, ALICE);
        const alicePath = await token.allowPathOf(ALICE);
        const bobPath = await token.allowPathOf(BOB);
        await transfer(BOB, 30n, note, notePath, alicePath, bobPath);
        const before = await state();

        await expectRejection(
          transfer(BOB, 30n, note, notePath, alicePath, bobPath),
          ERR.spent,
        );
        await expectRejection(burn(30n, note, notePath, alicePath), ERR.spent);
        expect(await state()).toStrictEqual(before);
      });
    });

    describe('burn', () => {
      it('should burn for a listed spender', async () => {
        const change = await burn(
          30n,
          note,
          await token.pathOf(note, ALICE),
          await token.allowPathOf(ALICE),
        );

        expect(change.value).toBe(70n);
        expect(await isCommitted(change, ALICE)).toBe(true);
      });

      it("should not burn with another member's path", async () => {
        const notePath = await token.pathOf(note, ALICE);
        const bobPath = await token.allowPathOf(BOB);

        await expectNotAllowed(() => burn(30n, note, notePath, bobPath));
        await burn(30n, note, notePath, await token.allowPathOf(ALICE));
      });
    });

    describe('after a removal', () => {
      let carolNote: Note;
      let stale: Record<'alice' | 'bob' | 'carol', MerkleTreePathEntry[]>;

      beforeEach(async () => {
        carolNote = await mint(CAROL, 50n, await token.allowPathOf(CAROL));
        stale = {
          alice: await token.allowPathOf(ALICE),
          bob: await token.allowPathOf(BOB),
          carol: await token.allowPathOf(CAROL),
        };
        await token._disallow(CAROL, stale.carol);
      });

      it('should leave the removed member no path', async () => {
        await expect(token.allowPathOf(CAROL)).rejects.toThrow(
          'allowPathOf: leaf not found in tree',
        );
      });

      /**
       * Carol's two candidate paths: the one she held before her removal, and
       * the current tree's path for her old slot (index 2).
       */
      const carolPaths = async (): Promise<MerkleTreePathEntry[][]> => {
        const atSlot = (
          await token.getPublicState()
        ).AllowlistPrivate__allowed.pathForLeaf(
          2n,
          composed.leafOf(CAROL),
        ).path;
        expect(slotOf(atSlot)).toBe(2n);
        return [stale.carol, atSlot];
      };

      it('should not let the removed member spend', async () => {
        const notePath = await token.pathOf(carolNote, CAROL);
        const alicePath = await token.allowPathOf(ALICE);
        actAs(CAROL_SK);

        for (const carolPath of await carolPaths()) {
          await expectNotAllowed(() =>
            transfer(ALICE, 10n, carolNote, notePath, carolPath, alicePath),
          );
          await expectNotAllowed(() =>
            burn(10n, carolNote, notePath, carolPath),
          );
        }
      });

      it('should not let the removed member receive', async () => {
        const notePath = await token.pathOf(note, ALICE);
        const alicePath = await token.allowPathOf(ALICE);

        for (const carolPath of await carolPaths()) {
          await expectNotAllowed(() => mint(CAROL, 10n, carolPath));
          await expectNotAllowed(() =>
            transfer(CAROL, 10n, note, notePath, alicePath, carolPath),
          );
        }
      });

      it('should fail the other members on their earlier paths', async () => {
        const notePath = await token.pathOf(note, ALICE);

        await expectNotAllowed(() =>
          transfer(BOB, 10n, note, notePath, stale.alice, stale.bob),
        );
        await expectNotAllowed(() => mint(BOB, 10n, stale.bob));
      });

      it('should let the other members go on with fresh paths', async () => {
        const [out] = await transfer(
          BOB,
          10n,
          note,
          await token.pathOf(note, ALICE),
          await token.allowPathOf(ALICE),
          await token.allowPathOf(BOB),
        );
        actAs(BOB_SK);
        const change = await burn(
          10n,
          out,
          await token.pathOf(out, BOB),
          await token.allowPathOf(BOB),
        );

        expect(change.value).toBe(0n);
        await mint(ALICE, 5n, await token.allowPathOf(ALICE));
      });
    });
  },
);
