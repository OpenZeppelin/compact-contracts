import { beforeAll, describe, expect, it } from 'vitest';
import { Bytes32Simulator } from './simulators/Bytes32Simulator.js';

let bytes32Simulator: Bytes32Simulator;

const MAX_LIMB = (1n << 128n) - 1n;

/** `0x01, 0x02, ..., 0x20`: index 0 holds `0x01`. */
const PINNED_BYTES = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const PINNED_LIMBS = {
  low: 0x100f0e0d0c0b0a090807060504030201n,
  high: 0x201f1e1d1c1b1a191817161514131211n,
};

const ZERO_BYTES = new Uint8Array(32);
const MAX_BYTES = new Uint8Array(32).fill(0xff);

/** Zero bytes except `0xab` at `index`. */
const singleByte = (index: number): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes[index] = 0xab;
  return bytes;
};

/** `[index, limbs]` for `singleByte(index)`. */
const SINGLE_BYTES = [
  [0, { low: 0xabn, high: 0n }],
  [15, { low: 0xabn << 120n, high: 0n }],
  [16, { low: 0n, high: 0xabn }],
  [31, { low: 0n, high: 0xabn << 120n }],
] as const;

/** `PINNED_BYTES` with bytes `from` to `from + 15` set to `0xff`. */
const pinnedWithHalfMax = (from: 0 | 16): Uint8Array => {
  const bytes = PINNED_BYTES.slice();
  bytes.fill(0xff, from, from + 16);
  return bytes;
};

describe('Bytes32', () => {
  beforeAll(async () => {
    bytes32Simulator = await Bytes32Simulator.create();
  });

  describe('toUint256', () => {
    it('should split the pinned vector into its pinned limbs', async () => {
      expect(await bytes32Simulator.toUint256(PINNED_BYTES)).toStrictEqual(
        PINNED_LIMBS,
      );
    });

    it('should split all-zero bytes into zero limbs', async () => {
      expect(await bytes32Simulator.toUint256(ZERO_BYTES)).toStrictEqual({
        low: 0n,
        high: 0n,
      });
    });

    it('should split all-0xff bytes into two limbs of 2^128 - 1', async () => {
      expect(await bytes32Simulator.toUint256(MAX_BYTES)).toStrictEqual({
        low: MAX_LIMB,
        high: MAX_LIMB,
      });
    });

    for (const [index, limbs] of SINGLE_BYTES) {
      it(`should place byte ${index} at its little-endian position`, async () => {
        expect(
          await bytes32Simulator.toUint256(singleByte(index)),
        ).toStrictEqual(limbs);
      });
    }

    it('should keep low when only bytes 16 to 31 change', async () => {
      expect(
        await bytes32Simulator.toUint256(pinnedWithHalfMax(16)),
      ).toStrictEqual({ low: PINNED_LIMBS.low, high: MAX_LIMB });
    });

    it('should keep high when only bytes 0 to 15 change', async () => {
      expect(
        await bytes32Simulator.toUint256(pinnedWithHalfMax(0)),
      ).toStrictEqual({ low: MAX_LIMB, high: PINNED_LIMBS.high });
    });
  });
});
