import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { toHexPadded } from '#test-utils/fixtures/address.js';
import {
  bytesToHex,
  zswapDelta,
  zswapSnapshot,
} from '#test-utils/fixtures/zswap.js';
import { ShieldedTreasuryMintToSelfSimulator } from '../fixtures/shieldedTreasuryMintToSelf.js';

/**
 * Integration spec for #1112: a contract mints its own token to itself with
 * `NativeShieldedToken._mintToSelf` and records the coin in
 * `ShieldedTreasury` in the same transaction.
 *
 * `mintShieldedToken` already claims a self-addressed coin, so the treasury
 * must record it without a second `receiveShielded`. A second claim emits a
 * duplicate Zswap output for the same commitment, which the node rejects
 * (#970).
 *
 * Dry-only: the assertions read the dry simulator's Zswap local state, which
 * the live backend does not keep.
 */

const b32 = (label: string): Uint8Array => {
  const u = new Uint8Array(32);
  u.set(new TextEncoder().encode(label).slice(0, 32));
  return u;
};

const DOMAIN = b32('domain-A');
const AMOUNT = 1_000n;

// Non-zero dry deploy address: `_mintToSelf` rejects the zero default.
const SELF_ADDRESS = toHexPadded('SELF');

type Coin = { nonce: Uint8Array; color: Uint8Array; value: bigint };

const sameCoin = (a: Coin, b: Coin): boolean =>
  a.value === b.value &&
  bytesToHex(a.nonce) === bytesToHex(b.nonce) &&
  bytesToHex(a.color) === bytesToHex(b.color);

let contract: ShieldedTreasuryMintToSelfSimulator;

describe.skipIf(isLiveBackend())(
  'ShieldedTreasury records a coin minted to self (#1112)',
  () => {
    beforeEach(async () => {
      contract = await ShieldedTreasuryMintToSelfSimulator.create(DOMAIN, {
        contractAddress: SELF_ADDRESS,
      });
    });

    it('should emit exactly one Zswap output for the minted coin', async () => {
      const snap = zswapSnapshot(contract);
      const coin = await contract.mintToSelfAndRecord(AMOUNT, b32('mint-1'));
      const { inputs, outputs } = zswapDelta(contract, snap);

      const forCoin = outputs.filter((o) => sameCoin(o.coinInfo, coin));
      expect(forCoin).toHaveLength(1);
      expect(forCoin[0].recipient.is_left).toBe(false);
      expect(bytesToHex(forCoin[0].recipient.right.bytes)).toBe(
        contract.contractAddress,
      );
      // A fresh color has nothing to merge with, so nothing is spent.
      expect(inputs).toHaveLength(0);
      expect(outputs).toHaveLength(1);
    });

    it('should record the minted coin as balance and received total', async () => {
      const coin = await contract.mintToSelfAndRecord(AMOUNT, b32('mint-1'));
      expect(coin.color).toStrictEqual(await contract.tokenColor());
      expect(await contract.getTokenBalance(coin.color)).toBe(AMOUNT);
      expect(await contract.getReceivedTotal(coin.color)).toBe(AMOUNT);
    });

    it('should claim each minted coin once when merging into a held coin', async () => {
      await contract.mintToSelfAndRecord(AMOUNT, b32('mint-1'));

      const snap = zswapSnapshot(contract);
      const coin = await contract.mintToSelfAndRecord(AMOUNT, b32('mint-2'));
      const { outputs } = zswapDelta(contract, snap);

      // One output for the minted coin, one for the merged holding.
      expect(outputs.filter((o) => sameCoin(o.coinInfo, coin))).toHaveLength(1);
      expect(outputs).toHaveLength(2);
      expect(await contract.getTokenBalance(coin.color)).toBe(AMOUNT * 2n);
      expect(await contract.getReceivedTotal(coin.color)).toBe(AMOUNT * 2n);
    });
  },
);
