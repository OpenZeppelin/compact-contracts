import { beforeAll, describe, expect, it } from 'vitest';
import {
  expectRejection,
  rejectionIncludes,
} from '#test-utils/assertions/rejection.js';
import {
  circuitSurface,
  readContractInfo,
  type StructTypeInfo,
} from '#test-utils/compiler/contractInfo.js';
import {
  type DivRem,
  type Limbs,
  Uint128Simulator,
  type Uint256,
} from './simulators/Uint128Simulator.js';

const M = 1n << 128n;
const MAX = M - 1n;
const M64 = 1n << 64n;
const MAX64 = M64 - 1n;

/** The field modulus: the `Field` sums in the division checks wrap at this value. */
const P =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n;

const ARTIFACT = 'math/test/mocks/MockUint128';

/** The bindings' type error for an argument of `2^128`, one past `Uint<128>`. */
const OUT_OF_RANGE = `expected value of type Uint<0..${M}> but received ${M}n`;

/** The runtime's error for a cast of `value` to a `Uint` that cannot hold it. */
const castFailed = (value: bigint, max: bigint): string =>
  `cast from Field or Uint value to smaller Uint value failed: ${value} is greater than ${max}`;

const OVERFLOW = 'Uint128: multiplication overflow';

/** `x` as a `Uint256`. */
const u = (x: bigint): Uint256 => ({ low: x & MAX, high: x >> 128n });

/** `[a, b]`, factors of the full product. */
const WIDE: readonly (readonly [bigint, bigint])[] = [
  [0n, 0n],
  [0n, MAX],
  [1n, MAX],
  [MAX, 1n],
  [3n, 5n],
  [MAX64, MAX64],
  [M64, M64],
  [MAX64, M64],
  [1n << 127n, 2n],
  [MAX, 2n],
  [MAX, MAX],
  [3n << 126n, 3n << 126n],
  [MAX, 3n << 126n],
  [(1n << 100n) + 7n, (1n << 90n) + 3n],
];

let uint128: Uint128Simulator;

/** `[x, low, high]`. */
const SPLITS: readonly (readonly [bigint, bigint, bigint])[] = [
  [0n, 0n, 0n],
  [1n, 1n, 0n],
  [MAX64, MAX64, 0n],
  [M64, 0n, 1n],
  [M64 + 5n, 5n, 1n],
  [1n << 127n, 0n, 1n << 63n],
  [MAX - 1n, MAX64 - 1n, MAX64],
  [MAX, MAX64, MAX64],
];

/** `[a, b, product]`, products that fit. */
const PRODUCTS: readonly (readonly [bigint, bigint, bigint])[] = [
  [0n, 0n, 0n],
  [0n, MAX, 0n],
  [MAX, 0n, 0n],
  [1n, MAX, MAX],
  [MAX, 1n, MAX],
  [3n, 5n, 15n],
  [MAX64, MAX64, MAX64 * MAX64],
  [M64, MAX64, M64 * MAX64],
  [MAX64, M64, M64 * MAX64],
  [1n << 127n, 1n, 1n << 127n],
  [(1n << 127n) - 1n, 2n, M - 2n],
  [1n << 96n, (1n << 32n) - 1n, (1n << 96n) * ((1n << 32n) - 1n)],
];

/** `[a, b, message]`, products that overflow, and how each fails. */
const OVERFLOWS: readonly (readonly [bigint, bigint, string])[] = [
  [M64, M64, OVERFLOW],
  [MAX, MAX, OVERFLOW],
  [M64 + 1n, M64, OVERFLOW],
  [1n << 127n, 2n, castFailed(M, MAX)],
  [2n, 1n << 127n, castFailed(M, MAX)],
  [MAX, 2n, castFailed(2n * MAX, MAX)],
  [2n, MAX, castFailed(2n * MAX, MAX)],
  [1n << 96n, 1n << 32n, castFailed(M, MAX)],
  [MAX64, (1n << 65n) - 1n, castFailed(MAX64 * ((1n << 65n) - 1n), MAX)],
];

