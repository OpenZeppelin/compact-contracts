import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createEitherTestContractAddress,
  eitherContractFromAddress,
} from '#test-utils/fixtures/address.js';
import {
  encodeShieldedCoinInfo,
  GENESIS_NATIVE_SHIELDED_TOKEN_COLORS,
} from '#test-utils/fixtures/nativeShieldedToken.js';
import { shieldedTestKey } from '#test-utils/fixtures/shieldedKey.js';
import {
  bytesToHex,
  isNonceSpent,
  LAST_COIN_INDEX,
  setNextCoinIndex,
  zswapDelta,
  zswapSnapshot,
} from '#test-utils/fixtures/zswap.js';
import { ShieldedTreasurySimulator } from './simulators/ShieldedTreasurySimulator.js';

// Genesis-funded shielded colors (`0x00…01` / `0x00…02`): on the live backend a
// `_deposit` / `_send` can only draw a color the deployer wallet holds, so specs
// must use these. `new Uint8Array(32).fill(1)` (`0x0101…01`) is unfunded on live
// (`Wallet.InsufficientFunds`); on dry any color mints freely. See nativeShieldedToken.ts.
const COLOR = GENESIS_NATIVE_SHIELDED_TOKEN_COLORS.nativeShieldedToken1;
const COLOR2 = GENESIS_NATIVE_SHIELDED_TOKEN_COLORS.nativeShieldedToken2;
const AMOUNT = 1000n;
const MAX_U64 = (1n << 64n) - 1n;
const MAX_U128 = (1n << 128n) - 1n;
const ZERO_NONCE = new Uint8Array(32);
const FULL_WIDTH = new Uint8Array(32).fill(0xff);
/** The color that `nativeToken()` returns. */
const NATIVE_COLOR = new Uint8Array(32);
/** The runtime's message for a coin that `insertCoin` cannot store. */
const TOO_LARGE = 'exceeded structure bounds';

// Dry deploy address. Non-zero, so change routed to the zero
// `dummyContractAddress()` default fails the recipient check.
const TREASURY_ADDRESS = '7a'.repeat(32);

// Assigned in `beforeAll` after `create()` syncs the wallet: on live the harness
// then publishes MIDNIGHT_DEPLOYER_COIN_PK, so this resolves to the deployer's own
// coin public key (an encryption key the node can resolve); dry → a synthetic user.
let Z_RECIPIENT: ReturnType<typeof shieldedTestKey>;

// Delegates to the backend-aware builder: on live every coin gets a fresh random
// nonce (the local node persists nullifiers across runs, so a fixed nonce would
// replay an already-spent coin — Custom error 103); on dry it uses `nonce` (else
// zero) so assertions stay reproducible.
function makeCoin(
  color: Uint8Array,
  value: bigint,
  nonce?: Uint8Array,
): { nonce: Uint8Array; color: Uint8Array; value: bigint } {
  return encodeShieldedCoinInfo(color, value, nonce);
}

let treasury: ShieldedTreasurySimulator;

// A fresh treasury, at `TREASURY_ADDRESS` on dry. Mutating groups build one per
// test (`beforeEach`); the read-only `initial state` group shares one deploy.
const freshTreasury = () =>
  ShieldedTreasurySimulator.create(
    isLiveBackend() ? {} : { contractAddress: TREASURY_ADDRESS },
  );

