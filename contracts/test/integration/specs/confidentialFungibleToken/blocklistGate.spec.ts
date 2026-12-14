import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  actAs,
  type ConfidentialFungibleTokenBlocklistSimulator,
  deployBlocklistCft,
} from '../../fixtures/confidentialFungibleTokenBlocklist.js';
import {
  ALICE,
  BOB,
  identityPoint,
  type TestUser,
} from '../../fixtures/confidentialFungibleTokenPublicSupply.js';

// ---------------------------------------------------------------------------
// blocklistGate: a composing contract gates `sweep` and `clearMemos` on the
// caller id the token module returns. The gate runs after the module call, so
// every rejection also asserts the module's ledger writes did not land.
// ---------------------------------------------------------------------------

const BLOCKED = 'Blocklist: account blocked';

let cft: ConfidentialFungibleTokenBlocklistSimulator;

const memosOf = async (user: TestUser) => [
  ...(await cft.getPublicState()).Token__memos.lookup(user.accountId),
];

// `clearMemos` takes the credit epoch the wallet read alongside its memos.
const epochOf = async (user: TestUser): Promise<bigint> =>
  (await cft.getPublicState()).Token__creditEpochs.lookup(
    user.accountId,
  ).read();

const poolsOf = async (user: TestUser) => {
  const ledger = await cft.getPublicState();
  return {
    pending: ledger.Token__pending.lookup(user.accountId),
    balance: ledger.Token__balances.lookup(user.accountId),
  };
};

const blockedAccounts = async () => [
  ...(await cft.getPublicState()).Blocklist__blocked,
];

// `Blocklist` stores the canonical key arm of an account id.
const keyAccount = (accountId: Uint8Array) => ({
  is_left: true,
  left: accountId,
  right: { bytes: new Uint8Array(32) },
});

describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken + Blocklist caller gate',
  () => {
    // Each user holds one memo and a funded pending pool, so a gated call is
    // otherwise valid and can only reject on the blocklist.
    beforeEach(async () => {
      cft = await deployBlocklistCft();
      for (const user of [ALICE, BOB]) {
        await actAs(cft, user);
        await cft.register();
        await cft.mint(user.accountId, 10n);
      }
    });

    describe('clearMemos', () => {
      it('rejects a blocked caller and keeps the memo list', async () => {
        await cft.block(ALICE.accountId);
        await actAs(cft, ALICE);
        const memosBefore = await memosOf(ALICE);
        expect(memosBefore).toHaveLength(1);

        await expect(cft.clearMemos(await epochOf(ALICE))).rejects.toThrow(
          BLOCKED,
        );

        expect(await memosOf(ALICE)).toStrictEqual(memosBefore);
      });

      it('returns the caller id and empties the memo list', async () => {
        await actAs(cft, ALICE);

        await expect(
          cft.clearMemos(await epochOf(ALICE)),
        ).resolves.toStrictEqual(ALICE.accountId);

        expect(await memosOf(ALICE)).toStrictEqual([]);
      });

      it('rejects only the blocked account', async () => {
        await cft.block(BOB.accountId);
        expect(await blockedAccounts()).toStrictEqual([
          keyAccount(BOB.accountId),
        ]);

        await actAs(cft, ALICE);
        await expect(
          cft.clearMemos(await epochOf(ALICE)),
        ).resolves.toStrictEqual(ALICE.accountId);
        expect(await memosOf(ALICE)).toStrictEqual([]);

        await actAs(cft, BOB);
        const bobMemosBefore = await memosOf(BOB);
        await expect(cft.clearMemos(await epochOf(BOB))).rejects.toThrow(
          BLOCKED,
        );
        expect(await memosOf(BOB)).toStrictEqual(bobMemosBefore);
      });

      it('accepts the caller again after unblock', async () => {
        await cft.block(ALICE.accountId);
        await actAs(cft, ALICE);
        const memosBefore = await memosOf(ALICE);
        await expect(cft.clearMemos(await epochOf(ALICE))).rejects.toThrow(
          BLOCKED,
        );
        expect(await memosOf(ALICE)).toStrictEqual(memosBefore);

        await cft.unblock(ALICE.accountId);
        expect(await cft.isBlocked(ALICE.accountId)).toBe(false);

        await expect(
          cft.clearMemos(await epochOf(ALICE)),
        ).resolves.toStrictEqual(ALICE.accountId);
        expect(await memosOf(ALICE)).toStrictEqual([]);
      });
    });

    describe('sweep', () => {
      const ENC_ZERO = { c1: identityPoint(), c2: identityPoint() };

      // The balance starts as Enc(0), so the swept balance is the old pending
      // ciphertext unchanged.
      const expectSwept = async (
        user: TestUser,
        before: Awaited<ReturnType<typeof poolsOf>>,
      ) => {
        expect(before.pending).not.toStrictEqual(ENC_ZERO);
        expect(await poolsOf(user)).toStrictEqual({
          pending: ENC_ZERO,
          balance: before.pending,
        });
      };

      it('rejects a blocked caller and leaves pending and balance unchanged', async () => {
        await cft.block(ALICE.accountId);
        await actAs(cft, ALICE);
        const before = await poolsOf(ALICE);

        await expect(cft.sweep()).rejects.toThrow(BLOCKED);

        expect(await poolsOf(ALICE)).toStrictEqual(before);
      });

      it('returns the caller id and moves pending into balance', async () => {
        await actAs(cft, ALICE);
        const before = await poolsOf(ALICE);

        await expect(cft.sweep()).resolves.toStrictEqual(ALICE.accountId);

        await expectSwept(ALICE, before);
      });

      it('rejects only the blocked account', async () => {
        await cft.block(BOB.accountId);
        expect(await blockedAccounts()).toStrictEqual([
          keyAccount(BOB.accountId),
        ]);

        await actAs(cft, ALICE);
        const aliceBefore = await poolsOf(ALICE);
        await expect(cft.sweep()).resolves.toStrictEqual(ALICE.accountId);
        await expectSwept(ALICE, aliceBefore);

        await actAs(cft, BOB);
        const bobBefore = await poolsOf(BOB);
        await expect(cft.sweep()).rejects.toThrow(BLOCKED);
        expect(await poolsOf(BOB)).toStrictEqual(bobBefore);
      });

      it('accepts the caller again after unblock', async () => {
        await cft.block(ALICE.accountId);
        await actAs(cft, ALICE);
        const before = await poolsOf(ALICE);
        await expect(cft.sweep()).rejects.toThrow(BLOCKED);
        expect(await poolsOf(ALICE)).toStrictEqual(before);

        await cft.unblock(ALICE.accountId);
        expect(await cft.isBlocked(ALICE.accountId)).toBe(false);

        await expect(cft.sweep()).resolves.toStrictEqual(ALICE.accountId);
        await expectSwept(ALICE, before);
      });
    });
  },
);
