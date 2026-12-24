/**
 * Every UintN circuit at 64, 128 and 248 bits, on one table of inputs.
 *
 * 64 bits keeps every product below the field modulus, 128 bits is the widest
 * that takes the narrow division and full product, and 248 bits is the widest
 * `Uint` there is. The widths in between and below are in `UintN.unit.test.ts`.
 */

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
import { FIELD_MODULUS, isqrt, nthRoot } from '#test-utils/fixtures/math.js';
import {
  UintN64Simulator,
  UintN128Simulator,
  UintN248Simulator,
} from './simulators/UintNFixedWidthSimulators.js';

type DivRem = { quotient: bigint; remainder: bigint };

type Simulator = Awaited<ReturnType<typeof UintN128Simulator.create>>;

type Width = {
  n: bigint;
  create: () => Promise<Simulator>;
};

// The impure circuits have the same names and types at every width.
const WIDTHS: Width[] = [
  {
    n: 64n,
    create: async () =>
      (await UintN64Simulator.create()) as unknown as Simulator,
  },
  {
    n: 128n,
    create: () => UintN128Simulator.create(),
  },
  {
    n: 248n,
    create: async () =>
      (await UintN248Simulator.create()) as unknown as Simulator,
  },
];

const CAST = 'cast from Field or Uint value to smaller Uint value failed';

/** The runtime's error for a cast of `value` to a `Uint` that cannot hold it. */
const castFailed = (value: bigint, max: bigint): string =>
  `${CAST}: ${value} is greater than ${max}`;

/** The bindings' type error for an argument of `M`, one past its `Uint`. */
const outOfRange = (M: bigint): string =>
  `expected value of type Uint<0..${M}> but received ${M}n`;

/** `mul` and `pow`'s errors for a result that does not fit. */
const OVERFLOW = 'UintN: multiplication overflow';

/** `tryMul`'s result for a product that does not fit. */
const NONE = { is_some: false, value: 0n };

/** Asserts `call` rejects with one of `reasons`. */
const expectRejectionWithOneOf = async (
  call: Promise<unknown>,
  reasons: string[],
): Promise<void> => {
  const error = await expectRejection(call, '');
  expect(reasons.some((reason) => rejectionIncludes(error, reason))).toBe(true);
};

/** The rows of `rows` that fit a `Uint` of at most `max`, without repeats. */
const distinct = <Row extends readonly bigint[]>(
  rows: readonly Row[],
  max: bigint,
): Row[] =>
  rows.filter(
    (row, index) =>
      row.every((value) => value >= 0n && value <= max) &&
      rows.findIndex((other) => other.join() === row.join()) === index,
  );

/** `2^n`, its maximum, half of it, and the largest root with its successor. */
const bounds = (n: bigint) => {
  const M = 1n << n;
  const H = 1n << (n / 2n);
  return { M, MAX: M - 1n, half: M / 2n, H, TOP: H - 1n };
};

/** The smallest value whose square exceeds the field modulus. */
const WRAPPING_FACTOR = isqrt(FIELD_MODULUS) + 1n;

/** `[a, b]`, factors on both sides of a `Uint<n>` product. */
const factors = (n: bigint): (readonly [bigint, bigint])[] => {
  const { MAX, half, H, TOP } = bounds(n);
  const long = 1n << ((3n * n) / 4n);
  const short = 1n << (n / 4n);
  return distinct(
    [
      [0n, 0n],
      [0n, MAX],
      [MAX, 0n],
      [1n, MAX],
      [MAX, 1n],
      [3n, 5n],
      [TOP, TOP],
      [H, TOP],
      [TOP, H],
      [half, 1n],
      [half - 1n, 2n],
      [long, short - 1n],
      // From here on the product does not fit.
      [H, H],
      [H + 1n, H],
      [half, 2n],
      [2n, half],
      [MAX, 2n],
      [2n, MAX],
      [long, short],
      [TOP, 2n * H - 1n],
      [3n << (n - 2n), 3n << (n - 2n)],
      [MAX, 3n << (n - 2n)],
      [MAX, MAX - 1n],
      [MAX, MAX],
      // The product is just above the field modulus, so it wraps to a small
      // value. Only a check made before the multiplication can tell.
      [WRAPPING_FACTOR, WRAPPING_FACTOR],
      ...[1n, 100n].map(
        (k) => [MAX, (k * FIELD_MODULUS + MAX - 1n) / MAX] as const,
      ),
    ],
    MAX,
  );
};

