/**
 * Properties of every UintN circuit at 64, 128 and 248 bits, over generated
 * operands.
 *
 * The unit suite states each claim at fixed points. This states them where
 * nobody chose: every result matches `bigint` arithmetic, and every `verify`
 * circuit accepts that result and rejects any other, including the ones that
 * are right modulo the field modulus.
 *
 * Every circuit is pure, so most properties run on the artifact's pure
 * circuits with many runs. A few run through the mock's impure wrappers, the
 * circuits a live run proves, with fewer runs since each is a transaction
 * there.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIELD_MODULUS, isqrt, nthRoot } from '#test-utils/fixtures/math.js';
import { pureCircuits as pure64 } from '../../../artifacts/math/test/mocks/MockUintN64/contract/index.js';
import { pureCircuits as pure128 } from '../../../artifacts/math/test/mocks/MockUintN128/contract/index.js';
import { pureCircuits as pure248 } from '../../../artifacts/math/test/mocks/MockUintN248/contract/index.js';
import {
  UintN64Simulator,
  UintN128Simulator,
  UintN248Simulator,
} from './simulators/UintNFixedWidthSimulators.js';

type Simulator = Awaited<ReturnType<typeof UintN128Simulator.create>>;

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 50;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 1_000;

const CAST = 'cast from Field or Uint value to smaller Uint value failed';

/** `tryMul`'s result for a product that does not fit. */
const NONE = { is_some: false, value: 0n };

const WIDTHS = [
  {
    n: 64n,
    pure: pure64,
    create: async () =>
      (await UintN64Simulator.create()) as unknown as Simulator,
  },
  {
    n: 128n,
    pure: pure128,
    create: () => UintN128Simulator.create(),
  },
  {
    n: 248n,
    pure: pure248,
    create: async () =>
      (await UintN248Simulator.create()) as unknown as Simulator,
  },
];

/** Asserts `call` throws one of `reasons`. */
const expectThrowsOneOf = (call: () => unknown, reasons: string[]): void => {
  let message = 'nothing thrown';
  try {
    call();
  } catch (error) {
    message = String(error);
  }
  expect(
    reasons.some((reason) => message.includes(reason)),
    message,
  ).toBe(true);
};

