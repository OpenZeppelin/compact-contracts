/**
 * Properties of the Bits module over generated values.
 *
 * The unit suite states each claim at fixed points. This states them where
 * nobody chose: `shr(x, k)` is `x >> k` for any `x` and `k`, fails when the
 * result type is too narrow, and the proven wrapper agrees with the pure one.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockBits/contract/index.js';
import { BitsSimulator } from './simulators/BitsSimulator.js';

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 2_000;

let bits: BitsSimulator;

/** The specializations with a literal `k` and more than one input. */
const WIDTHS = [
  {
    n: 8,
    k: 8,
    pure: pureCircuits.Bits_shr8_8,
    proven: (x: bigint) => bits.shr8_8(x),
  },
  {
    n: 8,
    k: 7,
    pure: pureCircuits.Bits_shr8_7,
    proven: (x: bigint) => bits.shr8_7(x),
  },
  {
    n: 8,
    k: 0,
    pure: pureCircuits.Bits_shr8_0,
    proven: (x: bigint) => bits.shr8_0(x),
  },
  {
    n: 64,
    k: 61,
    pure: pureCircuits.Bits_shr64_61,
    proven: (x: bigint) => bits.shr64_61(x),
  },
  {
    n: 128,
    k: 126,
    pure: pureCircuits.Bits_shr128_126,
    proven: (x: bigint) => bits.shr128_126(x),
  },
  {
    n: 128,
    k: 64,
    pure: pureCircuits.Bits_shr128_64,
    proven: (x: bigint) => bits.shr128_64(x),
  },
  {
    n: 248,
    k: 240,
    pure: pureCircuits.Bits_shr248_240,
    proven: (x: bigint) => bits.shr248_240(x),
  },
];

/** Any `Uint<n>`. */
const uint = (n: number) => fc.bigInt({ min: 0n, max: (1n << BigInt(n)) - 1n });

describe('Bits properties', () => {
  beforeAll(async () => {
    bits = await BitsSimulator.create();
  });

  for (const { n, k, pure, proven } of WIDTHS) {
    describe(`Bits<${n}>.shr<${n - k}>(x, ${k})`, () => {
      it(`should equal x >> ${k} for any Uint<${n}>`, () => {
        fc.assert(
          fc.property(uint(n), (x) => {
            expect(pure(x)).toBe(x >> BigInt(k));
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it('should agree with the pure wrapper when proven', async () => {
        await fc.assert(
          fc.asyncProperty(uint(n), async (x) => {
            expect(await proven(x)).toBe(pure(x));
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });
    });
  }

  describe('k at run time', () => {
    const shift = fc.bigInt({ min: 0n, max: 255n });

    it('should equal x >> k from Bits<8>.shr<8> for all 65536 pairs', () => {
      const wrong = Array.from({ length: 65_536 }, (_, i) => [
        BigInt(i >> 8),
        BigInt(i & 0xff),
      ]).filter(([x, k]) => pureCircuits.Bits_shr8To8(x, k) !== x >> k);

      expect(wrong).toStrictEqual([]);
    }, 60_000);

    it('should equal x >> k from Bits<8>.shr<3>, or fail below k = 5', () => {
      fc.assert(
        fc.property(uint(8), shift, (x, k) => {
          if (k >= 5n) {
            expect(pureCircuits.Bits_shr8To3(x, k)).toBe(x >> k);
          } else {
            expect(() => pureCircuits.Bits_shr8To3(x, k)).toThrow(
              'Bits: R must be at least N - k',
            );
          }
        }),
        { numRuns: PURE_RUNS },
      );
    });

    it('should equal x >> k from Bits<128>.shr<128> for any k', () => {
      fc.assert(
        fc.property(uint(128), shift, (x, k) => {
          expect(pureCircuits.Bits_shr128To128(x, k)).toBe(x >> k);
        }),
        { numRuns: PURE_RUNS },
      );
    });

    it('should agree with the pure wrapper when proven', async () => {
      await fc.assert(
        fc.asyncProperty(uint(128), shift, async (x, k) => {
          expect(await bits.shr128To128(x, k)).toBe(
            pureCircuits.Bits_shr128To128(x, k),
          );
        }),
        { numRuns: PROPERTY_RUNS },
      );
    });
  });
});
