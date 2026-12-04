/**
 * Properties of the Uint64 module over generated operands.
 *
 * The unit suite states each claim at fixed points. This states them where
 * nobody chose: the results match `bigint` arithmetic, satisfy their own
 * defining inequalities, and no witness answer other than the right one
 * passes.
 *
 * `min` and `max` are pure and evaluate locally. The rest are impure on the
 * mock, so each call is a transaction on live and the properties run twice
 * there.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockUint64/contract/index.js';
import { Uint64Simulator } from './simulators/Uint64Simulator.js';
import { isqrt } from './witnesses/Uint64Witnesses.js';

const MAX = (1n << 64n) - 1n;
const ROOT_MAX = (1n << 32n) - 1n;

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 2_000;

/** A `Uint<64>`. */
const operand = fc.bigInt({ min: 0n, max: MAX });

/** A non-zero `Uint<64>`. */
const divisor = fc.bigInt({ min: 1n, max: MAX });

/** A `Uint<32>`. */
const root = fc.bigInt({ min: 0n, max: ROOT_MAX });

let uint64: Uint64Simulator;

beforeAll(async () => {
  uint64 = await Uint64Simulator.create();
});

describe('Uint64 property: min and max, pure circuits', () => {
  const min = pureCircuits.Uint64_min;
  const max = pureCircuits.Uint64_max;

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

  it('should commute', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        expect(min(a, b)).toBe(min(b, a));
        expect(max(a, b)).toBe(max(b, a));
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should split the operands: min + max = a + b', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        expect(min(a, b) + max(a, b)).toBe(a + b);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should return a for min(a, a) and max(a, a)', () => {
    fc.assert(
      fc.property(operand, (a) => {
        expect(min(a, a)).toBe(a);
        expect(max(a, a)).toBe(a);
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint64 property: division', () => {
  it('should return the bigint quotient and remainder from divRem', async () => {
    await fc.assert(
      fc.asyncProperty(operand, divisor, async (a, b) => {
        expect(await uint64.divRem(a, b)).toStrictEqual({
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
        const { quotient, remainder } = await uint64.divRem(a, b);
        expect(quotient * b + remainder).toBe(a);
        expect(remainder < b).toBe(true);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should return the quotient from div and the remainder from rem', async () => {
    await fc.assert(
      fc.asyncProperty(operand, divisor, async (a, b) => {
        expect(await uint64.div(a, b)).toBe(a / b);
        expect(await uint64.rem(a, b)).toBe(a % b);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should return whether b divides a from isMultiple', async () => {
    await fc.assert(
      fc.asyncProperty(operand, divisor, async (a, b) => {
        expect(await uint64.isMultiple(a, b)).toBe(a % b === 0n);
        expect(await uint64.isMultiple(a - (a % b), b)).toBe(true);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});

describe('Uint64 property: square root', () => {
  it('should return the integer square root from sqrt', async () => {
    await fc.assert(
      fc.asyncProperty(operand, async (n) => {
        expect(await uint64.sqrt(n)).toBe(isqrt(n));
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should return a root with root^2 <= n < (root + 1)^2', async () => {
    await fc.assert(
      fc.asyncProperty(operand, async (n) => {
        const r = await uint64.sqrt(n);
        expect(r * r <= n).toBe(true);
        expect((r + 1n) * (r + 1n) > n).toBe(true);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should return the root of a square exactly', async () => {
    await fc.assert(
      fc.asyncProperty(root, async (r) => {
        expect(await uint64.sqrt(r * r)).toBe(r);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});

describe('Uint64 property: no other witness answer passes', () => {
  afterEach(async () => {
    await uint64.beHonest();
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
          await uint64.lieDivRem({ quotient, remainder });

          await expect(uint64.divRem(a, b)).rejects.toThrow(
            remainder < b
              ? 'Uint64: invalid quotient'
              : 'Uint64: invalid remainder',
          );
        },
      ),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should reject every root other than the integer square root', async () => {
    await fc.assert(
      fc.asyncProperty(operand, root, async (n, r) => {
        fc.pre(r !== isqrt(n));
        await uint64.lieSqrt(r);

        await expect(uint64.sqrt(n)).rejects.toThrow(
          r > isqrt(n)
            ? 'Uint64: sqrt overestimate'
            : 'Uint64: sqrt underestimate',
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