for (const { n, pure, create } of WIDTHS) {
  const M = 1n << n;
  const MAX = M - 1n;
  const ROOT_MAX = (1n << (n / 2n)) - 1n;

  /** A `Uint<n>`, evenly spread, so almost always a long one. */
  const long = fc.bigInt({ min: 0n, max: MAX });

  /** A `Uint<n>` of any bit length. */
  const operand = fc
    .tuple(long, fc.bigInt({ min: 0n, max: n }))
    .map(([value, drop]) => value >> drop);

  /** A non-zero `Uint<n>` of any bit length. */
  const divisor = operand.map((value) => (value === 0n ? 1n : value));

  /** `[a, b]` with `a * b` below `2^n`. */
  const fittingFactors = divisor.chain((a) =>
    fc.tuple(fc.constant(a), fc.bigInt({ min: 0n, max: MAX / a })),
  );

  /** `[a, b]` with `a * b` at or above `2^n`. */
  const overflowingFactors = divisor
    .map((a) => (a === 1n ? 2n : a))
    .chain((a) =>
      fc.tuple(fc.constant(a), fc.bigInt({ min: MAX / a + 1n, max: MAX })),
    );

  const wide = (x: bigint) => ({ low: x % M, high: x / M });

  describe(`UintN<${n}> property`, () => {
    describe('constants, order and sums', () => {
      it('should return the largest operand from MAX', () => {
        expect(pure.UintN_MAX()).toBe(MAX);
      });

      it('should agree with bigint on min, max, add, sub and their wrapping forms', () => {
        fc.assert(
          fc.property(operand, operand, (a, b) => {
            const [smaller, larger] = a < b ? [a, b] : [b, a];
            expect(pure.UintN_min(a, b)).toBe(smaller);
            expect(pure.UintN_max(a, b)).toBe(larger);
            expect(pure.UintN_wrappingAdd(a, b)).toBe((a + b) % M);
            expect(pure.UintN_wrappingSub(a, b)).toBe((a - b + M) % M);

            if (a + b < M) {
              expect(pure.UintN_add(a, b)).toBe(a + b);
              expect(pure.UintN_sub(a + b, b)).toBe(a);
            } else {
              expect(() => pure.UintN_add(a, b)).toThrow(
                `${CAST}: ${a + b} is greater than ${MAX}`,
              );
            }

            if (a >= b) {
              expect(pure.UintN_sub(a, b)).toBe(a - b);
            } else {
              expect(() => pure.UintN_sub(a, b)).toThrow(
                'UintN: subtraction underflow',
              );
            }
          }),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);
    });

    describe('multiplication', () => {
      it('should return a product that fits, either way round', () => {
        fc.assert(
          fc.property(fittingFactors, ([a, b]) => {
            for (const [x, y] of [
              [a, b],
              [b, a],
            ]) {
              expect(pure.UintN_mul(x, y)).toBe(a * b);
              expect(pure.UintN_tryMul(x, y)).toStrictEqual({
                is_some: true,
                value: a * b,
              });
            }
          }),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);

      it('should fail from mul and return none from tryMul on a product that does not', () => {
        fc.assert(
          fc.property(overflowingFactors, ([a, b]) => {
            for (const [x, y] of [
              [a, b],
              [b, a],
            ]) {
              expectThrowsOneOf(
                () => pure.UintN_mul(x, y),
                [
                  'UintN: multiplication overflow',
                  `${CAST}: ${a * b} is greater than ${MAX}`,
                ],
              );
              expect(pure.UintN_tryMul(x, y)).toStrictEqual(NONE);
            }
          }),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);

      it('should return the full product from wideningMul', () => {
        fc.assert(
          fc.property(operand, operand, long, long, (a, b, c, d) => {
            expect(pure.UintN_wideningMul(a, b)).toStrictEqual(wide(a * b));
            expect(pure.UintN_wideningMul(c, d)).toStrictEqual(wide(c * d));
          }),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);

      if (n > 128n) {
        it('should fail from verifyWideningMul on every product', () => {
          fc.assert(
            fc.property(operand, operand, (a, b) => {
              expect(() =>
                pure.UintN_verifyWideningMul(a, b, wide(a * b)),
              ).toThrow('UintN: N must be at most 128');
            }),
            { numRuns: 20 },
          );
        });
      } else {
        it('should accept the full product and reject any other, also one a multiple of p away', () => {
          fc.assert(
            fc.property(long, long, long, long, (a, b, low, high) => {
              const product = a * b;
              expect(
                pure.UintN_verifyWideningMul(a, b, wide(product)),
              ).toStrictEqual([]);

              const lies = [
                high * M + low,
                product + 1n,
                product - 1n,
                product + FIELD_MODULUS,
                product - FIELD_MODULUS,
                product + 2n * FIELD_MODULUS,
                product - 2n * FIELD_MODULUS,
              ].filter((lie) => lie >= 0n && lie < M * M && lie !== product);
              for (const lie of lies) {
                expect(() =>
                  pure.UintN_verifyWideningMul(a, b, wide(lie)),
                ).toThrow('UintN: invalid product');
              }
            }),
            { numRuns: PURE_RUNS },
          );
        }, 60_000);
      }
    });

    describe('division', () => {
      it('should return the quotient and remainder and accept them', () => {
        fc.assert(
          fc.property(operand, divisor, (a, b) => {
            const result = { quotient: a / b, remainder: a % b };
            expect(pure.UintN_divRem(a, b)).toStrictEqual(result);
            expect(pure.UintN_div(a, b)).toBe(result.quotient);
            expect(pure.UintN_rem(a, b)).toBe(result.remainder);
            expect(pure.UintN_verifyDivRem(a, b, result)).toStrictEqual([]);
            expect(pure.UintN_verifyDiv(a, b, result.quotient)).toStrictEqual(
              [],
            );
          }),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);

      it('should reject every other quotient and remainder', () => {
        fc.assert(
          fc.property(
            operand,
            divisor,
            operand,
            operand,
            (a, b, quotient, remainder) => {
              fc.pre(quotient !== a / b);
              const below = remainder % b;

              expect(() =>
                pure.UintN_verifyDivRem(a, b, { quotient, remainder: below }),
              ).toThrow('UintN: invalid quotient');
              if (remainder >= b) {
                expect(() =>
                  pure.UintN_verifyDivRem(a, b, { quotient, remainder }),
                ).toThrow('UintN: invalid remainder');
              }
              expectThrowsOneOf(
                () => pure.UintN_verifyDiv(a, b, quotient),
                quotient < a / b
                  ? ['UintN: invalid quotient']
                  : ['UintN: invalid quotient', CAST],
              );
            },
          ),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);

      // Below 127 bits no quotient and divisor reach the field modulus.
      if (n >= 128n) {
        it('should reject the pair and the quotient whose Field sum wraps to the dividend', () => {
          const wideDivisor = fc.bigInt({ min: M / 2n, max: MAX });
          const multiple = fc.bigInt({
            min: 1n,
            max: ((M / 2n) * MAX) / FIELD_MODULUS / 2n + 1n,
          });

          fc.assert(
            fc.property(operand, wideDivisor, multiple, (a, b, k) => {
              const sum = a + k * FIELD_MODULUS;
              const result = { quotient: sum / b, remainder: sum % b };
              fc.pre(result.quotient < M);
              expect(
                (result.quotient * b + result.remainder) % FIELD_MODULUS,
              ).toBe(a % FIELD_MODULUS);

              expect(() => pure.UintN_verifyDivRem(a, b, result)).toThrow(
                'UintN: invalid quotient',
              );
              expect(() => pure.UintN_verifyDiv(a, b, result.quotient)).toThrow(
                'UintN: invalid quotient',
              );
            }),
            { numRuns: PURE_RUNS },
          );
        }, 60_000);
      }
    });

    describe('power', () => {
      const exponent = fc.bigInt({ min: 0n, max: 255n });

      it('should return a power that fits', () => {
        const fitting = exponent.chain((e) =>
          fc.tuple(
            fc.bigInt({ min: 0n, max: e === 0n ? MAX : nthRoot(MAX, e) }),
            fc.constant(e),
          ),
        );

        fc.assert(
          fc.property(fitting, ([base, e]) => {
            expect(pure.UintN_pow(base, e)).toBe(base ** e);
          }),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);

      it('should fail on a power that does not', () => {
        const overflowing = fc
          .bigInt({ min: 2n, max: 255n })
          .chain((e) =>
            fc.tuple(
              fc.oneof(
                fc.constant(nthRoot(MAX, e) + 1n),
                fc.bigInt({ min: nthRoot(MAX, e) + 1n, max: MAX }),
              ),
              fc.constant(e),
            ),
          );

        fc.assert(
          fc.property(overflowing, ([base, e]) => {
            expectThrowsOneOf(
              () => pure.UintN_pow(base, e),
              n < 128n ? [CAST] : ['UintN: multiplication overflow', CAST],
            );
          }),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);
    });

    describe('square root', () => {
      it('should return the integer square root and accept it', () => {
        fc.assert(
          fc.property(operand, (value) => {
            const root = pure.UintN_sqrt(value);
            expect(root).toBe(isqrt(value));
            expect(pure.UintN_verifySqrt(value, root)).toStrictEqual([]);
          }),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);

      it('should step at every square', () => {
        fc.assert(
          fc.property(fc.bigInt({ min: 1n, max: ROOT_MAX }), (root) => {
            expect(pure.UintN_sqrt(root * root)).toBe(root);
            expect(pure.UintN_sqrt(root * root - 1n)).toBe(root - 1n);
          }),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);

      it('should reject every root other than the integer square root', () => {
        fc.assert(
          fc.property(
            operand,
            fc.bigInt({ min: 0n, max: ROOT_MAX }),
            long,
            (value, root, any) => {
              const lies = [
                root,
                any,
                isqrt(value) - 1n,
                isqrt(value) + 1n,
              ].filter((lie) => lie >= 0n && lie !== isqrt(value));
              for (const lie of lies) {
                expect(() => pure.UintN_verifySqrt(value, lie)).toThrow(
                  lie >= 1n << 124n
                    ? CAST
                    : lie > isqrt(value)
                      ? 'UintN: sqrt overestimate'
                      : 'UintN: sqrt underestimate',
                );
              }
            },
          ),
          { numRuns: PURE_RUNS },
        );
      }, 60_000);
    });

    describe('impure wrappers', () => {
      let uint: Simulator['circuits']['impure'];

      beforeAll(async () => {
        uint = (await create()).circuits.impure;
      });

      it('should multiply through the wrappers a live run proves', async () => {
        await fc.assert(
          fc.asyncProperty(operand, operand, async (a, b) => {
            const product = a * b;
            expect(await uint.wideningMul(a, b)).toStrictEqual(wide(product));
            expect(await uint.tryMul(a, b)).toStrictEqual(
              product < M ? { is_some: true, value: product } : NONE,
            );
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should raise to a power through the wrapper a live run proves', async () => {
        const exponent = fc.bigInt({ min: 1n, max: 18n });

        await fc.assert(
          fc.asyncProperty(operand, exponent, async (value, e) => {
            const base = value % (nthRoot(MAX, e) + 1n);
            expect(await uint.pow(base, e)).toBe(base ** e);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should divide and verify through the wrappers a live run proves', async () => {
        await fc.assert(
          fc.asyncProperty(operand, divisor, async (a, b) => {
            const result = await uint.divRem(a, b);
            expect(result).toStrictEqual({ quotient: a / b, remainder: a % b });
            expect(await uint.verifyDivRem(a, b, result)).toStrictEqual([]);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should root and verify through the wrappers a live run proves', async () => {
        await fc.assert(
          fc.asyncProperty(operand, async (value) => {
            const root = await uint.sqrt(value);
            expect(root).toBe(isqrt(value));
            expect(await uint.verifySqrt(value, root)).toStrictEqual([]);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });
    });
  });
}