/** `[a, b, quotient, remainder]`. */
const DIVISIONS: readonly (readonly [bigint, bigint, bigint, bigint])[] = [
  [0n, 1n, 0n, 0n],
  [1n, 1n, 1n, 0n],
  [6n, 3n, 2n, 0n],
  [7n, 3n, 2n, 1n],
  [3n, 7n, 0n, 3n],
  [M64 + 5n, M64, 1n, 5n],
  [0n, MAX, 0n, 0n],
  [MAX - 1n, MAX, 0n, MAX - 1n],
  [MAX, 1n, MAX, 0n],
  [MAX, 2n, (1n << 127n) - 1n, 1n],
  [MAX, 3n, MAX / 3n, 0n],
  [MAX, M64, MAX64, MAX64],
  [MAX, 1n << 127n, 1n, (1n << 127n) - 1n],
  [MAX, MAX, 1n, 0n],
  [1n << 127n, 1n << 63n, M64, 0n],
  [1n << 127n, 1n << 127n, 1n, 0n],
];

/** `[n, root]`. */
const ROOTS: readonly (readonly [bigint, bigint])[] = [
  [0n, 0n],
  [1n, 1n],
  [2n, 1n],
  [3n, 1n],
  [4n, 2n],
  [8n, 2n],
  [9n, 3n],
  [15n, 3n],
  [16n, 4n],
  [99n, 9n],
  [100n, 10n],
  [MAX64, (1n << 32n) - 1n],
  [M64, 1n << 32n],
  [(1n << 126n) - 1n, (1n << 63n) - 1n],
  [1n << 126n, 1n << 63n],
  [MAX64 * MAX64 - 1n, MAX64 - 1n],
  [MAX64 * MAX64, MAX64],
  [MAX64 * MAX64 + 1n, MAX64],
  [MAX, MAX64],
];

/** `[a, b, min, max]`. */
const EXTREMES: readonly (readonly [bigint, bigint, bigint, bigint])[] = [
  [0n, 0n, 0n, 0n],
  [0n, 1n, 0n, 1n],
  [1n, 0n, 0n, 1n],
  [7n, 7n, 7n, 7n],
  [3n, 7n, 3n, 7n],
  [7n, 3n, 3n, 7n],
  [MAX64, M64, MAX64, M64],
  [0n, MAX, 0n, MAX],
  [MAX, 0n, 0n, MAX],
  [MAX - 1n, MAX, MAX - 1n, MAX],
  [MAX, MAX, MAX, MAX],
];

/** `[x, limbs]`: limbs below `2^64` that do not recombine to `x`. */
const LIMBS_LIES: readonly (readonly [bigint, Limbs])[] = [
  [0n, { low: 1n, high: 0n }],
  [0n, { low: 0n, high: 1n }],
  [M64 + 5n, { low: 6n, high: 1n }],
  [M64 + 5n, { low: 5n, high: 2n }],
  [M64 + 5n, { low: 5n, high: 0n }],
  [M64 + 5n, { low: 1n, high: 5n }],
  [M64 + 5n, { low: 0n, high: 0n }],
  [MAX, { low: MAX64 - 1n, high: MAX64 }],
  [MAX, { low: MAX64, high: MAX64 - 1n }],
];

/** `[a, b, result]`: pairs whose remainder is not below the divisor. */
const REMAINDER_LIES: readonly (readonly [bigint, bigint, DivRem])[] = [
  [7n, 3n, { quotient: 2n, remainder: 3n }],
  [7n, 3n, { quotient: 2n, remainder: 4n }],
  [7n, 3n, { quotient: 0n, remainder: 7n }],
  [7n, 3n, { quotient: 2n, remainder: MAX }],
  [0n, 5n, { quotient: 0n, remainder: 5n }],
  [MAX, 1n, { quotient: MAX - 1n, remainder: 1n }],
  [MAX, MAX, { quotient: 0n, remainder: MAX }],
  [MAX, M64, { quotient: MAX64, remainder: M64 }],
];

