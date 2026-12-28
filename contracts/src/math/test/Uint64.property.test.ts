/**
 * Properties of the Uint64 module over generated operands.
 *
 * The unit suite states each claim at fixed points. This states them where
 * nobody chose: every in-circuit result matches `bigint` arithmetic, and
 * every `verify` circuit accepts that result and rejects any other.
 *
 * Every circuit is pure, so most properties run on the artifact's pure
 * circuits with many runs. A few run through the mock's impure wrappers,
 * the circuits a live run proves, with fewer runs since each is a
 * transaction there.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockUint64/contract/index.js';
import { Uint64Simulator } from './simulators/Uint64Simulator.js';

const MAX = (1n << 64n) - 1n;
const ROOT_MAX = (1n << 32n) - 1n;

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 50;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 1_000;

/** A `Uint<64>`. */
const operand = fc.bigInt({ min: 0n, max: MAX });

/** A non-zero `Uint<64>`. */
const divisor = fc.bigInt({ min: 1n, max: MAX });

/** A `Uint<32>`. */
const root = fc.bigInt({ min: 0n, max: ROOT_MAX });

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

describe('Uint64 property: division', () => {
  it('should return the bigint quotient and remainder and accept them', () => {
    fc.assert(
      fc.property(operand, divisor, (a, b) => {
        const result = pure.Uint64_divRem(a, b);
        expect(result).toStrictEqual({ quotient: a / b, remainder: a % b });
        expect(pure.Uint64_div(a, b)).toBe(a / b);
        expect(pure.Uint64_rem(a, b)).toBe(a % b);
        expect(() => pure.Uint64_verifyDivRem(a, b, result)).not.toThrow();
        expect(() =>
          pure.Uint64_verifyDiv(a, b, result.quotient),
        ).not.toThrow();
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
            pure.Uint64_verifyDivRem(a, b, { quotient, remainder }),
          ).toThrow(
            remainder < b
              ? 'Uint64: invalid quotient'
              : 'Uint64: invalid remainder',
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
        expect(() => pure.Uint64_verifyDiv(a, b, quotient)).toThrow(
          quotient < a / b
            ? 'Uint64: invalid quotient'
            : 'cast from Field or Uint value to smaller Uint value failed',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint64 property: square root', () => {
  it('should return the integer square root and accept it', () => {
    fc.assert(
      fc.property(operand, (n) => {
        const r = pure.Uint64_sqrt(n);
        expect(r).toBe(isqrt(n));
        expect(r * r <= n && (r + 1n) * (r + 1n) > n).toBe(true);
        expect(() => pure.Uint64_verifySqrt(n, r)).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should return the root of a square exactly', () => {
    fc.assert(
      fc.property(root, (r) => {
        expect(pure.Uint64_sqrt(r * r)).toBe(r);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every root other than the integer square root', () => {
    fc.assert(
      fc.property(operand, root, (n, r) => {
        fc.pre(r !== isqrt(n));
        expect(() => pure.Uint64_verifySqrt(n, r)).toThrow(
          r > isqrt(n)
            ? 'Uint64: sqrt overestimate'
            : 'Uint64: sqrt underestimate',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint64 property: min and max', () => {
  it('should select an operand, commute and split the sum', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        const min = pure.Uint64_min(a, b);
        const max = pure.Uint64_max(a, b);
        expect(min <= a && min <= b && (min === a || min === b)).toBe(true);
        expect(max >= a && max >= b && (max === a || max === b)).toBe(true);
        expect(pure.Uint64_min(b, a)).toBe(min);
        expect(pure.Uint64_max(b, a)).toBe(max);
        expect(min + max).toBe(a + b);
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint64 property: impure wrappers', () => {
  let uint64: Uint64Simulator;

  beforeAll(async () => {
    uint64 = await Uint64Simulator.create();
  });

  it('should divide and verify through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(operand, divisor, async (a, b) => {
        const result = await uint64.divRem(a, b);
        expect(result).toStrictEqual({ quotient: a / b, remainder: a % b });
        expect(await uint64.verifyDivRem(a, b, result)).toStrictEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should root and verify through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(operand, async (n) => {
        const r = await uint64.sqrt(n);
        expect(r).toBe(isqrt(n));
        expect(await uint64.verifySqrt(n, r)).toStrictEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