describe('ShieldedTreasury', () => {
  // Z_RECIPIENT is stable (the deployer's own coin key on live, a synthetic key
  // on dry), so resolve it once after the first deploy; mutating groups then
  // only need a fresh treasury per test. The read-only `initial state` group
  // reuses this shared deploy.
  beforeAll(async () => {
    treasury = await freshTreasury();
    Z_RECIPIENT = shieldedTestKey();
  });

  describe('initial state', () => {
    it('should return 0 balance for unknown color', async () => {
      expect(await treasury.getTokenBalance(COLOR)).toEqual(0n);
    });

    it('should return 0 received total for unknown color', async () => {
      expect(await treasury.getReceivedTotal(COLOR)).toEqual(0n);
    });

    it('should return 0 sent total for unknown color', async () => {
      expect(await treasury.getSentTotal(COLOR)).toEqual(0n);
    });

    it('should return 0 receivedMinusSent for unknown color', async () => {
      expect(await treasury.getReceivedMinusSent(COLOR)).toEqual(0n);
    });
  });

  describe('_deposit', () => {
    beforeEach(async () => {
      treasury = await freshTreasury();
    });

    it('should deposit and update balance', async () => {
      await treasury._deposit(makeCoin(COLOR, AMOUNT));
      expect(await treasury.getTokenBalance(COLOR)).toEqual(AMOUNT);
    });

    it('should track received total', async () => {
      await treasury._deposit(makeCoin(COLOR, AMOUNT));
      expect(await treasury.getReceivedTotal(COLOR)).toEqual(AMOUNT);
    });

    it('should accumulate multiple deposits', async () => {
      await treasury._deposit(
        makeCoin(COLOR, AMOUNT, new Uint8Array(32).fill(1)),
      );
      await treasury._deposit(
        makeCoin(COLOR, AMOUNT, new Uint8Array(32).fill(2)),
      );
      expect(await treasury.getTokenBalance(COLOR)).toEqual(AMOUNT * 2n);
      expect(await treasury.getReceivedTotal(COLOR)).toEqual(AMOUNT * 2n);
    });

    it('should track balances per color independently', async () => {
      await treasury._deposit(makeCoin(COLOR, AMOUNT));
      await treasury._deposit(makeCoin(COLOR2, AMOUNT * 2n));
      expect(await treasury.getTokenBalance(COLOR)).toEqual(AMOUNT);
      expect(await treasury.getTokenBalance(COLOR2)).toEqual(AMOUNT * 2n);
    });

    it('should reject a zero value deposit on an untouched color', async () => {
      await expect(treasury._deposit(makeCoin(COLOR, 0n))).rejects.toThrow(
        'ShieldedTreasury: zero value',
      );
      expect(await treasury.getTokenBalance(COLOR)).toEqual(0n);
      expect(await treasury.getReceivedTotal(COLOR)).toEqual(0n);
    });

    it('should reject a zero value deposit on a held color', async () => {
      await treasury._deposit(makeCoin(COLOR, AMOUNT));
      await expect(
        treasury._deposit(makeCoin(COLOR, 0n, new Uint8Array(32).fill(2))),
      ).rejects.toThrow('ShieldedTreasury: zero value');
      expect(await treasury.getTokenBalance(COLOR)).toEqual(AMOUNT);
      expect(await treasury.getReceivedTotal(COLOR)).toEqual(AMOUNT);
    });

    it('should maintain receivedMinusSent consistency', async () => {
      await treasury._deposit(makeCoin(COLOR, AMOUNT));
      expect(await treasury.getReceivedMinusSent(COLOR)).toEqual(AMOUNT);
    });

    // The live wallet holds no coins this large, and a repeated coin there
    // can also be rejected by the node.
    describe.skipIf(isLiveBackend())('coin limits (dry only)', () => {
      it('merges coins whose total is above 2^64', async () => {
        const first = makeCoin(COLOR, MAX_U64, new Uint8Array(32).fill(1));
        const second = makeCoin(COLOR, MAX_U64, new Uint8Array(32).fill(2));
        await treasury._deposit(first);
        const snap = zswapSnapshot(treasury);
        await treasury._deposit(second);
        const { inputs, outputs } = zswapDelta(treasury, snap);

        expect(inputs.map((i) => i.nonce)).toStrictEqual([
          first.nonce,
          second.nonce,
        ]);
        expect(outputs.map((o) => o.coinInfo.value)).toStrictEqual([
          MAX_U64,
          MAX_U64 * 2n,
        ]);
        expect(await treasury.getTokenBalance(COLOR)).toBe(MAX_U64 * 2n);
        expect(await treasury.getReceivedTotal(COLOR)).toBe(MAX_U64 * 2n);
      });

      // A wallet sizes the call for the last tree index, so these limits hold
      // for its transactions at any index. A coin the contract derives has a
      // 31-byte nonce, which leaves two more bytes for the value.
      describe('at the last tree index', () => {
        const deposit = (value: bigint, nonce = FULL_WIDTH) =>
          treasury._deposit(makeCoin(FULL_WIDTH, value, nonce));

        it('deposits a first coin of 2^72 - 1', async () => {
          setNextCoinIndex(treasury, LAST_COIN_INDEX);
          await deposit(2n ** 72n - 1n);
          expect(await treasury.getTokenBalance(FULL_WIDTH)).toBe(
            2n ** 72n - 1n,
          );
          expect(await treasury.getReceivedTotal(FULL_WIDTH)).toBe(
            2n ** 72n - 1n,
          );
        });

        it('rejects a first coin of 2^72', async () => {
          setNextCoinIndex(treasury, LAST_COIN_INDEX);
          await expect(deposit(2n ** 72n)).rejects.toThrow(TOO_LARGE);
          expect(await treasury.getTokenBalance(FULL_WIDTH)).toBe(0n);
          expect(await treasury.getReceivedTotal(FULL_WIDTH)).toBe(0n);
        });

        it('merges to 2^88 - 1', async () => {
          await deposit(1n);
          setNextCoinIndex(treasury, LAST_COIN_INDEX - 1n);
          await deposit(2n ** 88n - 2n, new Uint8Array(32).fill(1));
          expect(await treasury.getTokenBalance(FULL_WIDTH)).toBe(
            2n ** 88n - 1n,
          );
        });

        it('rejects a merge to 2^88', async () => {
          await deposit(1n);
          setNextCoinIndex(treasury, LAST_COIN_INDEX - 1n);
          await expect(
            deposit(2n ** 88n - 1n, new Uint8Array(32).fill(1)),
          ).rejects.toThrow(TOO_LARGE);
          expect(await treasury.getTokenBalance(FULL_WIDTH)).toBe(1n);
          expect(await treasury.getReceivedTotal(FULL_WIDTH)).toBe(1n);
        });

        it('deposits, splits and merges a native coin of 2^128 - 2', async () => {
          // The three calls make five outputs.
          setNextCoinIndex(treasury, LAST_COIN_INDEX - 4n);
          await treasury._deposit(
            makeCoin(NATIVE_COLOR, MAX_U128 - 1n, FULL_WIDTH),
          );
          const { change } = await treasury._send(
            Z_RECIPIENT,
            NATIVE_COLOR,
            1n,
          );
          expect(change.is_some).toBe(true);
          expect(change.value.value).toBe(MAX_U128 - 2n);

          await treasury._deposit(
            makeCoin(NATIVE_COLOR, 1n, new Uint8Array(32).fill(1)),
          );
          expect(await treasury.getTokenBalance(NATIVE_COLOR)).toBe(
            MAX_U128 - 1n,
          );
        });
      });

      it('rejects a deposit that overflows the received total', async () => {
        await treasury._deposit(makeCoin(COLOR, MAX_U128, ZERO_NONCE));
        await expect(
          treasury._deposit(makeCoin(COLOR, 1n, new Uint8Array(32).fill(1))),
        ).rejects.toThrow('ShieldedTreasury: overflow');
        expect(await treasury.getTokenBalance(COLOR)).toBe(MAX_U128);
        expect(await treasury.getReceivedTotal(COLOR)).toBe(MAX_U128);
      });

      it('rejects a second deposit of the held coin', async () => {
        const coin = makeCoin(COLOR, AMOUNT);
        await treasury._deposit(coin);
        await expect(treasury._deposit(coin)).rejects.toThrow(
          'index out of bounds in idx: 1 >= 1',
        );
        expect(await treasury.getTokenBalance(COLOR)).toBe(AMOUNT);
        expect(await treasury.getReceivedTotal(COLOR)).toBe(AMOUNT);
      });
    });
  });

  describe('_send', () => {
    beforeEach(async () => {
      treasury = await freshTreasury();
      await treasury._deposit(makeCoin(COLOR, AMOUNT));
    });

    it('should send partial amount', async () => {
      await treasury._send(Z_RECIPIENT, COLOR, 400n);
      expect(await treasury.getTokenBalance(COLOR)).toEqual(AMOUNT - 400n);
    });

    it('should send full balance', async () => {
      await treasury._send(Z_RECIPIENT, COLOR, AMOUNT);
      expect(await treasury.getTokenBalance(COLOR)).toEqual(0n);
    });

    it('should track sent total', async () => {
      await treasury._send(Z_RECIPIENT, COLOR, 400n);
      expect(await treasury.getSentTotal(COLOR)).toEqual(400n);
    });

    it('should maintain receivedMinusSent after send', async () => {
      await treasury._send(Z_RECIPIENT, COLOR, 400n);
      expect(await treasury.getReceivedMinusSent(COLOR)).toEqual(AMOUNT - 400n);
    });

    it('should fail with insufficient balance', async () => {
      await expect(
        treasury._send(Z_RECIPIENT, COLOR, AMOUNT + 1n),
      ).rejects.toThrow('ShieldedTreasury: coin value insufficient');
    });

    it('should fail for unknown color', async () => {
      await expect(treasury._send(Z_RECIPIENT, COLOR2, 1n)).rejects.toThrow(
        'ShieldedTreasury: no balance',
      );
    });

    it('should reject a send to the treasury itself', async () => {
      const self = eitherContractFromAddress(treasury.contractAddress);
      await expect(treasury._send(self, COLOR, 400n)).rejects.toThrow(
        'ShieldedTreasury: self-send',
      );
      expect(await treasury.getTokenBalance(COLOR)).toEqual(AMOUNT);
      expect(await treasury.getSentTotal(COLOR)).toEqual(0n);
    });

    // A foreign contract never claims the output in-tx, so the node rejects the send.
    it.skipIf(isLiveBackend())(
      'should not reject a foreign contract address (the guard is self-specific)',
      async () => {
        const other = createEitherTestContractAddress('not-the-treasury');
        await treasury._send(other, COLOR, 400n);
        expect(await treasury.getTokenBalance(COLOR)).toEqual(AMOUNT - 400n);
      },
    );

    // The live wallet holds no coins this large.
    it.skipIf(isLiveBackend())(
      'sends from a merged coin above 2^64',
      async () => {
        await treasury._deposit(
          makeCoin(COLOR2, MAX_U64, new Uint8Array(32).fill(1)),
        );
        await treasury._deposit(
          makeCoin(COLOR2, MAX_U64, new Uint8Array(32).fill(2)),
        );
        const result = await treasury._send(Z_RECIPIENT, COLOR2, MAX_U64 + 1n);

        expect(result.sent.value).toBe(MAX_U64 + 1n);
        expect(result.change.is_some).toBe(true);
        expect(result.change.value.value).toBe(MAX_U64 - 1n);
        expect(await treasury.getTokenBalance(COLOR2)).toBe(MAX_U64 - 1n);
      },
    );

    // Only a short nonce lets a coin this large in, at any tree index.
    describe.skipIf(isLiveBackend())(
      'coin too large to split (dry only)',
      () => {
        it('rejects a send whose change does not fit', async () => {
          await treasury._deposit(makeCoin(COLOR2, MAX_U128, ZERO_NONCE));
          await expect(treasury._send(Z_RECIPIENT, COLOR2, 1n)).rejects.toThrow(
            TOO_LARGE,
          );
          expect(await treasury.getTokenBalance(COLOR2)).toBe(MAX_U128);
          expect(await treasury.getSentTotal(COLOR2)).toBe(0n);
        });

        it('sends the whole balance', async () => {
          await treasury._deposit(makeCoin(COLOR2, MAX_U128, ZERO_NONCE));
          const result = await treasury._send(Z_RECIPIENT, COLOR2, MAX_U128);
          expect(result.sent.value).toBe(MAX_U128);
          expect(result.change.is_some).toBe(false);
          expect(await treasury.getTokenBalance(COLOR2)).toBe(0n);
          expect(await treasury.getSentTotal(COLOR2)).toBe(MAX_U128);
        });
      },
    );
  });

  // `sendShielded` emits a partial spend's change as a fresh output owned by
  // this contract, which `_send` records in `_coins` for the next spend. That
  // recorded coin must stay spendable: if the circuit also re-spent it with
  // `sendImmediateShielded`, that would reveal its nullifier in the same
  // transaction, and the next spend of it would be a double spend the node
  // rejects (`Zswap(NullifierAlreadyPresent)`). The dry simulator does not
  // enforce nullifiers, so these tests read the recorded Zswap I/O: a re-spend
  // of the change coin would show up as an extra input carrying its nonce.
  //
  // Dry-only: `zswapSnapshot`/`zswapDelta` read the dry sim's Zswap local state,
  // which does not exist on the live backend. The live counterpart is the block
  // that follows.
  describe.skipIf(isLiveBackend())(
    '_send — change coin is spendable, via Zswap I/O (dry only, no double spend)',
    () => {
      it('should spend the stored coin and route the change back to itself on a partial send', async () => {
        treasury = await freshTreasury();
        await treasury._deposit(makeCoin(COLOR, 400n));
        const snap = zswapSnapshot(treasury);
        const result = await treasury._send(Z_RECIPIENT, COLOR, 150n);
        const { inputs, outputs } = zswapDelta(treasury, snap);

        // Exactly one coin is consumed: the stored 400 balance (nonce 0).
        expect(inputs).toHaveLength(1);
        expect(inputs[0].value).toBe(400n);
        expect(inputs[0].color).toStrictEqual(COLOR);
        expect(inputs[0].nonce).toStrictEqual(new Uint8Array(32).fill(0));

        // Two coins are produced: the payment (to the recipient key, `left` arm)
        // and the change (back to this contract, `right`/self arm).
        expect(outputs).toHaveLength(2);
        const toRecipient = outputs.filter((o) => o.recipient.is_left);
        const toSelf = outputs.filter((o) => !o.recipient.is_left);
        expect(toRecipient).toHaveLength(1);
        expect(toSelf).toHaveLength(1);

        // Payment: 150 of COLOR to the intended recipient key; equals result.sent.
        expect(toRecipient[0].coinInfo.value).toBe(150n);
        expect(toRecipient[0].coinInfo.color).toStrictEqual(COLOR);
        expect(toRecipient[0].coinInfo).toStrictEqual(result.sent);
        expect(toRecipient[0].recipient.left.bytes).toStrictEqual(
          Z_RECIPIENT.left.bytes,
        );

        // Change: 250 of COLOR routed back to THIS contract's address; identical
        // to the returned change coin, and crucially NOT spent in this same tx.
        expect(result.change.is_some).toBe(true);
        expect(toSelf[0].coinInfo.value).toBe(250n);
        expect(toSelf[0].coinInfo).toStrictEqual(result.change.value);
        expect(bytesToHex(toSelf[0].recipient.right.bytes)).toBe(
          treasury.contractAddress,
        );
        expect(isNonceSpent(inputs, result.change.value.nonce)).toBe(false);
      });

      it('should spend exactly the stored change coin on a follow-up spend', async () => {
        treasury = await freshTreasury();
        await treasury._deposit(makeCoin(COLOR, 400n));
        const first = await treasury._send(Z_RECIPIENT, COLOR, 150n); // 250 change stored
        const storedChange = first.change.value;

        const snap = zswapSnapshot(treasury);
        const second = await treasury._send(Z_RECIPIENT, COLOR, 250n); // spend the change
        const { inputs, outputs } = zswapDelta(treasury, snap);

        // A node would reject this as a double spend if the 250 change coin had
        // already been nullified by the first send. The single input must be
        // exactly that stored change coin (same nonce/value/color).
        expect(inputs).toHaveLength(1);
        expect(inputs[0].value).toBe(250n);
        expect(inputs[0].color).toStrictEqual(COLOR);
        expect(inputs[0].nonce).toStrictEqual(storedChange.nonce);

        // Full spend of the change: one output to the recipient, no further change.
        expect(second.change.is_some).toBe(false);
        expect(outputs).toHaveLength(1);
        expect(outputs[0].recipient.is_left).toBe(true);
        expect(outputs[0].coinInfo.value).toBe(250n);
        expect(await treasury.getTokenBalance(COLOR)).toBe(0n);
      });

      it('should spend the balance and produce only the payment when sending in full', async () => {
        treasury = await freshTreasury();
        await treasury._deposit(makeCoin(COLOR, 400n));
        const snap = zswapSnapshot(treasury);
        const result = await treasury._send(Z_RECIPIENT, COLOR, 400n);
        const { inputs, outputs } = zswapDelta(treasury, snap);

        // No change: one input (the 400 balance), one output (the payment).
        expect(result.change.is_some).toBe(false);
        expect(inputs).toHaveLength(1);
        expect(inputs[0].value).toBe(400n);
        expect(outputs).toHaveLength(1);
        expect(outputs[0].recipient.is_left).toBe(true);
        expect(outputs[0].recipient.left.bytes).toStrictEqual(
          Z_RECIPIENT.left.bytes,
        );
        expect(outputs[0].coinInfo.value).toBe(400n);
        expect(outputs[0].coinInfo).toStrictEqual(result.sent);
      });
    },
  );

  // Live counterpart of the block above: the SAME three cases, asserted on what a
  // node exposes. Zswap I/O is not readable on live, so instead of inspecting the
  // spent/produced coins we rely on the node's own nullifier enforcement — a
  // re-spent (nullified) change coin is rejected with `Zswap(NullifierAlreadyPresent)`
  // / substrate Custom error 103, so a later spend of the retained change SUCCEEDING
  // is the no-double-spend proof — plus the recorded ledger balance / sent total.
  describe.runIf(isLiveBackend())(
    '_send — change coin is spendable on live (no double spend)',
    () => {
      it('should spend the stored coin and route the change back to itself on a partial send', async () => {
        treasury = await freshTreasury();
        await treasury._deposit(makeCoin(COLOR, 400n));
        const result = await treasury._send(Z_RECIPIENT, COLOR, 150n);

        // Payment: 150 of COLOR to the recipient.
        expect(result.sent.value).toBe(150n);
        expect(result.sent.color).toStrictEqual(COLOR);

        // Change: 250 of COLOR routed back to the treasury and retained as the new
        // balance (the recipient arm/address isn't observable on live, so assert
        // on the recorded balance instead).
        expect(result.change.is_some).toBe(true);
        expect(result.change.value.value).toBe(250n);
        expect(await treasury.getTokenBalance(COLOR)).toBe(250n);
      });

      it('should spend exactly the stored change coin on a follow-up spend', async () => {
        treasury = await freshTreasury();
        await treasury._deposit(makeCoin(COLOR, 400n));
        const first = await treasury._send(Z_RECIPIENT, COLOR, 150n); // 250 change stored
        expect(first.change.is_some).toBe(true);

        // The node rejects a double spend if the 250 change coin had already been
        // nullified by the first send. This second send SUCCEEDING is the proof
        // the retained change stayed spendable.
        const second = await treasury._send(Z_RECIPIENT, COLOR, 250n); // spend the change
        expect(second.sent.value).toBe(250n);
        expect(second.change.is_some).toBe(false);
        expect(await treasury.getTokenBalance(COLOR)).toBe(0n);
        expect(await treasury.getSentTotal(COLOR)).toBe(400n);
      });

      it('should spend the balance and produce only the payment when sending in full', async () => {
        treasury = await freshTreasury();
        await treasury._deposit(makeCoin(COLOR, 400n));
        const result = await treasury._send(Z_RECIPIENT, COLOR, 400n);

        // No change: the full balance is sent and nothing is retained.
        expect(result.sent.value).toBe(400n);
        expect(result.change.is_some).toBe(false);
        expect(await treasury.getTokenBalance(COLOR)).toBe(0n);
      });
    },
  );

  describe('accounting consistency', () => {
    beforeEach(async () => {
      treasury = await freshTreasury();
    });

    it('should keep receivedMinusSent equal to balance', async () => {
      await treasury._deposit(makeCoin(COLOR, 500n));
      await treasury._send(Z_RECIPIENT, COLOR, 200n);
      await treasury._deposit(
        makeCoin(COLOR, 300n, new Uint8Array(32).fill(3)),
      );

      const balance = await treasury.getTokenBalance(COLOR);
      const rms = await treasury.getReceivedMinusSent(COLOR);
      expect(balance).toEqual(600n);
      expect(rms).toEqual(600n);
    });

    it('should accumulate sent total across sends', async () => {
      await treasury._deposit(makeCoin(COLOR, 1000n));
      await treasury._send(Z_RECIPIENT, COLOR, 200n);
      await treasury._send(Z_RECIPIENT, COLOR, 300n);
      expect(await treasury.getSentTotal(COLOR)).toEqual(500n);
    });
  });
});
