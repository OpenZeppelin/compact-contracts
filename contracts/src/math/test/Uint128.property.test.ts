/**
 * Properties of the Uint128 module over generated operands.
 *
 * The unit suite states each claim at fixed points. This states them where
 * nobody chose: the results match `bigint` arithmetic, satisfy their own
 * defining inequalities, and no witness answer other than the right one
 * passes, including the pairs whose `Field` sum wraps to the dividend.
 *
 * `min` and `max` are pure and evaluate locally. The rest are impure on the
 * mock, so each call is a transaction on live and the properties run twice
 * there.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockUint128/contract/index.js';
import { Uint128Simulator } from './simulators/Uint128Simulator.js';
import { isqrt, splitHalves } from './witnesses/Uint128Witnesses.js';

const M = 1n << 128n;
const MAX = M - 1n;
const M64 = 1n << 64n;
const MAX64 = M64 - 1n;

/** The field modulus: the `Field` sums in `divRem` wrap at this value. */
const P =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n;

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 2_000;

/** A `Uint<128>`. */
const operand = fc.bigInt({ min: 0n, max: MAX });

/** A non-zero `Uint<128>`. */
const divisor = fc.bigInt({ min: 1n, max: MAX });

/** A `Uint<128>` above `2^127`: a divisor with a wrapped pair. */
const wideDivisor = fc.bigInt({ min: 1n << 127n, max: MAX });

/** A `Uint<64>`. */
const half = fc.bigInt({ min: 0n, max: MAX64 });

/** `[a, b]` with `a * b` below `2^128`. */
const fittingFactors = operand.chain((a) =>
  fc.tuple(
    fc.constant(a),
    fc.bigInt({ min: 0n, max: a === 0n ? MAX : MAX / a }),
  ),
);

/** `[a, b]` with `a * b` at or above `2^128`. */
const overflowingFactors = fc
  .bigInt({ min: 2n, max: MAX })
  .chain((a) =>
    fc.tuple(fc.constant(a), fc.bigInt({ min: MAX / a + 1n, max: MAX })),
  );

let uint128: Uint128Simulator;

beforeAll(async () => {
  uint128 = await Uint128Simulator.create();
});

