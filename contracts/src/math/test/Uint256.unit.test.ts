import { beforeAll, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { Uint256Simulator } from './simulators/Uint256Simulator.js';

let uint256Simulator: Uint256Simulator;

const LIMB_MODULUS = 1n << 128n;
const MAX_LIMB = LIMB_MODULUS - 1n;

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

/** The bindings' type error for `value` with a limb of `2^128`. */
const outOfRange = ({ low, high }: { low: bigint; high: bigint }): string =>
  `expected value of type struct Uint256<low: Uint<0..${LIMB_MODULUS}>, high: Uint<0..${LIMB_MODULUS}>> but received { low: ${low}n, high: ${high}n }`;

describe('Uint256', () => {
  beforeAll(async () => {
    uint256Simulator = await Uint256Simulator.create();
  });

  describe('toBytes32', () => {
    it('should join the pinned limbs into the pinned vector', async () => {
      expect(await uint256Simulator.toBytes32(PINNED_LIMBS)).toStrictEqual(
        PINNED_BYTES,
      );
    });

    it('should join zero limbs into all-zero bytes', async () => {
      expect(
        await uint256Simulator.toBytes32({ low: 0n, high: 0n }),
      ).toStrictEqual(ZERO_BYTES);
    });

    it('should join two limbs of 2^128 - 1 into all-0xff bytes', async () => {
      expect(
        await uint256Simulator.toBytes32({ low: MAX_LIMB, high: MAX_LIMB }),
      ).toStrictEqual(MAX_BYTES);
    });

    for (const [index, limbs] of SINGLE_BYTES) {
      it(`should write byte ${index} from its little-endian position`, async () => {
        expect(await uint256Simulator.toBytes32(limbs)).toStrictEqual(
          singleByte(index),
        );
      });
    }

    it('should keep bytes 0 to 15 when only high changes', async () => {
      expect(
        await uint256Simulator.toBytes32({
          low: PINNED_LIMBS.low,
          high: MAX_LIMB,
        }),
      ).toStrictEqual(pinnedWithHalfMax(16));
    });

    it('should keep bytes 16 to 31 when only low changes', async () => {
      expect(
        await uint256Simulator.toBytes32({
          low: MAX_LIMB,
          high: PINNED_LIMBS.high,
        }),
      ).toStrictEqual(pinnedWithHalfMax(0));
    });

    it('should reject a low limb of 2^128', async () => {
      const value = { low: LIMB_MODULUS, high: 0n };
      await expectRejection(
        uint256Simulator.toBytes32(value),
        outOfRange(value),
      );
    });

    it('should reject a high limb of 2^128', async () => {
      const value = { low: 0n, high: LIMB_MODULUS };
      await expectRejection(
        uint256Simulator.toBytes32(value),
        outOfRange(value),
      );
    });
  });
});
