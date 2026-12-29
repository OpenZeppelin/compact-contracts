import { rawTokenType } from '@midnightntwrk/ledger-v9';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import * as utils from '#test-utils/fixtures/address.js';
import { shieldedTestKey } from '#test-utils/fixtures/shieldedKey.js';
import {
  bytesToHex,
  isNonceSpent,
  zswapDelta,
  zswapSnapshot,
} from '#test-utils/fixtures/zswap.js';
import {
  contractOwner,
  getQualifiedShieldedCoinInfo,
} from '#test-utils/harness/NativeShieldedTokenTracker.js';
import { NativeShieldedTokenCustodySimulator } from '../simulators/NativeShieldedTokenCustodySimulator.js';

const b32 = (label: string): Uint8Array => {
  const u = new Uint8Array(32);
  u.set(new TextEncoder().encode(label).slice(0, 32));
  return u;
};

const PAYER = utils.encodeToPK('PAYER');

// On live only the deployer's own coin key has an encryption key the node can
// resolve, so the paid-in coins are minted to it there.
const payer = () => (isLiveBackend() ? shieldedTestKey().left : PAYER);

const DOMAIN_A = b32('domain-A');
const DOMAIN_B = b32('domain-B');
const AMOUNT = 1_000n;
const PARTIAL = 600n;

// The extension is stateless: it needs no initialization, and every circuit is
// callable immediately after deploy. The init check belongs to its consumer.

let custody: NativeShieldedTokenCustodySimulator;

// The color the ledger derives for `domain` at this contract's address,
// computed off-chain.
const colorOf = (domain: Uint8Array): string =>
  rawTokenType(domain, custody._backend.contractAddress);

// The outputs since `snapshot` that carry `coin` and are addressed to the
// contract itself. Dry only: the live backend keeps no Zswap local state to
// read, and the dry backend lets a contract spend a coin it does not hold, so
// the recipient is what tells a held coin from one paid to a wallet.
const outputsToSelf = (
  snapshot: ReturnType<typeof zswapSnapshot>,
  coin: { nonce: Uint8Array; color: Uint8Array; value: bigint },
) =>
  zswapDelta(custody, snapshot).outputs.filter(
    (o) =>
      o.coinInfo.value === coin.value &&
      bytesToHex(o.coinInfo.nonce) === bytesToHex(coin.nonce) &&
      bytesToHex(o.coinInfo.color) === bytesToHex(coin.color) &&
      !o.recipient.is_left &&
      bytesToHex(o.recipient.right.bytes) === custody._backend.contractAddress,
  );

// A coin the contract holds, with the `mt_index` needed to spend it.
const heldCoin = async (value: bigint, label: string) =>
  getQualifiedShieldedCoinInfo(
    contractOwner(custody),
    await custody._mintToSelf(DOMAIN_A, value, b32(label)),
  );

// A coin a wallet holds and pays into the burn.
const paidInCoin = (value: bigint, label: string) =>
  custody.unsafeMint(DOMAIN_A, payer(), value, b32(label));