/** `[a, b, result]`: pairs with a remainder below the divisor that do not recombine to `a`. */
const QUOTIENT_LIES: readonly (readonly [bigint, bigint, DivRem])[] = [
  [7n, 3n, { quotient: 1n, remainder: 1n }],
  [7n, 3n, { quotient: 1n, remainder: 2n }],
  [7n, 3n, { quotient: 2n, remainder: 0n }],
  [7n, 3n, { quotient: 2n, remainder: 2n }],
  [7n, 3n, { quotient: 3n, remainder: 1n }],
  [7n, 3n, { quotient: MAX, remainder: 1n }],
  [0n, 5n, { quotient: 1n, remainder: 0n }],
  [MAX, 1n, { quotient: MAX - 1n, remainder: 0n }],
  [MAX, 2n, { quotient: 1n << 127n, remainder: 0n }],
  [MAX, M64, { quotient: MAX64 - 1n, remainder: MAX64 }],
  [MAX, M64, { quotient: M64, remainder: 0n }],
  [MAX, 1n << 127n, { quotient: 2n, remainder: 0n }],
  [MAX, MAX, { quotient: 2n, remainder: 0n }],
];

/**
 * The pair `(q, r)` with `r < b` whose `Field` sum `q * b + r` wraps to
 * `a`: `q * b + r == a + p`. It exists whenever `(a + p) / b` fits a
 * `Uint<128>`, for every divisor from about `0.9 * 2^127` upwards.
 */
const wrappedPair = (a: bigint, b: bigint): DivRem => {
  const remainder = (a + P) % b;
  return { quotient: (a + P - remainder) / b, remainder };
};

/** `[a, b]` with a wrapped pair that fits the argument type. */
const WRAPPED: readonly (readonly [bigint, bigint])[] = [
  [0n, MAX],
  [7n, MAX],
  [MAX, MAX],
  [0n, 1n << 127n],
  [MAX, (1n << 127n) + 1n],
  [1n << 100n, MAX - (1n << 60n)],
];

/** `[n, root]`: roots whose square exceeds the radicand. */
const OVERESTIMATES: readonly (readonly [bigint, bigint])[] = [
  [0n, 1n],
  [3n, 2n],
  [10n, 4n],
  [10n, MAX64],
  [MAX64 * MAX64 - 1n, MAX64],
  [(1n << 126n) - 1n, 1n << 63n],
];

/** `[n, root]`: roots whose successor's square does not exceed the radicand. */
const UNDERESTIMATES: readonly (readonly [bigint, bigint])[] = [
  [1n, 0n],
  [4n, 1n],
  [10n, 0n],
  [10n, 2n],
  [M64, (1n << 32n) - 1n],
  [MAX64 * MAX64, MAX64 - 1n],
  [MAX, MAX64 - 1n],
  [MAX, 0n],
];

beforeAll(async () => {
  uint128 = await Uint128Simulator.create();
});

