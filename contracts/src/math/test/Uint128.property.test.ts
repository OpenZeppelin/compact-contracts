/**
 * Properties of the Uint128 module over generated operands.
 *
 * The unit suite states each claim at fixed points. This states them where
 * nobody chose: every in-circuit result matches `bigint` arithmetic, every
 * `verify` circuit accepts that result and rejects any other, including the
 * quotients whose `Field` product wraps to the dividend.
 *
 * Every circuit is pure, so most properties run on the artifact's pure
 * circuits with many runs. A few run through the mock's impure wrappers,
 * the circuits a live run proves, with fewer runs since each is a
 * transaction there.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockUint128/contract/index.js';
import { Uint128Simulator } from './simulators/Uint128Simulator.js';

const M = 1n << 128n;
const MAX = M - 1n;
const M64 = 1n << 64n;
const MAX64 = M64 - 1n;

/** The field modulus: the `Field` sums in the division checks wrap at this value. */
const P =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n;

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 50;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 1_000;

/** A `Uint<128>`. */
const operand = fc.bigInt({ min: 0n, max: MAX });

/** A non-zero `Uint<128>`. */
const divisor = fc.bigInt({ min: 1n, max: MAX });

/** A `Uint<128>` from `2^127` up: a divisor with a wrapped pair. */
const wideDivisor = fc.bigInt({ min: 1n << 127n, max: MAX });

/** A `Uint<64>`. */
const limb = fc.bigInt({ min: 0n, max: MAX64 });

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

/** The floor of the square root of `n`. */
const isqrt = (n: bigint): bigint => {
  if (n < 2n) {
    return n;
  }
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) {
      return x;
    }
    x = y;
  }
};

const pure = pureCircuits;

/** `x` as a `Uint256`. */
const u = (x: bigint) => ({ low: x & MAX, high: x >> 128n });

/** A 256-bit value. */
const wide = fc.bigInt({ min: 0n, max: (1n << 256n) - 1n });