describe('NativeShieldedTokenCustody (extension)', () => {
  beforeEach(async () => {
    custody = await NativeShieldedTokenCustodySimulator.create();
  });

  describe('_mintToSelf', () => {
    it('should return a coin with color = tokenType(domain, self), value, nonce', async () => {
      const nonce = b32('self-m-a');
      const coin = await custody._mintToSelf(DOMAIN_A, AMOUNT, nonce);
      expect(coin.value).toBe(AMOUNT);
      expect(coin.nonce).toStrictEqual(nonce);
      expect(bytesToHex(coin.color)).toBe(colorOf(DOMAIN_A));
    });

    it.skipIf(isLiveBackend())(
      'emits one Zswap output for a self-addressed mint',
      async () => {
        const before = zswapSnapshot(custody);
        const coin = await custody._mintToSelf(
          DOMAIN_A,
          AMOUNT,
          b32('self-once'),
        );
        expect(outputsToSelf(before, coin)).toHaveLength(1);
      },
    );

    it('should keep distinct domains on distinct colors', async () => {
      const a = await custody._mintToSelf(DOMAIN_A, AMOUNT, b32('self-a'));
      const b = await custody._mintToSelf(DOMAIN_B, AMOUNT, b32('self-b'));
      expect(a.color).not.toStrictEqual(b.color);
    });

    it('should mint the color a wallet mint of the same domain gets', async () => {
      const held = await custody._mintToSelf(DOMAIN_A, AMOUNT, b32('to-self'));
      const paid = await paidInCoin(AMOUNT, 'to-user');
      expect(held.color).toStrictEqual(paid.color);
    });
  });

  describe('_burnFromSelf', () => {
    const qCoinOf = (value: bigint, color: Uint8Array) => ({
      nonce: b32('qcoin'),
      color,
      value,
      mt_index: 0n,
    });

    it('should reject a wrong-color coin', async () => {
      await expect(
        custody._burnFromSelf(DOMAIN_A, qCoinOf(AMOUNT, b32('wrong')), AMOUNT),
      ).rejects.toThrow('NativeShieldedTokenCustody: wrong token');
    });

    it('should reject a domain-A coin under domain B', async () => {
      const coin = await heldCoin(AMOUNT, 'self-other-domain');
      await expect(
        custody._burnFromSelf(DOMAIN_B, coin, AMOUNT),
      ).rejects.toThrow('NativeShieldedTokenCustody: wrong token');
    });

    it('should revert when amount > coin.value', async () => {
      const { color } = await custody._mintToSelf(
        DOMAIN_A,
        AMOUNT,
        b32('self-color'),
      );
      await expect(
        custody._burnFromSelf(DOMAIN_A, qCoinOf(AMOUNT, color), AMOUNT + 1n),
      ).rejects.toThrow('NativeShieldedTokenCustody: insufficient coin value');
    });

    it('should return none on a full burn', async () => {
      const coin = await heldCoin(AMOUNT, 'self-full');
      const res = await custody._burnFromSelf(DOMAIN_A, coin, AMOUNT);
      expect(res.is_some).toBe(false);
    });

    it('should return change on a partial burn and keep it spendable', async () => {
      const coin = await heldCoin(AMOUNT, 'self-part');
      const res = await custody._burnFromSelf(DOMAIN_A, coin, PARTIAL);
      expect(res.is_some).toBe(true);
      expect(res.value.value).toBe(AMOUNT - PARTIAL);
      expect(res.value.color).toStrictEqual(coin.color);

      // Spending the change proves the contract received it, not just returned it.
      const change = await getQualifiedShieldedCoinInfo(
        contractOwner(custody),
        res.value,
      );
      const second = await custody._burnFromSelf(
        DOMAIN_A,
        change,
        AMOUNT - PARTIAL,
      );
      expect(second.is_some).toBe(false);
    });
  });

  describe('_burnRefundToSelf', () => {
    it('should reject a wrong-color coin', async () => {
      await expect(
        custody._burnRefundToSelf(
          DOMAIN_A,
          { nonce: b32('coin'), color: b32('wrong'), value: AMOUNT },
          AMOUNT,
        ),
      ).rejects.toThrow('NativeShieldedTokenCustody: wrong token');
    });

    it('should reject a domain-A coin under domain B', async () => {
      const coin = await paidInCoin(AMOUNT, 'paid-other-domain');
      await expect(
        custody._burnRefundToSelf(DOMAIN_B, coin, AMOUNT),
      ).rejects.toThrow('NativeShieldedTokenCustody: wrong token');
    });

    it('should revert when amount > coin.value', async () => {
      const coin = await paidInCoin(AMOUNT, 'paid-over');
      await expect(
        custody._burnRefundToSelf(DOMAIN_A, coin, AMOUNT + 1n),
      ).rejects.toThrow('NativeShieldedTokenCustody: insufficient coin value');
    });

    it('should return none on a full burn', async () => {
      const coin = await paidInCoin(AMOUNT, 'paid-full');
      const res = await custody._burnRefundToSelf(DOMAIN_A, coin, AMOUNT);
      expect(res.is_some).toBe(false);
    });

    it('should keep the change in the contract on a partial burn', async () => {
      const coin = await paidInCoin(AMOUNT, 'paid-part');
      const res = await custody._burnRefundToSelf(DOMAIN_A, coin, PARTIAL);
      expect(res.is_some).toBe(true);
      expect(res.value.value).toBe(AMOUNT - PARTIAL);
      expect(res.value.color).toStrictEqual(coin.color);

      // Spending the change proves the contract claimed it, not just returned it.
      const held = await getQualifiedShieldedCoinInfo(
        contractOwner(custody),
        res.value,
      );
      const second = await custody._burnFromSelf(
        DOMAIN_A,
        held,
        AMOUNT - PARTIAL,
      );
      expect(second.is_some).toBe(false);
    });

    it.skipIf(isLiveBackend())(
      'emits one Zswap output for the change it keeps',
      async () => {
        const coin = await paidInCoin(AMOUNT, 'paid-once');
        const before = zswapSnapshot(custody);
        const res = await custody._burnRefundToSelf(DOMAIN_A, coin, PARTIAL);
        expect(res.is_some).toBe(true);
        expect(outputsToSelf(before, res.value)).toHaveLength(1);
      },
    );

    // `sendImmediateShielded` already addresses the change to the contract and
    // claims it. Sending it to the contract again would spend it and create a
    // replacement of the same value.
    it.skipIf(isLiveBackend())(
      'spends only the paid-in coin on a partial burn',
      async () => {
        const coin = await paidInCoin(AMOUNT, 'paid-single-spend');
        const before = zswapSnapshot(custody);
        const res = await custody._burnRefundToSelf(DOMAIN_A, coin, PARTIAL);
        const { inputs, outputs } = zswapDelta(custody, before);

        expect(inputs).toHaveLength(1);
        expect(bytesToHex(inputs[0].nonce)).toBe(bytesToHex(coin.nonce));
        expect(isNonceSpent(inputs, res.value.nonce)).toBe(false);
        // The received coin, the burn output and the change.
        expect(outputs).toHaveLength(3);
      },
    );
  });
});