/** `[base, exponent]`, powers on both sides of `2^n`. */
const powers = (n: bigint): (readonly [bigint, bigint])[] => {
  const { MAX } = bounds(n);
  return distinct(
    [
      [0n, 0n],
      [0n, 255n],
      [1n, 255n],
      [MAX, 0n],
      [MAX, 1n],
      [2n, n - 1n],
      // The largest base whose power fits, and the next one.
      ...[2n, 3n, 5n, 18n].flatMap((exponent) => {
        const edge = nthRoot(MAX, exponent);
        return [
          [edge, exponent],
          [edge + 1n, exponent],
        ] as const;
      }),
      [2n, n],
      [2n, 255n],
      [MAX, 2n],
      [MAX, 3n],
      [MAX, 255n],
    ],
    MAX,
  );
};

/**
 * `[base, exponent]`: powers just above the field modulus, so each wraps to a
 * value a `Uint<248>` holds. Only a check made before the multiplication can
 * tell.
 */
const WRAPPING_POWERS = [2n, 3n, 4n, 5n, 18n].map(
  (exponent) => [nthRoot(FIELD_MODULUS, exponent) + 1n, exponent] as const,
);

/**
 * `[a, b]`, dividend and divisor. The divisors sit on both sides of `2^64`
 * and of `2^(n / 2)`, where the narrow division switches parts off.
 */
const divisions = (n: bigint): (readonly [bigint, bigint])[] => {
  const { MAX, half, H, TOP } = bounds(n);
  const M64 = 1n << 64n;
  return distinct(
    [
      [0n, 1n],
      [1n, 1n],
      [6n, 3n],
      [7n, 3n],
      [3n, 7n],
      [H + 5n, H],
      [0n, MAX],
      [MAX - 1n, MAX],
      [MAX, 1n],
      [MAX, 2n],
      [MAX, 3n],
      [MAX, TOP],
      [MAX, H],
      [MAX, H + 1n],
      [MAX, M64 - 1n],
      [MAX, M64],
      [MAX, M64 + 1n],
      [MAX, half],
      [MAX, MAX - 1n],
      [MAX, MAX],
      [half, 1n << (n / 2n - 1n)],
      [half, half],
      [H * TOP, TOP],
      [H * TOP - 1n, TOP],
    ],
    MAX,
  );
};

/** `[a, b, result]`: pairs whose remainder is not below the divisor. */
const remainderLies = (n: bigint): (readonly [bigint, bigint, DivRem])[] => {
  const { MAX, H, TOP } = bounds(n);
  return [
    [7n, 3n, { quotient: 2n, remainder: 3n }],
    [7n, 3n, { quotient: 2n, remainder: 4n }],
    [7n, 3n, { quotient: 0n, remainder: 7n }],
    [7n, 3n, { quotient: 2n, remainder: MAX }],
    [0n, 5n, { quotient: 0n, remainder: 5n }],
    [MAX, 1n, { quotient: MAX - 1n, remainder: 1n }],
    [MAX, MAX, { quotient: 0n, remainder: MAX }],
    [MAX, H, { quotient: TOP, remainder: H }],
  ];
};

