import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { encodeToPK } from '#test-utils/fixtures/address.js';
import { zswapDelta, zswapSnapshot } from '#test-utils/fixtures/zswap.js';
import {
  ShieldedCoinClaimsFamilySimulator,
  ShieldedCoinClaimsSimulator,
} from '../fixtures/shieldedCoinClaims.js';

// One call may claim a coin once. The VM enforces it, not the modules, so the
// message is upstream's. Every rejection sits next to the same circuit called
// with a second coin that differs, which passes.
//
// Dry-only: on live a rejection could also come from the node.

const DOUBLE_CLAIM = 'index out of bounds in idx: 1 >= 1';

const DOMAIN = new Uint8Array(32).fill(0xd0);
const NONCE = new Uint8Array(32).fill(1);
const OTHER_NONCE = new Uint8Array(32).fill(2);
const AMOUNT = 100n;
const BURNED = 40n;
const RECIPIENT = encodeToPK('RECIPIENT');

let contract: ShieldedCoinClaimsSimulator;
let color: Uint8Array;

/** A coin of the contract's own token. */
const coin = (nonce: Uint8Array) => ({ nonce, color, value: AMOUNT });

describe.skipIf(isLiveBackend())('two coin claims in one call', () => {
  beforeEach(async () => {
    contract = await ShieldedCoinClaimsSimulator.create(DOMAIN);
    color = await contract.tokenColor();
  });

  describe('NativeShieldedToken._mintToSelf, then ShieldedTreasury._deposit', () => {
    it('deposits another coin', async () => {
      const minted = await contract.mintToSelfThenDeposit(
        AMOUNT,
        NONCE,
        coin(OTHER_NONCE),
      );
      expect(minted).toStrictEqual(coin(NONCE));
      expect(await contract.getTokenBalance(color)).toBe(AMOUNT);
    });

    it('rejects the minted coin', async () => {
      await expect(
        contract.mintToSelfThenDeposit(AMOUNT, NONCE, coin(NONCE)),
      ).rejects.toThrow(DOUBLE_CLAIM);
      expect(await contract.getTokenBalance(color)).toBe(0n);
    });
  });

  describe('NativeShieldedToken._burnFromSelf, then ShieldedTreasury._deposit', () => {
    const held = () => ({ ...coin(NONCE), mt_index: 0n });

    it('deposits another coin', async () => {
      const change = await contract.burnFromSelfThenDeposit(
        held(),
        BURNED,
        coin(OTHER_NONCE),
      );
      expect(change.is_some).toBe(true);
      expect(change.value.value).toBe(AMOUNT - BURNED);
      expect(await contract.getTokenBalance(color)).toBe(AMOUNT);
    });

    it('rejects the change coin', async () => {
      const twin = await ShieldedCoinClaimsSimulator.create(DOMAIN);
      const change = await twin.burnFromSelfThenDeposit(
        held(),
        BURNED,
        coin(OTHER_NONCE),
      );
      await expect(
        contract.burnFromSelfThenDeposit(held(), BURNED, change.value),
      ).rejects.toThrow(DOUBLE_CLAIM);
      expect(await contract.getTokenBalance(color)).toBe(0n);
    });
  });

  describe('receiveShielded, then NativeShieldedToken._burn', () => {
    it('burns another coin', async () => {
      const refund = await contract.receiveThenBurn(
        coin(NONCE),
        coin(OTHER_NONCE),
        BURNED,
        RECIPIENT,
      );
      expect(refund.is_some).toBe(true);
      expect(refund.value.value).toBe(AMOUNT - BURNED);
    });

    it('rejects the received coin', async () => {
      await expect(
        contract.receiveThenBurn(coin(NONCE), coin(NONCE), BURNED, RECIPIENT),
      ).rejects.toThrow(DOUBLE_CLAIM);
    });
  });

  describe('receiveShielded, then NativeShieldedTokenFamily._burn', () => {
    let family: ShieldedCoinClaimsFamilySimulator;
    let familyCoin: (nonce: Uint8Array) => ReturnType<typeof coin>;

    beforeEach(async () => {
      family = await ShieldedCoinClaimsFamilySimulator.create();
      const familyColor = await family.tokenColor(DOMAIN);
      familyCoin = (nonce) => ({ nonce, color: familyColor, value: AMOUNT });
    });

    it('burns another coin', async () => {
      const refund = await family.receiveThenBurn(
        DOMAIN,
        familyCoin(NONCE),
        familyCoin(OTHER_NONCE),
        BURNED,
        RECIPIENT,
      );
      expect(refund.is_some).toBe(true);
      expect(refund.value.value).toBe(AMOUNT - BURNED);
    });

    it('rejects the received coin', async () => {
      await expect(
        family.receiveThenBurn(
          DOMAIN,
          familyCoin(NONCE),
          familyCoin(NONCE),
          BURNED,
          RECIPIENT,
        ),
      ).rejects.toThrow(DOUBLE_CLAIM);
    });
  });

  describe.each([
    ['ForwarderPrivate', 'receiveThenDepositPrivate'],
    ['ShieldedTreasuryStateless', 'receiveThenDepositStateless'],
  ] as const)('receiveShielded, then %s._deposit', (_module, circuit) => {
    it('deposits another coin', async () => {
      const before = zswapSnapshot(contract);
      await contract[circuit](coin(NONCE), coin(OTHER_NONCE));
      expect(
        zswapDelta(contract, before).outputs.map((o) => o.coinInfo),
      ).toStrictEqual([coin(NONCE), coin(OTHER_NONCE)]);
    });

    it('rejects the received coin', async () => {
      await expect(contract[circuit](coin(NONCE), coin(NONCE))).rejects.toThrow(
        DOUBLE_CLAIM,
      );
    });
  });

  describe('receiveShielded, then ForwarderShielded._deposit', () => {
    it('forwards another coin', async () => {
      const { sent, change } = await contract.receiveThenDepositShielded(
        coin(NONCE),
        coin(OTHER_NONCE),
      );
      expect(sent.value).toBe(AMOUNT);
      expect(change.is_some).toBe(false);
    });

    it('rejects the received coin', async () => {
      await expect(
        contract.receiveThenDepositShielded(coin(NONCE), coin(NONCE)),
      ).rejects.toThrow(DOUBLE_CLAIM);
    });
  });

  describe('NativeShieldedToken._mint, twice for one recipient and amount', () => {
    it('mints under two nonces', async () => {
      expect(
        await contract.mintTwice(RECIPIENT, AMOUNT, NONCE, OTHER_NONCE),
      ).toStrictEqual(coin(OTHER_NONCE));
    });

    it('rejects a repeated nonce', async () => {
      await expect(
        contract.mintTwice(RECIPIENT, AMOUNT, NONCE, NONCE),
      ).rejects.toThrow(DOUBLE_CLAIM);
    });
  });
});