describe('Uint128', () => {
  describe('toLimbs', () => {
    for (const [x, low, high] of SPLITS) {
      it(`should split ${x} into ${low} and ${high}`, async () => {
        expect(await uint128.toLimbs(x)).toStrictEqual({ low, high });
      });
    }

    it('should reject 2^128', async () => {
      await expectRejection(uint128.toLimbs(M), OUT_OF_RANGE);
    });
  });

  describe('verifyLimbs', () => {
    for (const [x, low, high] of SPLITS) {
      it(`should accept ${low} and ${high} for ${x}`, async () => {
        expect(await uint128.verifyLimbs(x, { low, high })).toStrictEqual([]);
      });
    }

    for (const [x, limbs] of LIMBS_LIES) {
      it(`should reject ${limbs.low} and ${limbs.high} for ${x}`, async () => {
        await expectRejection(
          uint128.verifyLimbs(x, limbs),
          'Uint128: invalid limbs',
        );
      });
    }

    // `low = x, high = 0` recombines to `x` but does not fit a `Uint<64>`.
    it('should reject a low limb outside Uint<64>', async () => {
      const error = await expectRejection(
        uint128.verifyLimbs(M64 + 5n, { low: M64 + 5n, high: 0n }),
        'expected value of type struct Limbs',
      );
      expect(rejectionIncludes(error, `${M64 + 5n}n`)).toBe(true);
    });

    it('should reject a high limb outside Uint<64>', async () => {
      const error = await expectRejection(
        uint128.verifyLimbs(M64 + 5n, { low: 5n, high: M64 }),
        'expected value of type struct Limbs',
      );
      expect(rejectionIncludes(error, `${M64}n`)).toBe(true);
    });
  });

  describe('mul', () => {
    for (const [a, b] of WIDE) {
      it(`should return the full product of ${a} and ${b}`, async () => {
        expect(await uint128.mul(a, b)).toStrictEqual(u(a * b));
      });
    }

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.mul(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint128.mul(1n, M), OUT_OF_RANGE);
    });
  });

  describe('verifyMul', () => {
    for (const [a, b] of WIDE) {
      it(`should accept the full product of ${a} and ${b}`, async () => {
        expect(await uint128.verifyMul(a, b, u(a * b))).toStrictEqual([]);
      });
    }

    // Products off by one, and off by a multiple of the field modulus, which
    // satisfy the Field equation and are caught by the high-limb bound.
    for (const [a, b] of WIDE) {
      const product = a * b;
      const lies = [
        product + 1n,
        product - 1n,
        product + P,
        product - P,
        product + 2n * P,
      ].filter((lie) => lie >= 0n && lie < 1n << 256n && lie !== product);

      for (const lie of lies) {
        it(`should reject ${lie} as the product of ${a} and ${b}`, async () => {
          await expectRejection(
            uint128.verifyMul(a, b, u(lie)),
            'Uint128: invalid product',
          );
        });
      }
    }

    it('should reject a limb outside Uint<128>', async () => {
      const error = await expectRejection(
        uint128.verifyMul(1n, 1n, { low: 1n, high: M }),
        'expected value of type struct Uint256',
      );
      expect(rejectionIncludes(error, `${M}n`)).toBe(true);
    });
  });

  describe('mulChecked', () => {
    for (const [a, b, product] of PRODUCTS) {
      it(`should return ${product} for ${a} * ${b}`, async () => {
        expect(await uint128.mulChecked(a, b)).toBe(product);
      });
    }

    for (const [a, b, message] of OVERFLOWS) {
      it(`should fail on ${a} * ${b}`, async () => {
        await expectRejection(uint128.mulChecked(a, b), message);
      });
    }

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.mulChecked(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint128.mulChecked(1n, M), OUT_OF_RANGE);
    });
  });

  describe('divRem', () => {
    for (const [a, b, quotient, remainder] of DIVISIONS) {
      it(`should return ${quotient} remainder ${remainder} for ${a} / ${b}`, async () => {
        expect(await uint128.divRem(a, b)).toStrictEqual({
          quotient,
          remainder,
        });
      });
    }

    for (const a of [0n, 1n, MAX]) {
      it(`should fail on a zero divisor for ${a}`, async () => {
        await expectRejection(
          uint128.divRem(a, 0n),
          'Uint128: division by zero',
        );
      });
    }

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.divRem(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint128.divRem(1n, M), OUT_OF_RANGE);
    });
  });

  describe('verifyDivRem', () => {
    for (const [a, b, quotient, remainder] of DIVISIONS) {
      it(`should accept ${quotient} remainder ${remainder} for ${a} / ${b}`, async () => {
        expect(
          await uint128.verifyDivRem(a, b, { quotient, remainder }),
        ).toStrictEqual([]);
      });
    }

    for (const [a, b, result] of REMAINDER_LIES) {
      it(`should reject ${result.quotient} remainder ${result.remainder} for ${a} / ${b}`, async () => {
        await expectRejection(
          uint128.verifyDivRem(a, b, result),
          'Uint128: invalid remainder',
        );
      });
    }

    for (const [a, b, result] of QUOTIENT_LIES) {
      it(`should reject ${result.quotient} remainder ${result.remainder} for ${a} / ${b}`, async () => {
        await expectRejection(
          uint128.verifyDivRem(a, b, result),
          'Uint128: invalid quotient',
        );
      });
    }

    for (const [a, b] of WRAPPED) {
      const result = wrappedPair(a, b);

      it(`should reject the pair whose Field sum wraps to ${a} for divisor ${b}`, async () => {
        // The pair fits the argument type and passes the remainder check, and
        // its sum equals `a` modulo the field. Only the `2^64` bound rejects it.
        expect(result.quotient < M).toBe(true);
        expect(result.remainder < b).toBe(true);
        expect((result.quotient * b + result.remainder) % P).toBe(a % P);
        expect(result).not.toStrictEqual({ quotient: a / b, remainder: a % b });

        await expectRejection(
          uint128.verifyDivRem(a, b, result),
          'Uint128: invalid quotient',
        );
      });
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(
        uint128.verifyDivRem(7n, 0n, { quotient: 0n, remainder: 0n }),
        'Uint128: division by zero',
      );
    });

    it('should reject a quotient outside Uint<128>', async () => {
      const error = await expectRejection(
        uint128.verifyDivRem(7n, 3n, { quotient: M, remainder: 1n }),
        'expected value of type struct DivRem',
      );
      expect(rejectionIncludes(error, `${M}n`)).toBe(true);
    });

    it('should reject a remainder outside Uint<128>', async () => {
      const error = await expectRejection(
        uint128.verifyDivRem(7n, 3n, { quotient: 2n, remainder: M }),
        'expected value of type struct DivRem',
      );
      expect(rejectionIncludes(error, `${M}n`)).toBe(true);
    });
  });

  describe('div', () => {
    for (const [a, b, quotient] of DIVISIONS) {
      it(`should return ${quotient} for ${a} / ${b}`, async () => {
        expect(await uint128.div(a, b)).toBe(quotient);
      });
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(uint128.div(7n, 0n), 'Uint128: division by zero');
    });
  });

  describe('verifyDiv', () => {
    for (const [a, b, quotient] of DIVISIONS) {
      it(`should accept ${quotient} for ${a} / ${b}`, async () => {
        expect(await uint128.verifyDiv(a, b, quotient)).toStrictEqual([]);
      });
    }

    for (const [a, b, quotient] of DIVISIONS) {
      if (quotient === 0n) {
        continue;
      }

      it(`should reject ${quotient - 1n} for ${a} / ${b}`, async () => {
        await expectRejection(
          uint128.verifyDiv(a, b, quotient - 1n),
          'Uint128: invalid quotient',
        );
      });
    }

    // One past the quotient makes `quotient * b` exceed `a`, so the
    // remainder wraps and fails the cast, unless the `2^64` bound rejects
    // the pair first.
    for (const [a, b, quotient] of DIVISIONS) {
      if (quotient === MAX) {
        continue;
      }

      it(`should reject ${quotient + 1n} for ${a} / ${b}`, async () => {
        await expectRejection(
          uint128.verifyDiv(a, b, quotient + 1n),
          quotient + 1n >= M64 && b >= M64
            ? 'Uint128: invalid quotient'
            : 'cast from Field or Uint value to smaller Uint value failed',
        );
      });
    }

    for (const [a, b] of WRAPPED) {
      it(`should reject the quotient whose Field product wraps for ${a} / ${b}`, async () => {
        await expectRejection(
          uint128.verifyDiv(a, b, wrappedPair(a, b).quotient),
          'Uint128: invalid quotient',
        );
      });
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(
        uint128.verifyDiv(7n, 0n, 0n),
        'Uint128: division by zero',
      );
    });

    it('should reject 2^128 as the quotient', async () => {
      await expectRejection(uint128.verifyDiv(7n, 3n, M), OUT_OF_RANGE);
    });
  });

  describe('rem', () => {
    for (const [a, b, , remainder] of DIVISIONS) {
      it(`should return ${remainder} for ${a} mod ${b}`, async () => {
        expect(await uint128.rem(a, b)).toBe(remainder);
      });
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(uint128.rem(7n, 0n), 'Uint128: division by zero');
    });
  });

  describe('sqrt', () => {
    for (const [n, root] of ROOTS) {
      it(`should return ${root} for ${n}`, async () => {
        expect(await uint128.sqrt(n)).toBe(root);
      });
    }

    it('should reject 2^128 as the radicand', async () => {
      await expectRejection(uint128.sqrt(M), OUT_OF_RANGE);
    });
  });

  describe('verifySqrt', () => {
    for (const [n, root] of ROOTS) {
      it(`should accept ${root} for ${n}`, async () => {
        expect(await uint128.verifySqrt(n, root)).toStrictEqual([]);
      });
    }

    for (const [n, root] of OVERESTIMATES) {
      it(`should reject ${root} as the root of ${n}`, async () => {
        await expectRejection(
          uint128.verifySqrt(n, root),
          'Uint128: sqrt overestimate',
        );
      });
    }

    for (const [n, root] of UNDERESTIMATES) {
      it(`should reject ${root} as the root of ${n}`, async () => {
        await expectRejection(
          uint128.verifySqrt(n, root),
          'Uint128: sqrt underestimate',
        );
      });
    }

    it('should reject a root outside Uint<64>', async () => {
      await expectRejection(
        uint128.verifySqrt(MAX, M64),
        `expected value of type Uint<0..${M64}> but received ${M64}n`,
      );
    });
  });

  describe('min', () => {
    for (const [a, b, min] of EXTREMES) {
      it(`should return ${min} for ${a} and ${b}`, async () => {
        expect(await uint128.min(a, b)).toBe(min);
      });
    }

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.min(M, 0n), OUT_OF_RANGE);
      await expectRejection(uint128.min(0n, M), OUT_OF_RANGE);
    });
  });

  describe('max', () => {
    for (const [a, b, , max] of EXTREMES) {
      it(`should return ${max} for ${a} and ${b}`, async () => {
        expect(await uint128.max(a, b)).toBe(max);
      });
    }

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.max(M, 0n), OUT_OF_RANGE);
      await expectRejection(uint128.max(0n, M), OUT_OF_RANGE);
    });
  });

  describe('pure re-exports', () => {
    it('should compute through the pure circuits', async () => {
      const pure = uint128.circuits.pure;

      expect(await pure.Uint128_toLimbs(M64 + 5n)).toStrictEqual({
        low: 5n,
        high: 1n,
      });
      expect(await pure.Uint128_mulChecked(3n, 5n)).toBe(15n);
      expect(await pure.Uint128_mul(MAX, MAX)).toStrictEqual(u(MAX * MAX));
      expect(await pure.Uint128_divRem(7n, 3n)).toStrictEqual({
        quotient: 2n,
        remainder: 1n,
      });
      expect(await pure.Uint128_div(7n, 3n)).toBe(2n);
      expect(await pure.Uint128_rem(7n, 3n)).toBe(1n);
      expect(await pure.Uint128_sqrt(10n)).toBe(3n);
      expect(await pure.Uint128_min(3n, 7n)).toBe(3n);
      expect(await pure.Uint128_max(3n, 7n)).toBe(7n);
    });

    it('should accept the right answers and reject the wrong ones', async () => {
      const pure = uint128.circuits.pure;

      expect(
        await pure.Uint128_verifyLimbs(M64 + 5n, { low: 5n, high: 1n }),
      ).toStrictEqual([]);
      expect(
        await pure.Uint128_verifyDivRem(7n, 3n, {
          quotient: 2n,
          remainder: 1n,
        }),
      ).toStrictEqual([]);
      expect(await pure.Uint128_verifyDiv(7n, 3n, 2n)).toStrictEqual([]);
      expect(
        await pure.Uint128_verifyMul(MAX, MAX, u(MAX * MAX)),
      ).toStrictEqual([]);
      expect(await pure.Uint128_verifySqrt(10n, 3n)).toStrictEqual([]);

      await expectRejection(
        pure.Uint128_verifyLimbs(M64 + 5n, { low: 6n, high: 1n }),
        'Uint128: invalid limbs',
      );
      await expectRejection(
        pure.Uint128_verifyDivRem(7n, 3n, { quotient: 1n, remainder: 1n }),
        'Uint128: invalid quotient',
      );
      await expectRejection(
        pure.Uint128_verifyDiv(7n, 3n, 1n),
        'Uint128: invalid quotient',
      );
      await expectRejection(
        pure.Uint128_verifyMul(MAX, MAX, u(MAX * MAX - P)),
        'Uint128: invalid product',
      );
      await expectRejection(
        pure.Uint128_verifySqrt(10n, 4n),
        'Uint128: sqrt overestimate',
      );
    });
  });

  describe('surface', () => {
    const structOf = (circuit: string): StructTypeInfo | undefined =>
      readContractInfo(ARTIFACT).circuits.find(
        ({ name }) => name === circuit,
      )?.['result-type'] as StructTypeInfo | undefined;

    it('should expose toLimbs(x): Limbs { low, high }', () => {
      const limbs = structOf('toLimbs');

      expect(limbs?.['type-name']).toBe('Struct');
      expect(limbs?.name).toBe('Limbs');
      expect(limbs?.elements.map(({ name }) => name)).toStrictEqual([
        'low',
        'high',
      ]);
    });

    it('should expose mul(a, b): Uint256 { low, high }', () => {
      const product = structOf('mul');

      expect(product?.['type-name']).toBe('Struct');
      expect(product?.name).toBe('Uint256');
      expect(product?.elements.map(({ name }) => name)).toStrictEqual([
        'low',
        'high',
      ]);
    });

    it('should expose divRem(a, b): DivRem { quotient, remainder }', () => {
      const divRem = structOf('divRem');

      expect(divRem?.['type-name']).toBe('Struct');
      expect(divRem?.name).toBe('DivRem');
      expect(divRem?.elements.map(({ name }) => name)).toStrictEqual([
        'quotient',
        'remainder',
      ]);
    });

    // `proof` is pinned from the compiler's metadata, not derived from
    // `pure`: compiler 0.36.0 flags these re-exports provable (each has an
    // impure wrapper here) while emitting no key for them, and flags the
    // `UintN` mock's re-exports and a pure circuit declared in a contract
    // `proof: false`. A change here is a compiler change to decide on.
    it('should re-export every circuit pure and wrap each one provably', () => {
      const names = [
        'div',
        'divRem',
        'max',
        'min',
        'mul',
        'mulChecked',
        'rem',
        'sqrt',
        'toLimbs',
        'verifyDiv',
        'verifyDivRem',
        'verifyLimbs',
        'verifyMul',
        'verifySqrt',
      ];

      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual([
        ...names.map((name) => ({
          name: `Uint128_${name}`,
          pure: true,
          proof: true,
        })),
        ...names.map((name) => ({ name, pure: false, proof: true })),
      ]);
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await uint128.divRem(7n, 3n);

      expect(await uint128.getPublicState()).toStrictEqual({});
    });
  });
});