/** `[a, b, result]`: pairs with a remainder below the divisor that do not recombine to `a`. */
const quotientLies = (n: bigint): (readonly [bigint, bigint, DivRem])[] => {
  const { MAX, half, H, TOP } = bounds(n);
  return [
    [7n, 3n, { quotient: 1n, remainder: 1n }],
    [7n, 3n, { quotient: 1n, remainder: 2n }],
    [7n, 3n, { quotient: 2n, remainder: 0n }],
    [7n, 3n, { quotient: 2n, remainder: 2n }],
    [7n, 3n, { quotient: 3n, remainder: 1n }],
    [7n, 3n, { quotient: MAX, remainder: 1n }],
    [6n, 3n, { quotient: 1n, remainder: 2n }],
    [0n, 5n, { quotient: 1n, remainder: 0n }],
    [MAX, 1n, { quotient: MAX - 1n, remainder: 0n }],
    [MAX, 2n, { quotient: half, remainder: 0n }],
    [MAX, H, { quotient: TOP - 1n, remainder: TOP }],
    [MAX, H, { quotient: H, remainder: 0n }],
    [MAX, half, { quotient: 2n, remainder: 0n }],
    [MAX, MAX, { quotient: 2n, remainder: 0n }],
  ];
};

/**
 * `[a, b, result]`: pairs with a remainder below the divisor and
 * `quotient * b + remainder == a + k * p`, right in `Field` and wrong as
 * integers. None fits below 127 bits.
 */
const wrappedPairs = (n: bigint): (readonly [bigint, bigint, DivRem])[] => {
  const { M, MAX, half } = bounds(n);
  return [
    [0n, MAX],
    [7n, MAX],
    [MAX, MAX],
    [0n, half],
    [MAX, half + 1n],
    [1n << 60n, MAX - (1n << 60n)],
  ].flatMap(([a, b]) =>
    [1n, 2n, 100n]
      .map((k) => a + k * FIELD_MODULUS)
      .map((sum) => ({ quotient: sum / b, remainder: sum % b }))
      .filter(({ quotient }) => quotient < M)
      .map((result) => [a, b, result] as const),
  );
};

/** Radicands on both sides of small squares and of the largest square. */
const radicands = (n: bigint): bigint[] => {
  const { MAX, half, H, TOP } = bounds(n);
  return distinct(
    [
      0n,
      1n,
      2n,
      3n,
      4n,
      8n,
      9n,
      15n,
      16n,
      99n,
      100n,
      TOP,
      H,
      half / 2n - 1n,
      half / 2n,
      half,
      TOP * TOP - 1n,
      TOP * TOP,
      TOP * TOP + 1n,
      MAX,
    ].map((radicand) => [radicand] as const),
    MAX,
  ).map(([radicand]) => radicand);
};

/** `[root, message]`: every wrong root to try for `n`, up to `max`. */
const rootLies = (n: bigint, max: bigint): (readonly [bigint, string])[] => {
  const root = isqrt(n);
  return distinct(
    [[root - 1n], [0n], [root + 1n], [max]].filter(([lie]) => lie !== root) as [
      bigint,
    ][],
    max,
  ).map(([lie]) => [
    lie,
    lie > root ? 'UintN: sqrt overestimate' : 'UintN: sqrt underestimate',
  ]);
};