describe('Uint128 property: limbs', () => {
  it('should split into the low and high 64 bits and accept that split', () => {
    fc.assert(
      fc.property(operand, (x) => {
        const limbs = pure.Uint128_toLimbs(x);
        expect(limbs).toStrictEqual({ low: x & MAX64, high: x >> 64n });
        expect(() => pure.Uint128_verifyLimbs(x, limbs)).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every other split', () => {
    fc.assert(
      fc.property(operand, limb, limb, (x, low, high) => {
        fc.pre(high * M64 + low !== x);
        expect(() => pure.Uint128_verifyLimbs(x, { low, high })).toThrow(
          'Uint128: invalid limbs',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint128 property: multiplication', () => {
  it('should return the full product and accept it', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        const product = pure.Uint128_mul(a, b);
        expect(product).toStrictEqual(u(a * b));
        expect(() => pure.Uint128_verifyMul(a, b, product)).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every product other than a * b, including a * b plus a multiple of p', () => {
    fc.assert(
      fc.property(operand, operand, wide, (a, b, w) => {
        const product = a * b;
        const lies = [w, product + P, product - P, product + 2n * P].filter(
          (lie) => lie >= 0n && lie < 1n << 256n && lie !== product,
        );
        for (const lie of lies) {
          expect(() => pure.Uint128_verifyMul(a, b, u(lie))).toThrow(
            'Uint128: invalid product',
          );
        }
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should return the bigint product when it fits, either way round', () => {
    fc.assert(
      fc.property(fittingFactors, ([a, b]) => {
        expect(pure.Uint128_mulChecked(a, b)).toBe(a * b);
        expect(pure.Uint128_mulChecked(b, a)).toBe(a * b);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should fail when the product does not fit', () => {
    fc.assert(
      fc.property(overflowingFactors, ([a, b]) => {
        expect(() => pure.Uint128_mulChecked(a, b)).toThrow(
          a >= M64 && b >= M64
            ? 'Uint128: multiplication overflow'
            : 'cast from Field or Uint value to smaller Uint value failed',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint128 property: division', () => {
  it('should return the bigint quotient and remainder and accept them', () => {
    fc.assert(
      fc.property(operand, divisor, (a, b) => {
        const result = pure.Uint128_divRem(a, b);
        expect(result).toStrictEqual({ quotient: a / b, remainder: a % b });
        expect(pure.Uint128_div(a, b)).toBe(a / b);
        expect(pure.Uint128_rem(a, b)).toBe(a % b);
        expect(() => pure.Uint128_verifyDivRem(a, b, result)).not.toThrow();
        expect(() =>
          pure.Uint128_verifyDiv(a, b, result.quotient),
        ).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should undo mulChecked with div', () => {
    fc.assert(
      fc.property(fittingFactors, ([a, b]) => {
        fc.pre(b !== 0n);
        expect(pure.Uint128_div(pure.Uint128_mulChecked(a, b), b)).toBe(a);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every pair other than the quotient and remainder', () => {
    fc.assert(
      fc.property(
        operand,
        divisor,
        operand,
        operand,
        (a, b, quotient, remainder) => {
          fc.pre(quotient !== a / b || remainder !== a % b);
          expect(() =>
            pure.Uint128_verifyDivRem(a, b, { quotient, remainder }),
          ).toThrow(
            remainder < b
              ? 'Uint128: invalid quotient'
              : 'Uint128: invalid remainder',
          );
        },
      ),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every quotient other than the right one', () => {
    fc.assert(
      fc.property(operand, divisor, operand, (a, b, quotient) => {
        fc.pre(quotient !== a / b);
        expect(() => pure.Uint128_verifyDiv(a, b, quotient)).toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject the pair and the quotient whose Field sum wraps to the dividend', () => {
    fc.assert(
      fc.property(operand, wideDivisor, (a, b) => {
        const remainder = (a + P) % b;
        const quotient = (a + P - remainder) / b;
        expect(quotient < M).toBe(true);
        expect((quotient * b + remainder) % P).toBe(a % P);

        expect(() =>
          pure.Uint128_verifyDivRem(a, b, { quotient, remainder }),
        ).toThrow('Uint128: invalid quotient');
        expect(() => pure.Uint128_verifyDiv(a, b, quotient)).toThrow(
          'Uint128: invalid quotient',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint128 property: square root', () => {
  it('should return the integer square root and accept it', () => {
    fc.assert(
      fc.property(operand, (n) => {
        const root = pure.Uint128_sqrt(n);
        expect(root).toBe(isqrt(n));
        expect(root * root <= n && (root + 1n) * (root + 1n) > n).toBe(true);
        expect(() => pure.Uint128_verifySqrt(n, root)).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should return the root of a square exactly', () => {
    fc.assert(
      fc.property(limb, (r) => {
        expect(pure.Uint128_sqrt(r * r)).toBe(r);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every root other than the integer square root', () => {
    fc.assert(
      fc.property(operand, limb, (n, r) => {
        fc.pre(r !== isqrt(n));
        expect(() => pure.Uint128_verifySqrt(n, r)).toThrow(
          r > isqrt(n)
            ? 'Uint128: sqrt overestimate'
            : 'Uint128: sqrt underestimate',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint128 property: min and max', () => {
  it('should select an operand, commute and split the sum', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        const min = pure.Uint128_min(a, b);
        const max = pure.Uint128_max(a, b);
        expect(min <= a && min <= b && (min === a || min === b)).toBe(true);
        expect(max >= a && max >= b && (max === a || max === b)).toBe(true);
        expect(pure.Uint128_min(b, a)).toBe(min);
        expect(pure.Uint128_max(b, a)).toBe(max);
        expect(min + max).toBe(a + b);
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint128 property: impure wrappers', () => {
  let uint128: Uint128Simulator;

  beforeAll(async () => {
    uint128 = await Uint128Simulator.create();
  });

  it('should divide and verify through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(operand, divisor, async (a, b) => {
        const result = await uint128.divRem(a, b);
        expect(result).toStrictEqual({ quotient: a / b, remainder: a % b });
        expect(await uint128.verifyDivRem(a, b, result)).toStrictEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should root and verify through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(operand, async (n) => {
        const root = await uint128.sqrt(n);
        expect(root).toBe(isqrt(n));
        expect(await uint128.verifySqrt(n, root)).toStrictEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
