import {
  CompactTypeBytes,
  CompactTypeVector,
  persistentHash,
} from '@midnight-ntwrk/compact-runtime';
import { beforeEach, describe, expect, it } from 'vitest';
import { ConfidentialFungibleTokenBlocklistSimulator } from '../fixtures/confidentialFungibleTokenBlocklist.js';

/**
 * Integration spec for the ConfidentialFungibleToken + Blocklist contract
 * (`_mocks/ConfidentialFungibleTokenBlocklist`).
 *
 * The wrapper gates `sweep` and `clearMemos` on the account id the token
 * module returns. The gate runs after the module call, so every rejection is
 * paired with an assertion that the caller's ledger entries did not change.
 */

const createTestKey = (label: string): Uint8Array => {
  const key = new Uint8Array(32);
  key.set(new TextEncoder().encode(label).slice(0, 32));
  return key;
};

const buildAccountIdHash = (sk: Uint8Array): Uint8Array => {
  const rt = new CompactTypeVector(1, new CompactTypeBytes(32));
  return persistentHash(rt, [sk]);
};

const makeUser = (label: string) => {
  const secretKey = createTestKey(`${label}_SK`);
  const encryptionKey = createTestKey(`${label}_EK`);
  const accountId = buildAccountIdHash(secretKey);
  return { secretKey, encryptionKey, accountId };
};

type User = ReturnType<typeof makeUser>;

const ALICE = makeUser('ALICE');
const BOB = makeUser('BOB');

const NAME = 'ConfidentialToken';
const SYMBOL = 'CT';
const DECIMALS = 6n;
const BLOCKED = 'Blocklist: account blocked';

let cft: ConfidentialFungibleTokenBlocklistSimulator;

describe('ConfidentialFungibleToken + Blocklist caller gate', () => {
  const actAs = (user: User) =>
    cft.privateState.switchIdentity(user.secretKey, user.encryptionKey);

  const memosOf = async (user: User) => [
    ...(await cft.getPublicState()).Token__memos.lookup(user.accountId),
  ];

  const creditEpochOf = async (user: User): Promise<bigint> =>
    (await cft.getPublicState()).Token__creditEpochs.lookup(
      user.accountId,
    ).read();

  const pendingOf = async (user: User) =>
    (await cft.getPublicState()).Token__pending.lookup(user.accountId);

  const balanceOf = async (user: User) =>
    (await cft.getPublicState()).Token__balances.lookup(user.accountId);

  const blockedAccounts = async () => [
    ...(await cft.getPublicState()).Blocklist__blocked,
  ];

  // Each user ends up registered with one memo and one credit in pending, so
  // both gated circuits pass every module check and only the gate can reject.
  beforeEach(async () => {
    cft = await ConfidentialFungibleTokenBlocklistSimulator.create(
      NAME,
      SYMBOL,
      DECIMALS,
    );
    for (const user of [ALICE, BOB]) {
      await actAs(user);
      await cft.register();
      await cft.mint(user.accountId, 10n);
    }
  });

  describe('clearMemos', () => {
    it('rejects a blocked caller and keeps their memo', async () => {
      const memos = await memosOf(ALICE);
      expect(memos).toHaveLength(1);
      await cft.block(ALICE.accountId);

      await actAs(ALICE);
      await expect(cft.clearMemos(await creditEpochOf(ALICE))).rejects.toThrow(
        BLOCKED,
      );

      expect(await memosOf(ALICE)).toStrictEqual(memos);
    });

    it('returns the caller id and empties the memo list of an unblocked caller', async () => {
      await actAs(ALICE);

      await expect(
        cft.clearMemos(await creditEpochOf(ALICE)),
      ).resolves.toStrictEqual(ALICE.accountId);

      expect(await memosOf(ALICE)).toStrictEqual([]);
    });

    it('gates on the caller, not on another blocked account', async () => {
      const bobMemos = await memosOf(BOB);
      expect(bobMemos).toHaveLength(1);
      await cft.block(BOB.accountId);
      expect(await blockedAccounts()).toStrictEqual([BOB.accountId]);

      await actAs(ALICE);
      await expect(
        cft.clearMemos(await creditEpochOf(ALICE)),
      ).resolves.toStrictEqual(ALICE.accountId);
      expect(await memosOf(ALICE)).toStrictEqual([]);

      await actAs(BOB);
      await expect(cft.clearMemos(await creditEpochOf(BOB))).rejects.toThrow(
        BLOCKED,
      );
      expect(await memosOf(BOB)).toStrictEqual(bobMemos);
    });

    it('accepts the caller again once unblocked', async () => {
      await cft.block(ALICE.accountId);
      await actAs(ALICE);
      await expect(cft.clearMemos(await creditEpochOf(ALICE))).rejects.toThrow(
        BLOCKED,
      );

      await cft.unblock(ALICE.accountId);
      expect(await cft.isBlocked(ALICE.accountId)).toBe(false);

      await expect(
        cft.clearMemos(await creditEpochOf(ALICE)),
      ).resolves.toStrictEqual(ALICE.accountId);
      expect(await memosOf(ALICE)).toStrictEqual([]);
    });
  });

  describe('sweep', () => {
    // Spendable is still the registration-time Enc(0), so a sweep that goes
    // through swaps the two ciphertexts: balance takes pending, pending resets.
    const expectSwept = async (
      user: User,
      before: { pending: unknown; balance: unknown },
    ) => {
      expect(before.pending).not.toStrictEqual(before.balance);
      expect(await balanceOf(user)).toStrictEqual(before.pending);
      expect(await pendingOf(user)).toStrictEqual(before.balance);
    };

    const snapshot = async (user: User) => ({
      pending: await pendingOf(user),
      balance: await balanceOf(user),
    });

    it('rejects a blocked caller and keeps their pending and balance', async () => {
      const before = await snapshot(ALICE);
      await cft.block(ALICE.accountId);

      await actAs(ALICE);
      await expect(cft.sweep()).rejects.toThrow(BLOCKED);

      expect(await snapshot(ALICE)).toStrictEqual(before);
    });

    it('returns the caller id and moves pending into balance for an unblocked caller', async () => {
      const before = await snapshot(ALICE);

      await actAs(ALICE);
      await expect(cft.sweep()).resolves.toStrictEqual(ALICE.accountId);

      await expectSwept(ALICE, before);
    });

    it('gates on the caller, not on another blocked account', async () => {
      const aliceBefore = await snapshot(ALICE);
      const bobBefore = await snapshot(BOB);
      await cft.block(BOB.accountId);
      expect(await blockedAccounts()).toStrictEqual([BOB.accountId]);

      await actAs(ALICE);
      await expect(cft.sweep()).resolves.toStrictEqual(ALICE.accountId);
      await expectSwept(ALICE, aliceBefore);

      await actAs(BOB);
      await expect(cft.sweep()).rejects.toThrow(BLOCKED);
      expect(await snapshot(BOB)).toStrictEqual(bobBefore);
    });

    it('accepts the caller again once unblocked', async () => {
      const before = await snapshot(ALICE);
      await cft.block(ALICE.accountId);
      await actAs(ALICE);
      await expect(cft.sweep()).rejects.toThrow(BLOCKED);

      await cft.unblock(ALICE.accountId);
      expect(await cft.isBlocked(ALICE.accountId)).toBe(false);

      await expect(cft.sweep()).resolves.toStrictEqual(ALICE.accountId);
      await expectSwept(ALICE, before);
    });
  });
});