for (const { n, create } of WIDTHS) {
  const { M, MAX, half, H } = bounds(n);

  describe(`UintN<${n}>`, () => {
    let simulator: Simulator;
    let uint: Simulator['circuits']['impure'];
    let pure: Record<string, (...args: unknown[]) => Promise<unknown>>;

    beforeAll(async () => {
      simulator = await create();
      uint = simulator.circuits.impure;
      pure = simulator.circuits.pure as unknown as typeof pure;
    });

    describe('constants', () => {
      it(`should return 2^${n} - 1 from MAX`, async () => {
        expect(await uint.maxValue()).toBe(MAX);
      });
    });

    describe('min and max', () => {
      for (const [a, b] of [
        [0n, 0n],
        [0n, MAX],
        [MAX - 1n, MAX],
        [MAX, MAX],
      ]) {
        it(`should order ${a} and ${b}, either way round`, async () => {
          expect(await uint.min(a, b)).toBe(a);
          expect(await uint.min(b, a)).toBe(a);
          expect(await uint.max(a, b)).toBe(b);
          expect(await uint.max(b, a)).toBe(b);
        });
      }
    });

    describe('add', () => {
      for (const [a, b] of [
        [0n, 0n],
        [MAX, 0n],
        [0n, MAX],
        [MAX - 1n, 1n],
        [half, half - 1n],
      ]) {
        it(`should return ${a + b} for ${a} + ${b}`, async () => {
          expect(await uint.add(a, b)).toBe(a + b);
        });
      }

      for (const [a, b] of [
        [MAX, 1n],
        [1n, MAX],
        [half, half],
        [MAX, MAX],
      ]) {
        it(`should fail on ${a} + ${b}`, async () => {
          await expectRejection(uint.add(a, b), castFailed(a + b, MAX));
        });
      }

      it(`should reject 2^${n} as an operand`, async () => {
        await expectRejection(uint.add(M, 0n), outOfRange(M));
        await expectRejection(uint.add(0n, M), outOfRange(M));
      });
    });

    describe('sub', () => {
      for (const [a, b] of [
        [0n, 0n],
        [1n, 0n],
        [MAX, 0n],
        [MAX, MAX],
        [MAX, MAX - 1n],
        [half, 1n],
      ]) {
        it(`should return ${a - b} for ${a} - ${b}`, async () => {
          expect(await uint.sub(a, b)).toBe(a - b);
        });
      }

      for (const [a, b] of [
        [0n, 1n],
        [0n, MAX],
        [MAX - 1n, MAX],
        [half - 1n, half],
      ]) {
        it(`should fail on ${a} - ${b}`, async () => {
          await expectRejection(uint.sub(a, b), 'UintN: subtraction underflow');
        });
      }

      it(`should reject 2^${n} as an operand`, async () => {
        await expectRejection(uint.sub(M, 0n), outOfRange(M));
        await expectRejection(uint.sub(0n, M), outOfRange(M));
      });
    });

    describe('wrappingAdd and wrappingSub', () => {
      for (const [a, b] of [
        [0n, 0n],
        [MAX, 1n],
        [MAX, MAX],
        [half, half],
        [0n, 1n],
        [3n, 5n],
      ]) {
        it(`should reduce ${a} + ${b} and ${a} - ${b} modulo 2^${n}`, async () => {
          expect(await uint.wrappingAdd(a, b)).toBe((a + b) % M);
          expect(await uint.wrappingSub(a, b)).toBe((a - b + M) % M);
        });
      }
    });

    describe('mul', () => {
      for (const [a, b] of factors(n)) {
        if (a * b < M) {
          it(`should return ${a * b} for ${a} * ${b}`, async () => {
            expect(await uint.mul(a, b)).toBe(a * b);
          });
        } else {
          it(`should fail on ${a} * ${b}`, async () => {
            await expectRejectionWithOneOf(uint.mul(a, b), [
              OVERFLOW,
              castFailed(a * b, MAX),
            ]);
          });
        }
      }

      it(`should reject 2^${n} as an operand`, async () => {
        await expectRejection(uint.mul(M, 1n), outOfRange(M));
        await expectRejection(uint.mul(1n, M), outOfRange(M));
      });
    });

    describe('tryMul', () => {
      for (const [a, b] of factors(n)) {
        it(`should return ${a * b < M ? `some ${a * b}` : 'none'} for ${a} * ${b}`, async () => {
          expect(await uint.tryMul(a, b)).toStrictEqual(
            a * b < M ? { is_some: true, value: a * b } : NONE,
          );
        });
      }

      it(`should reject 2^${n} as an operand`, async () => {
        await expectRejection(uint.tryMul(M, 1n), outOfRange(M));
        await expectRejection(uint.tryMul(1n, M), outOfRange(M));
      });
    });

    describe('mul and tryMul, on both sides of the largest product', () => {
      // For each `a`, the last `b` whose product fits, and the next one.
      for (const [a] of distinct(
        [[1n], [3n], [H - 1n], [H + 1n], [MAX]],
        MAX,
      )) {
        const last = MAX / a;

        it(`should return the largest multiple of ${a} below 2^${n}`, async () => {
          expect(await pure.UintN_mul(a, last)).toBe(a * last);
          expect(await pure.UintN_tryMul(a, last)).toStrictEqual({
            is_some: true,
            value: a * last,
          });
        });

        if (last < MAX) {
          it(`should fail from mul and return none from tryMul on the next multiple of ${a}`, async () => {
            await expectRejectionWithOneOf(pure.UintN_mul(a, last + 1n), [
              OVERFLOW,
              castFailed(a * (last + 1n), MAX),
            ]);
            expect(await pure.UintN_tryMul(a, last + 1n)).toStrictEqual(NONE);
          });
        }
      }

      // Two bits past the type, where a size check one bit too loose would let
      // the product reach a cast that cannot hold it.
      const wide = 2n * H - 1n;
      it(`should fail from mul and return none from tryMul on ${wide} * ${wide}`, async () => {
        await expectRejectionWithOneOf(pure.UintN_mul(wide, wide), [
          OVERFLOW,
          castFailed(wide * wide, MAX),
        ]);
        expect(await pure.UintN_tryMul(wide, wide)).toStrictEqual(NONE);
      });
    });

    describe('wideningMul', () => {
      for (const [a, b] of factors(n)) {
        it(`should return the full product of ${a} and ${b}`, async () => {
          expect(await uint.wideningMul(a, b)).toStrictEqual({
            low: (a * b) % M,
            high: (a * b) / M,
          });
        });
      }

      it(`should reject 2^${n} as an operand`, async () => {
        await expectRejection(uint.wideningMul(M, 1n), outOfRange(M));
        await expectRejection(uint.wideningMul(1n, M), outOfRange(M));
      });
    });

    describe('verifyWideningMul', () => {
      const wide = (x: bigint) => ({ low: x % M, high: x / M });

      if (n > 128n) {
        it('should fail on every product, above 128 bits', async () => {
          await expectRejection(
            uint.verifyWideningMul(3n, 5n, wide(15n)),
            'UintN: N must be at most 128',
          );
        });
        return;
      }

      for (const [a, b] of factors(n)) {
        const product = a * b;

        it(`should accept the full product of ${a} and ${b}`, async () => {
          expect(
            await uint.verifyWideningMul(a, b, wide(product)),
          ).toStrictEqual([]);
        });

        // Off by one, off by one in the high half, and off by a multiple of
        // the field modulus, which satisfies the `Field` equation.
        for (const lie of [
          product + 1n,
          product - 1n,
          product + M,
          product - M,
          product + FIELD_MODULUS,
          product - FIELD_MODULUS,
          product + 2n * FIELD_MODULUS,
          product - 2n * FIELD_MODULUS,
        ].filter((value) => value >= 0n && value < M * M)) {
          it(`should reject ${lie} as the product of ${a} and ${b}`, async () => {
            await expectRejection(
              uint.verifyWideningMul(a, b, wide(lie)),
              'UintN: invalid product',
            );
          });
        }
      }

      it(`should reject a half outside Uint<${n}>`, async () => {
        const error = await expectRejection(
          uint.verifyWideningMul(1n, 1n, { low: 1n, high: M }),
          'expected value of type struct WideUint',
        );
        expect(rejectionIncludes(error, `${M}n`)).toBe(true);
      });
    });

    describe('divRem, div and rem', () => {
      for (const [a, b] of divisions(n)) {
        it(`should return ${a / b} remainder ${a % b} for ${a} / ${b}`, async () => {
          expect(await uint.divRem(a, b)).toStrictEqual({
            quotient: a / b,
            remainder: a % b,
          });
          expect(await uint.div(a, b)).toBe(a / b);
          expect(await uint.rem(a, b)).toBe(a % b);
        });
      }

      for (const a of [0n, 1n, MAX]) {
        it(`should fail on a zero divisor for ${a}`, async () => {
          for (const circuit of [uint.divRem, uint.div, uint.rem]) {
            await expectRejection(
              circuit(a, 0n) as Promise<unknown>,
              'UintN: division by zero',
            );
          }
        });
      }

      it(`should reject 2^${n} as an operand`, async () => {
        for (const circuit of [uint.divRem, uint.div, uint.rem]) {
          await expectRejection(
            circuit(M, 1n) as Promise<unknown>,
            outOfRange(M),
          );
          await expectRejection(
            circuit(1n, M) as Promise<unknown>,
            outOfRange(M),
          );
        }
      });
    });

    describe('verifyDivRem', () => {
      for (const [a, b] of divisions(n)) {
        it(`should accept ${a / b} remainder ${a % b} for ${a} / ${b}`, async () => {
          expect(
            await uint.verifyDivRem(a, b, {
              quotient: a / b,
              remainder: a % b,
            }),
          ).toStrictEqual([]);
        });
      }

      for (const [a, b, result] of remainderLies(n)) {
        it(`should reject ${result.quotient} remainder ${result.remainder} for ${a} / ${b}`, async () => {
          await expectRejection(
            uint.verifyDivRem(a, b, result),
            'UintN: invalid remainder',
          );
        });
      }

      for (const [a, b, result] of quotientLies(n)) {
        it(`should reject ${result.quotient} remainder ${result.remainder} for ${a} / ${b}`, async () => {
          await expectRejection(
            uint.verifyDivRem(a, b, result),
            'UintN: invalid quotient',
          );
        });
      }

      for (const [a, b, result] of wrappedPairs(n)) {
        it(`should reject ${result.quotient} remainder ${result.remainder}, whose Field sum wraps to ${a} for divisor ${b}`, async () => {
          expect(result.remainder < b).toBe(true);
          expect((result.quotient * b + result.remainder) % FIELD_MODULUS).toBe(
            a % FIELD_MODULUS,
          );

          await expectRejection(
            uint.verifyDivRem(a, b, result),
            'UintN: invalid quotient',
          );
        });
      }

      it('should fail on a zero divisor', async () => {
        await expectRejection(
          uint.verifyDivRem(7n, 0n, { quotient: 0n, remainder: 0n }),
          'UintN: division by zero',
        );
      });

      it(`should reject a quotient or remainder outside Uint<${n}>`, async () => {
        for (const result of [
          { quotient: M, remainder: 1n },
          { quotient: 2n, remainder: M },
        ]) {
          const error = await expectRejection(
            uint.verifyDivRem(7n, 3n, result),
            'expected value of type struct DivRem',
          );
          expect(rejectionIncludes(error, `${M}n`)).toBe(true);
        }
      });
    });

    describe('verifyDiv', () => {
      for (const [a, b] of divisions(n)) {
        const quotient = a / b;

        it(`should accept ${quotient} for ${a} / ${b}`, async () => {
          expect(await uint.verifyDiv(a, b, quotient)).toStrictEqual([]);
        });

        if (quotient > 0n) {
          it(`should reject ${quotient - 1n} for ${a} / ${b}`, async () => {
            await expectRejection(
              uint.verifyDiv(a, b, quotient - 1n),
              'UintN: invalid quotient',
            );
          });
        }

        // One past the quotient makes the remainder negative, which fails the
        // cast unless the size check rejects the product first.
        if (quotient < MAX) {
          it(`should reject ${quotient + 1n} for ${a} / ${b}`, async () => {
            await expectRejectionWithOneOf(
              uint.verifyDiv(a, b, quotient + 1n),
              ['UintN: invalid quotient', CAST],
            );
          });
        }
      }

      for (const [a, b, { quotient }] of wrappedPairs(n)) {
        it(`should reject ${quotient}, whose Field product wraps for ${a} / ${b}`, async () => {
          await expectRejection(
            uint.verifyDiv(a, b, quotient),
            'UintN: invalid quotient',
          );
        });
      }

      it('should fail on a zero divisor', async () => {
        await expectRejection(
          uint.verifyDiv(7n, 0n, 0n),
          'UintN: division by zero',
        );
      });

      it(`should reject 2^${n} as the quotient`, async () => {
        await expectRejection(uint.verifyDiv(7n, 3n, M), outOfRange(M));
      });
    });

    // Literal exponents and more widths are in `UintN.unit.test.ts`.
    describe('pow', () => {
      for (const [base, exponent] of powers(n)) {
        if (base ** exponent < M) {
          it(`should return ${base}^${exponent}`, async () => {
            expect(await uint.pow(base, exponent)).toBe(base ** exponent);
          });
        } else {
          it(`should fail on ${base}^${exponent}`, async () => {
            await expectRejectionWithOneOf(
              uint.pow(base, exponent),
              n < 128n ? [CAST] : [OVERFLOW, CAST],
            );
          });
        }
      }

      if (n === 248n) {
        for (const [base, exponent] of WRAPPING_POWERS) {
          it(`should fail on ${base}^${exponent}, which wraps the field to a Uint<248>`, async () => {
            const power = base ** exponent;
            expect(power > FIELD_MODULUS && power % FIELD_MODULUS < M).toBe(
              true,
            );

            await expectRejection(uint.pow(base, exponent), OVERFLOW);
          });
        }
      }

      it(`should reject 2^${n} as the base and 256 as the exponent`, async () => {
        await expectRejection(uint.pow(M, 1n), outOfRange(M));
        await expectRejection(uint.pow(1n, 256n), outOfRange(256n));
      });
    });

    describe('sqrt', () => {
      for (const radicand of radicands(n)) {
        it(`should return ${isqrt(radicand)} for ${radicand}`, async () => {
          expect(await uint.sqrt(radicand)).toBe(isqrt(radicand));
        });
      }

      it(`should reject 2^${n} as the radicand`, async () => {
        await expectRejection(uint.sqrt(M), outOfRange(M));
      });
    });

    describe('verifySqrt', () => {
      for (const radicand of radicands(n)) {
        const root = isqrt(radicand);

        it(`should accept ${root} for ${radicand}`, async () => {
          expect(await uint.verifySqrt(radicand, root)).toStrictEqual([]);
        });

        for (const [lie, message] of rootLies(radicand, H - 1n)) {
          it(`should reject ${lie} as the root of ${radicand}`, async () => {
            await expectRejection(uint.verifySqrt(radicand, lie), message);
          });
        }
      }

      // A root of 2^124 or more fails the cast to the widest right root.
      for (const lie of [H, MAX]) {
        it(`should reject ${lie}, a root above every right one`, async () => {
          await expectRejection(
            uint.verifySqrt(MAX, lie),
            lie < 1n << 124n
              ? 'UintN: sqrt overestimate'
              : castFailed(lie, (1n << 124n) - 1n),
          );
        });
      }

      it(`should reject 2^${n} as the root`, async () => {
        await expectRejection(uint.verifySqrt(MAX, M), outOfRange(M));
      });
    });

    describe('surface', () => {
      const info = readContractInfo(`math/test/mocks/MockUintN${n}`);

      const fieldsOf = (circuit: string): [string, string[]] => {
        const struct = info.circuits.find(({ name }) => name === circuit)?.[
          'result-type'
        ] as StructTypeInfo;
        return [struct.name, struct.elements.map(({ name }) => name)];
      };

      it('should return WideUint, DivRem and Maybe with the documented fields', () => {
        expect(fieldsOf('wideningMul')).toStrictEqual([
          'WideUint',
          ['low', 'high'],
        ]);
        expect(fieldsOf('divRem')).toStrictEqual([
          'DivRem',
          ['quotient', 'remainder'],
        ]);
        expect(fieldsOf('tryMul')).toStrictEqual([
          'Maybe',
          ['is_some', 'value'],
        ]);
      });

      it('should wrap every circuit of the module in one a live run proves', () => {
        const wrappers = circuitSurface(info).filter(({ pure }) => !pure);

        expect(wrappers).toStrictEqual(
          [
            'add',
            'div',
            'divRem',
            'max',
            'maxValue',
            'min',
            'mul',
            'pow',
            'rem',
            'sqrt',
            'sub',
            'tryMul',
            'verifyDiv',
            'verifyDivRem',
            'verifySqrt',
            'verifyWideningMul',
            'wideningMul',
            'wrappingAdd',
            'wrappingSub',
          ].map((name) => ({ name, pure: false, proof: true })),
        );
      });

      // The mock's call counter is unexported, so a reader sees no state.
      it('should leave the mock with no exported ledger state', async () => {
        await uint.divRem(7n, 3n);

        expect(await simulator.getPublicState()).toStrictEqual({});
      });
    });
  });
}