describe('Uint128 property: min and max, pure circuits', () => {
  const min = pureCircuits.Uint128_min;
  const max = pureCircuits.Uint128_max;

  it('should return an operand no larger than either', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        const m = min(a, b);
        expect(m <= a && m <= b).toBe(true);
        expect(m === a || m === b).toBe(true);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should return an operand no smaller than either', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        const m = max(a, b);
        expect(m >= a && m >= b).toBe(true);
        expect(m === a || m === b).toBe(true);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should commute and split the operands', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        expect(min(a, b)).toBe(min(b, a));
        expect(max(a, b)).toBe(max(b, a));
        expect(min(a, b) + max(a, b)).toBe(a + b);
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint128 property: halves', () => {
  it('should return the low and high 64 bits', async () => {
    await fc.assert(
      fc.asyncProperty(operand, async (x) => {
        const { lo, hi } = await uint128.halves(x);
        expect({ lo, hi }).toStrictEqual(splitHalves(x));
        expect(hi * M64 + lo).toBe(x);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});

describe('Uint128 property: multiplication', () => {
  it('should return the bigint product when it fits', async () => {
    await fc.assert(
      fc.asyncProperty(fittingFactors, async ([a, b]) => {
        expect(await uint128.mulChecked(a, b)).toBe(a * b);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should commute', async () => {
    await fc.assert(
      fc.asyncProperty(fittingFactors, async ([a, b]) => {
        expect(await uint128.mulChecked(b, a)).toBe(a * b);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should fail when the product does not fit', async () => {
    await fc.assert(
      fc.asyncProperty(overflowingFactors, async ([a, b]) => {
        await expect(uint128.mulChecked(a, b)).rejects.toThrow(
          'cast from Field or Uint value to smaller Uint value failed',
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});

describe('Uint128 property: division', () => {
  it('should return the bigint quotient and remainder from divRem', async () => {
    await fc.assert(
      fc.asyncProperty(operand, divisor, async (a, b) => {
        expect(await uint128.divRem(a, b)).toStrictEqual({
          quotient: a / b,
          remainder: a % b,
        });
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should return a pair with quotient * b + remainder = a and remainder < b', async () => {
    await fc.assert(
      fc.asyncProperty(operand, divisor, async (a, b) => {
        const { quotient, remainder } = await uint128.divRem(a, b);
        expect(quotient * b + remainder).toBe(a);
        expect(remainder < b).toBe(true);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should return the quotient from div and the remainder from rem', async () => {
    await fc.assert(
      fc.asyncProperty(operand, divisor, async (a, b) => {
        expect(await uint128.div(a, b)).toBe(a / b);
        expect(await uint128.rem(a, b)).toBe(a % b);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should return whether b divides a from isMultiple', async () => {
    await fc.assert(
      fc.asyncProperty(operand, divisor, async (a, b) => {
        expect(await uint128.isMultiple(a, b)).toBe(a % b === 0n);
        expect(await uint128.isMultiple(a - (a % b), b)).toBe(true);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should undo mulChecked with div', async () => {
    await fc.assert(
      fc.asyncProperty(fittingFactors, async ([a, b]) => {
        fc.pre(b !== 0n);
        expect(await uint128.div(await uint128.mulChecked(a, b), b)).toBe(a);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});

describe('Uint128 property: square root', () => {
  it('should return the integer square root from sqrt', async () => {
    await fc.assert(
      fc.asyncProperty(operand, async (n) => {
        expect(await uint128.sqrt(n)).toBe(isqrt(n));
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should return a root with root^2 <= n < (root + 1)^2', async () => {
    await fc.assert(
      fc.asyncProperty(operand, async (n) => {
        const r = await uint128.sqrt(n);
        expect(r * r <= n).toBe(true);
        expect((r + 1n) * (r + 1n) > n).toBe(true);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should return the root of a square exactly', async () => {
    await fc.assert(
      fc.asyncProperty(half, async (r) => {
        expect(await uint128.sqrt(r * r)).toBe(r);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});

describe('Uint128 property: no other witness answer passes', () => {
  afterEach(async () => {
    await uint128.beHonest();
  });

  it('should reject every split other than the halves', async () => {
    await fc.assert(
      fc.asyncProperty(operand, half, half, async (x, lo, hi) => {
        fc.pre(hi * M64 + lo !== x);
        await uint128.lieHalves({ lo, hi });

        await expect(uint128.halves(x)).rejects.toThrow(
          'Uint128: invalid halves',
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should reject every pair other than the quotient and remainder', async () => {
    await fc.assert(
      fc.asyncProperty(
        operand,
        divisor,
        operand,
        operand,
        async (a, b, quotient, remainder) => {
          fc.pre(quotient !== a / b || remainder !== a % b);
          await uint128.lieDivRem({ quotient, remainder });

          await expect(uint128.divRem(a, b)).rejects.toThrow(
            remainder < b
              ? 'Uint128: invalid quotient'
              : 'Uint128: invalid remainder',
          );
        },
      ),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should reject the pair whose Field sum wraps to the dividend', async () => {
    await fc.assert(
      fc.asyncProperty(operand, wideDivisor, async (a, b) => {
        const remainder = (a + P) % b;
        const quotient = (a + P - remainder) / b;
        expect(quotient < M).toBe(true);
        expect((quotient * b + remainder) % P).toBe(a % P);
        await uint128.lieDivRem({ quotient, remainder });

        await expect(uint128.divRem(a, b)).rejects.toThrow(
          'Uint128: invalid quotient',
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should reject every root other than the integer square root', async () => {
    await fc.assert(
      fc.asyncProperty(operand, half, async (n, r) => {
        fc.pre(r !== isqrt(n));
        await uint128.lieSqrt(r);

        await expect(uint128.sqrt(n)).rejects.toThrow(
          r > isqrt(n)
            ? 'Uint128: sqrt overestimate'
            : 'Uint128: sqrt underestimate',
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
