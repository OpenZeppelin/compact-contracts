import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { isqrt } from '#test-utils/fixtures/math.js';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockUintN/contract/index.js';
import { UintNSimulator } from './simulators/UintNSimulator.js';

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 2_000;

let uintNSimulator: UintNSimulator;

const WIDTHS = [
  {
    n: 64n,
    add: (a: bigint, b: bigint) => uintNSimulator.wrappingAdd64(a, b),
    sub: (a: bigint, b: bigint) => uintNSimulator.wrappingSub64(a, b),
    min: (a: bigint, b: bigint) => uintNSimulator.min64(a, b),
    max: (a: bigint, b: bigint) => uintNSimulator.max64(a, b),
  },
  {
    n: 247n,
    add: (a: bigint, b: bigint) => uintNSimulator.wrappingAdd247(a, b),
    sub: (a: bigint, b: bigint) => uintNSimulator.wrappingSub247(a, b),
    min: (a: bigint, b: bigint) => uintNSimulator.min247(a, b),
    max: (a: bigint, b: bigint) => uintNSimulator.max247(a, b),
  },
  {
    n: 248n,
    add: (a: bigint, b: bigint) => uintNSimulator.wrappingAdd248(a, b),
    sub: (a: bigint, b: bigint) => uintNSimulator.wrappingSub248(a, b),
    min: (a: bigint, b: bigint) => uintNSimulator.min248(a, b),
    max: (a: bigint, b: bigint) => uintNSimulator.max248(a, b),
  },
];

const CAST = 'cast from Field or Uint value to smaller Uint value failed';

const UNDERFLOW = 'UintN: subtraction underflow';

/** Every `Uint<n>` for `M = 2^n`, ascending. */
const domain = (M: bigint): bigint[] =>
  Array.from({ length: Number(M) }, (_, i) => BigInt(i));

/** `[smaller, larger]` of `a` and `b`. */
const ordered = (a: bigint, b: bigint): [bigint, bigint] =>
  a < b ? [a, b] : [b, a];

/** Whether `values` holds each element of `all` exactly once. */
const isPermutation = (all: bigint[], values: bigint[]): boolean => {
  const seen = new Set(values);
  return values.length === all.length && all.every((v) => seen.has(v));
};

describe('UintN property: Uint<1>, Uint<7> and Uint<8>, exhaustively', () => {
  const EXHAUSTIVE_WIDTHS = [
    {
      n: 1n,
      add: pureCircuits.U1_wrappingAdd,
      sub: pureCircuits.U1_wrappingSub,
      min: pureCircuits.U1_min,
      max: pureCircuits.U1_max,
    },
    {
      n: 7n,
      add: pureCircuits.U7_wrappingAdd,
      sub: pureCircuits.U7_wrappingSub,
      min: pureCircuits.U7_min,
      max: pureCircuits.U7_max,
    },
    {
      n: 8n,
      add: pureCircuits.U8_wrappingAdd,
      sub: pureCircuits.U8_wrappingSub,
      min: pureCircuits.U8_min,
      max: pureCircuits.U8_max,
    },
  ];

  for (const { n, add, sub, min, max } of EXHAUSTIVE_WIDTHS) {
    const M = 1n << n;
    const values = domain(M);
    const OPS = [
      {
        name: 'wrappingAdd',
        symbol: '+',
        circuit: add,
        expected: (a: bigint, b: bigint) => (a + b) % M,
      },
      {
        name: 'wrappingSub',
        symbol: '-',
        circuit: sub,
        expected: (a: bigint, b: bigint) => (a - b + M) % M,
      },
    ];

    describe(`Uint<${n}>`, () => {
      for (const { name, symbol, circuit, expected } of OPS) {
        describe(name, () => {
          it(`should return (a ${symbol} b) mod 2^${n} for all ${M * M} pairs`, () => {
            const wrong = values.flatMap((a) =>
              values
                .filter((b) => circuit(a, b) !== expected(a, b))
                .map((b) => `${a} ${symbol} ${b}`),
            );

            expect(wrong).toStrictEqual([]);
          }, 60_000);

          it(`should permute Uint<${n}> over b for each fixed a`, () => {
            const failing = values.filter(
              (a) =>
                !isPermutation(
                  values,
                  values.map((b) => circuit(a, b)),
                ),
            );

            expect(failing).toStrictEqual([]);
          }, 60_000);

          it(`should permute Uint<${n}> over a for each fixed b`, () => {
            const failing = values.filter(
              (b) =>
                !isPermutation(
                  values,
                  values.map((a) => circuit(a, b)),
                ),
            );

            expect(failing).toStrictEqual([]);
          }, 60_000);
        });
      }

      describe('min', () => {
        it(`should return the smaller operand for all ${M * M} pairs`, () => {
          const wrong = values.flatMap((a) =>
            values
              .filter((b) => min(a, b) !== ordered(a, b)[0])
              .map((b) => `min(${a}, ${b})`),
          );

          expect(wrong).toStrictEqual([]);
        });
      });

      describe('max', () => {
        it(`should return the larger operand for all ${M * M} pairs`, () => {
          const wrong = values.flatMap((a) =>
            values
              .filter((b) => max(a, b) !== ordered(a, b)[1])
              .map((b) => `max(${a}, ${b})`),
          );

          expect(wrong).toStrictEqual([]);
        });
      });
    });
  }
});

/** Whether `call` throws an error that names one of `reasons`. */
const throwsOneOf = (call: () => unknown, reasons: string[]): boolean => {
  try {
    call();
    return false;
  } catch (error) {
    return reasons.some((reason) => String(error).includes(reason));
  }
};

/** Whether `call` returns `[]`, a `verify` circuit's result. */
const accepts = (call: () => unknown): boolean => {
  const result = call();
  return Array.isArray(result) && result.length === 0;
};

type Product = (a: bigint, b: bigint) => bigint;
type TryProduct = (a: bigint, b: bigint) => { is_some: boolean; value: bigint };

describe('UintN property: checked sums, products, divisions and roots at Uint<1>, Uint<7> and Uint<8>, exhaustively', () => {
  const NARROW = [
    {
      n: 1n,
      add: pureCircuits.U1_add,
      sub: pureCircuits.U1_sub,
      wideningMul: pureCircuits.U1_wideningMul,
      verifyWideningMul: pureCircuits.U1_verifyWideningMul,
      divRem: pureCircuits.U1_divRem,
      verifyDivRem: pureCircuits.U1_verifyDivRem,
      div: pureCircuits.U1_div,
      verifyDiv: pureCircuits.U1_verifyDiv,
      rem: pureCircuits.U1_rem,
      products: [
        [1n, pureCircuits.U1_mul_1, pureCircuits.U1_tryMul_1],
        [2n, pureCircuits.U1_mul_2, pureCircuits.U1_tryMul_2],
      ] as [bigint, Product, TryProduct][],
      r: 1n,
      sqrt: pureCircuits.U1_sqrt_1,
      verifySqrt: pureCircuits.U1_verifySqrt_1,
    },
    {
      n: 7n,
      add: pureCircuits.U7_add,
      sub: pureCircuits.U7_sub,
      wideningMul: pureCircuits.U7_wideningMul,
      verifyWideningMul: pureCircuits.U7_verifyWideningMul,
      divRem: pureCircuits.U7_divRem,
      verifyDivRem: pureCircuits.U7_verifyDivRem,
      div: pureCircuits.U7_div,
      verifyDiv: pureCircuits.U7_verifyDiv,
      rem: pureCircuits.U7_rem,
      products: [
        [7n, pureCircuits.U7_mul_7, pureCircuits.U7_tryMul_7],
        [5n, pureCircuits.U7_mul_5, pureCircuits.U7_tryMul_5],
      ] as [bigint, Product, TryProduct][],
      r: 4n,
      sqrt: pureCircuits.U7_sqrt_4,
      verifySqrt: pureCircuits.U7_verifySqrt_4,
    },
    {
      n: 8n,
      add: pureCircuits.U8_add,
      sub: pureCircuits.U8_sub,
      wideningMul: pureCircuits.U8_wideningMul,
      verifyWideningMul: pureCircuits.U8_verifyWideningMul,
      divRem: pureCircuits.U8_divRem,
      verifyDivRem: pureCircuits.U8_verifyDivRem,
      div: pureCircuits.U8_div,
      verifyDiv: pureCircuits.U8_verifyDiv,
      rem: pureCircuits.U8_rem,
      products: [
        [4n, pureCircuits.U8_mul_4, pureCircuits.U8_tryMul_4],
        [8n, pureCircuits.U8_mul_8, pureCircuits.U8_tryMul_8],
        [16n, pureCircuits.U8_mul_16, pureCircuits.U8_tryMul_16],
      ] as [bigint, Product, TryProduct][],
      r: 4n,
      sqrt: pureCircuits.U8_sqrt_4,
      verifySqrt: pureCircuits.U8_verifySqrt_4,
    },
  ];

  for (const { n, r, products, ...uint } of NARROW) {
    const M = 1n << n;
    const values = domain(M);

    // `Uint<8>` leaves the wrong answers out, to keep the suite fast.
    const sweepLies = n < 8n;
    const andNoOther = sweepLies ? ', and accept no neighbour' : '';

    /** Every pair of `Uint<n>` for which `holds` is false. */
    const failingPairs = (holds: (a: bigint, b: bigint) => boolean): string[] =>
      values.flatMap((a) =>
        values.filter((b) => !holds(a, b)).map((b) => `${a}, ${b}`),
      );

    describe(`Uint<${n}>`, () => {
      it('should return a + b from add and a - b from sub, or fail outside the type', () => {
        const failing = failingPairs(
          (a, b) =>
            (a + b < M
              ? uint.add(a, b) === a + b
              : throwsOneOf(() => uint.add(a, b), [CAST])) &&
            (a >= b
              ? uint.sub(a, b) === a - b
              : throwsOneOf(() => uint.sub(a, b), [UNDERFLOW])),
        );

        expect(failing).toStrictEqual([]);
      }, 60_000);

      for (const [size, mul, tryMul] of products) {
        it(`should return the product from mul<${size}> and tryMul<${size}>, or fail and return none`, () => {
          const failing = failingPairs((a, b) => {
            const { is_some, value } = tryMul(a, b);
            return a * b < 1n << size
              ? mul(a, b) === a * b && is_some && value === a * b
              : throwsOneOf(
                  () => mul(a, b),
                  ['UintN: multiplication overflow', CAST],
                ) &&
                  !is_some &&
                  value === 0n;
          });

          expect(failing).toStrictEqual([]);
        }, 60_000);
      }

      it(`should return and accept the full product${andNoOther}`, () => {
        const wide = (x: bigint) => ({ low: x % M, high: x / M });
        const failing = failingPairs((a, b) => {
          const product = uint.wideningMul(a, b);
          return (
            product.high * M + product.low === a * b &&
            accepts(() => uint.verifyWideningMul(a, b, product)) &&
            [a * b - 1n, a * b + 1n, a * b + M, a * b - M]
              .filter((lie) => sweepLies && lie >= 0n && lie < M * M)
              .every((lie) =>
                throwsOneOf(
                  () => uint.verifyWideningMul(a, b, wide(lie)),
                  ['UintN: invalid product'],
                ),
              )
          );
        });

        expect(failing).toStrictEqual([]);
      }, 60_000);

      it(`should return and accept the quotient and remainder${andNoOther}`, () => {
        const failing = failingPairs((a, b) => {
          if (b === 0n) {
            return throwsOneOf(
              () => uint.divRem(a, b),
              ['UintN: division by zero'],
            );
          }
          const quotient = a / b;
          const remainder = a % b;
          const result = uint.divRem(a, b);
          return (
            result.quotient === quotient &&
            result.remainder === remainder &&
            uint.div(a, b) === quotient &&
            uint.rem(a, b) === remainder &&
            accepts(() => uint.verifyDivRem(a, b, result)) &&
            accepts(() => uint.verifyDiv(a, b, quotient)) &&
            [quotient - 1n, quotient + 1n, M - 1n]
              .filter(
                (lie) => sweepLies && lie >= 0n && lie < M && lie !== quotient,
              )
              .every(
                (lie) =>
                  throwsOneOf(
                    () => uint.verifyDivRem(a, b, { quotient: lie, remainder }),
                    ['UintN: invalid quotient'],
                  ) &&
                  throwsOneOf(
                    () => uint.verifyDiv(a, b, lie),
                    ['UintN: invalid quotient', CAST],
                  ),
              )
          );
        });

        expect(failing).toStrictEqual([]);
      }, 60_000);

      it(`should return the integer square root, the only Uint<${r}> verifySqrt accepts`, () => {
        const wrong = values.flatMap((value) => {
          const root = isqrt(value);
          const rejected = domain(1n << r).filter(
            (lie) =>
              lie !== root &&
              !throwsOneOf(
                () => uint.verifySqrt(value, lie),
                [`UintN: sqrt ${lie > root ? 'over' : 'under'}estimate`],
              ),
          );
          return uint.sqrt(value) === root &&
            accepts(() => uint.verifySqrt(value, root)) &&
            rejected.length === 0
            ? []
            : [value];
        });

        expect(wrong).toStrictEqual([]);
      }, 60_000);
    });
  }

  it('should root and verify a Uint<8> as a Uint<124>', () => {
    expect(
      domain(256n).map((value) => pureCircuits.U8_sqrt_124(value)),
    ).toStrictEqual(domain(256n).map((value) => isqrt(value)));
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 255n }),
        fc.bigInt({ min: 0n, max: (1n << 124n) - 1n }),
        (value, root) => {
          fc.pre(root !== isqrt(value));
          expect(
            pureCircuits.U8_verifySqrt_124(value, isqrt(value)),
          ).toStrictEqual([]);
          expect(() => pureCircuits.U8_verifySqrt_124(value, root)).toThrow(
            root > isqrt(value)
              ? 'UintN: sqrt overestimate'
              : 'UintN: sqrt underestimate',
          );
        },
      ),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('UintN property: products, divisions and roots at Uint<129>', () => {
  const M = 1n << 129n;

  /** A `Uint<129>` of any bit length. */
  const operand = fc
    .tuple(
      fc.bigInt({ min: 0n, max: M - 1n }),
      fc.bigInt({ min: 0n, max: 129n }),
    )
    .map(([value, drop]) => value >> drop);

  it('should return the full product', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        expect(pureCircuits.U129_wideningMul(a, b)).toStrictEqual({
          low: (a * b) % M,
          high: (a * b) / M,
        });
      }),
      { numRuns: PURE_RUNS },
    );
  }, 60_000);

  for (const [size, mul, tryMul] of [
    [129n, pureCircuits.U129_mul_129, pureCircuits.U129_tryMul_129],
    [248n, pureCircuits.U129_mul_248, pureCircuits.U129_tryMul_248],
  ] as [bigint, Product, TryProduct][]) {
    it(`should return the product from mul<${size}> and tryMul<${size}>, or fail and return none`, () => {
      fc.assert(
        fc.property(operand, operand, (a, b) => {
          if (a * b < 1n << size) {
            expect(mul(a, b)).toBe(a * b);
            expect(tryMul(a, b)).toStrictEqual({ is_some: true, value: a * b });
          } else {
            expect(
              throwsOneOf(
                () => mul(a, b),
                ['UintN: multiplication overflow', CAST],
              ),
            ).toBe(true);
            expect(tryMul(a, b)).toStrictEqual({ is_some: false, value: 0n });
          }
        }),
        { numRuns: PURE_RUNS },
      );
    }, 60_000);
  }

  it('should return the quotient and remainder and accept them', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        fc.pre(b !== 0n);
        const result = { quotient: a / b, remainder: a % b };
        expect(pureCircuits.U129_divRem(a, b)).toStrictEqual(result);
        expect(pureCircuits.U129_div(a, b)).toBe(result.quotient);
        expect(pureCircuits.U129_rem(a, b)).toBe(result.remainder);
        expect(pureCircuits.U129_verifyDivRem(a, b, result)).toStrictEqual([]);
        expect(
          pureCircuits.U129_verifyDiv(a, b, result.quotient),
        ).toStrictEqual([]);
      }),
      { numRuns: PURE_RUNS },
    );
  }, 60_000);

  it('should return the integer square root and accept it', () => {
    fc.assert(
      fc.property(operand, (value) => {
        expect(pureCircuits.U129_sqrt_65(value)).toBe(isqrt(value));
        expect(
          pureCircuits.U129_verifySqrt_65(value, isqrt(value)),
        ).toStrictEqual([]);
      }),
      { numRuns: PURE_RUNS },
    );
  }, 60_000);
});

describe('UintN property: Uint<64>, Uint<247> and Uint<248>, pure circuits', () => {
  const PURE_WIDTHS = [
    {
      n: 64n,
      checkedAdd: pureCircuits.U64_add,
      checkedSub: pureCircuits.U64_sub,
      add: pureCircuits.U64_wrappingAdd,
      sub: pureCircuits.U64_wrappingSub,
      min: pureCircuits.U64_min,
      max: pureCircuits.U64_max,
    },
    {
      n: 247n,
      checkedAdd: pureCircuits.U247_add,
      checkedSub: pureCircuits.U247_sub,
      add: pureCircuits.U247_wrappingAdd,
      sub: pureCircuits.U247_wrappingSub,
      min: pureCircuits.U247_min,
      max: pureCircuits.U247_max,
    },
    {
      n: 248n,
      checkedAdd: pureCircuits.U248_add,
      checkedSub: pureCircuits.U248_sub,
      add: pureCircuits.U248_wrappingAdd,
      sub: pureCircuits.U248_wrappingSub,
      min: pureCircuits.U248_min,
      max: pureCircuits.U248_max,
    },
  ];

  for (const { n, checkedAdd, checkedSub, add, sub, min, max } of PURE_WIDTHS) {
    const M = 1n << n;
    const operand = fc.bigInt({ min: 0n, max: M - 1n });

    describe(`Uint<${n}>`, () => {
      it(`should reduce a + b modulo 2^${n}`, () => {
        fc.assert(
          fc.property(operand, operand, (a, b) => {
            expect(add(a, b)).toBe((a + b) % M);
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it(`should reduce a - b modulo 2^${n}`, () => {
        fc.assert(
          fc.property(operand, operand, (a, b) => {
            expect(sub(a, b)).toBe((a - b + M) % M);
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it(`should return a + b from add, or fail at 2^${n}`, () => {
        fc.assert(
          fc.property(operand, operand, (a, b) => {
            if (a + b < M) {
              expect(checkedAdd(a, b)).toBe(a + b);
            } else {
              expect(() => checkedAdd(a, b)).toThrow(
                `${CAST}: ${a + b} is greater than ${M - 1n}`,
              );
            }
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it('should return a - b from sub, or fail below 0', () => {
        fc.assert(
          fc.property(operand, operand, (a, b) => {
            const [smaller, larger] = ordered(a, b);
            expect(checkedSub(larger, smaller)).toBe(larger - smaller);
            if (smaller < larger) {
              expect(() => checkedSub(smaller, larger)).toThrow(UNDERFLOW);
            }
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it('should undo wrappingAdd with wrappingSub', () => {
        fc.assert(
          fc.property(operand, operand, (a, b) => {
            expect(sub(add(a, b), b)).toBe(a);
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it('should undo wrappingSub with wrappingAdd', () => {
        fc.assert(
          fc.property(operand, operand, (a, b) => {
            expect(add(sub(a, b), b)).toBe(a);
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it('should commute wrappingAdd', () => {
        fc.assert(
          fc.property(operand, operand, (a, b) => {
            expect(add(a, b)).toBe(add(b, a));
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it('should map distinct first operands to distinct results', () => {
        fc.assert(
          fc.property(operand, operand, operand, (a, other, b) => {
            fc.pre(a !== other);
            expect(add(a, b)).not.toBe(add(other, b));
            expect(sub(a, b)).not.toBe(sub(other, b));
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it('should map distinct second operands to distinct results', () => {
        fc.assert(
          fc.property(operand, operand, operand, (a, b, other) => {
            fc.pre(b !== other);
            expect(add(a, b)).not.toBe(add(a, other));
            expect(sub(a, b)).not.toBe(sub(a, other));
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it('should return the smaller operand from min and the larger from max', () => {
        fc.assert(
          fc.property(operand, operand, (a, b) => {
            const [smaller, larger] = ordered(a, b);
            expect(min(a, b)).toBe(smaller);
            expect(max(a, b)).toBe(larger);
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it('should select an operand, commute and split the sum', () => {
        fc.assert(
          fc.property(operand, operand, (a, b) => {
            const smaller = min(a, b);
            const larger = max(a, b);
            expect(
              smaller <= a && smaller <= b && (smaller === a || smaller === b),
            ).toBe(true);
            expect(
              larger >= a && larger >= b && (larger === a || larger === b),
            ).toBe(true);
            expect(min(b, a)).toBe(smaller);
            expect(max(b, a)).toBe(larger);
            expect(smaller + larger).toBe(a + b);
          }),
          { numRuns: PURE_RUNS },
        );
      });
    });
  }
});

describe('UintN property: Uint<64>, Uint<247> and Uint<248>, impure wrappers', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  for (const { n, add, sub, min, max } of WIDTHS) {
    const M = 1n << n;
    const MAX = M - 1n;
    const operand = fc.bigInt({ min: 0n, max: MAX });

    describe(`Uint<${n}>`, () => {
      it(`should return (a + b) mod 2^${n} from wrappingAdd(a, b)`, async () => {
        await fc.assert(
          fc.asyncProperty(operand, operand, async (a, b) => {
            expect(await add(a, b)).toBe((a + b) % M);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it(`should return (a - b) mod 2^${n} from wrappingSub(a, b)`, async () => {
        await fc.assert(
          fc.asyncProperty(operand, operand, async (a, b) => {
            expect(await sub(a, b)).toBe((a - b + M) % M);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should return a from wrappingSub(wrappingAdd(a, b), b)', async () => {
        await fc.assert(
          fc.asyncProperty(operand, operand, async (a, b) => {
            expect(await sub(await add(a, b), b)).toBe(a);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should return a from wrappingAdd(wrappingSub(a, b), b)', async () => {
        await fc.assert(
          fc.asyncProperty(operand, operand, async (a, b) => {
            expect(await add(await sub(a, b), b)).toBe(a);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should return wrappingAdd(b, a) from wrappingAdd(a, b)', async () => {
        await fc.assert(
          fc.asyncProperty(operand, operand, async (a, b) => {
            expect(await add(a, b)).toBe(await add(b, a));
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should return MAX from wrappingAdd(a, MAX - a)', async () => {
        await fc.assert(
          fc.asyncProperty(operand, async (a) => {
            expect(await add(a, MAX - a)).toBe(MAX);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it(`should return 0 from wrappingAdd(a, (MAX - a + 1) mod 2^${n})`, async () => {
        await fc.assert(
          fc.asyncProperty(operand, async (a) => {
            expect(await add(a, (MAX - a + 1n) % M)).toBe(0n);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should return 0 from wrappingSub(a, a)', async () => {
        await fc.assert(
          fc.asyncProperty(operand, async (a) => {
            expect(await sub(a, a)).toBe(0n);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it(`should return MAX from wrappingSub(a, (a + 1) mod 2^${n})`, async () => {
        await fc.assert(
          fc.asyncProperty(operand, async (a) => {
            expect(await sub(a, (a + 1n) % M)).toBe(MAX);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should return the smaller operand from min(a, b)', async () => {
        await fc.assert(
          fc.asyncProperty(operand, operand, async (a, b) => {
            expect(await min(a, b)).toBe(ordered(a, b)[0]);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should return the larger operand from max(a, b)', async () => {
        await fc.assert(
          fc.asyncProperty(operand, operand, async (a, b) => {
            expect(await max(a, b)).toBe(ordered(a, b)[1]);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });

      it('should return a + b from min(a, b) + max(a, b)', async () => {
        await fc.assert(
          fc.asyncProperty(operand, operand, async (a, b) => {
            expect((await min(a, b)) + (await max(a, b))).toBe(a + b);
          }),
          { numRuns: PROPERTY_RUNS },
        );
      });
    });
  }
});

/** The largest `Uint<n>` whose `e`-th power fits a `Uint<w>`. */
const largestFittingBase = (n: bigint, e: bigint, w: bigint): bigint => {
  let low = 0n;
  let high = (1n << n) - 1n;
  while (low < high) {
    const mid = (low + high + 1n) / 2n;
    if (mid ** e < 1n << w) low = mid;
    else high = mid - 1n;
  }
  return low;
};

describe('UintN property: pow', () => {
  const POW_CASES = [
    { n: 7n, e: 36n, w: 248n, pow: pureCircuits.U7_pow_36_248 },
    { n: 8n, e: 2n, w: 8n, pow: pureCircuits.U8_pow_2_8 },
    { n: 8n, e: 31n, w: 248n, pow: pureCircuits.U8_pow_31_248 },
    { n: 64n, e: 2n, w: 128n, pow: pureCircuits.U64_pow_2_128 },
    { n: 64n, e: 3n, w: 192n, pow: pureCircuits.U64_pow_3_192 },
    { n: 64n, e: 3n, w: 100n, pow: pureCircuits.U64_pow_3_100 },
    { n: 248n, e: 1n, w: 248n, pow: pureCircuits.U248_pow_1_248 },
  ];

  for (const { n, e, w, pow } of POW_CASES) {
    // Half the draws fit Uint<w>, so a narrow W still exercises both outcomes.
    const base = fc.oneof(
      fc.bigInt({ min: 0n, max: largestFittingBase(n, e, w) }),
      fc.bigInt({ min: 0n, max: (1n << n) - 1n }),
    );

    it(`should return base^${e} from UintN<${n}>.pow<${w}>(base, ${e}), or reject it beyond Uint<${w}>`, () => {
      fc.assert(
        fc.property(base, (b) => {
          const power = b ** e;
          if (power < 1n << w) {
            expect(pow(b)).toBe(power);
          } else {
            expect(() => pow(b)).toThrow(CAST);
          }
        }),
        { numRuns: PURE_RUNS },
      );
    });
  }
});

describe('UintN property: pow, exponent at run time', () => {
  const POW_GUARD = 'UintN: exponent * N must be at most 254';

  it('should return base^exponent from UintN<8>.pow<248> for every base and exponent up to 31', () => {
    const wrong = domain(256n).flatMap((base) =>
      domain(32n)
        .filter(
          (exponent) =>
            pureCircuits.U8_powTo248(base, exponent) !== base ** exponent,
        )
        .map((exponent) => `${base}^${exponent}`),
    );

    expect(wrong).toStrictEqual([]);
  });

  it('should reject every exponent of UintN<8>.pow<248> above 31', () => {
    fc.assert(
      fc.property(
        fc.bigInt({ min: 0n, max: 255n }),
        fc.bigInt({ min: 32n, max: 255n }),
        (base, exponent) => {
          expect(() => pureCircuits.U8_powTo248(base, exponent)).toThrow(
            POW_GUARD,
          );
        },
      ),
      { numRuns: PURE_RUNS },
    );
  });

  it('should return base^exponent from UintN<64>.pow<128>, reject it beyond Uint<128>, or reject the exponent', () => {
    // Bases of every bit length, so an exponent of 3 exercises both outcomes.
    const base = fc
      .tuple(
        fc.bigInt({ min: 0n, max: (1n << 64n) - 1n }),
        fc.bigInt({ min: 0n, max: 63n }),
      )
      .map(([b, drop]) => b >> drop);

    fc.assert(
      fc.property(base, fc.bigInt({ min: 0n, max: 6n }), (b, exponent) => {
        const pow = () => pureCircuits.U64_powTo128(b, exponent);
        if (exponent > 3n) {
          expect(pow).toThrow(POW_GUARD);
        } else if (b ** exponent < 1n << 128n) {
          expect(pow()).toBe(b ** exponent);
        } else {
          expect(pow).toThrow(CAST);
        }
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('UintN property: pow, impure wrappers', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  const IMPURE_POW_CASES = [
    {
      n: 64n,
      e: 3n,
      w: 192n,
      pow: (b: bigint) => uintNSimulator.pow64_3_192(b),
    },
    {
      n: 64n,
      e: 3n,
      w: 100n,
      pow: (b: bigint) => uintNSimulator.pow64_3_100(b),
    },
  ];

  for (const { n, e, w, pow } of IMPURE_POW_CASES) {
    const base = fc.bigInt({ min: 0n, max: largestFittingBase(n, e, w) });

    it(`should return base^${e} from UintN<${n}>.pow<${w}>(base, ${e})`, async () => {
      await fc.assert(
        fc.asyncProperty(base, async (b) => {
          expect(await pow(b)).toBe(b ** e);
        }),
        { numRuns: PROPERTY_RUNS },
      );
    });
  }

  it('should agree with the pure circuit on an exponent at run time', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.bigInt({ min: 0n, max: 255n }),
        fc.bigInt({ min: 0n, max: 31n }),
        async (base, exponent) => {
          expect(await uintNSimulator.pow8To248(base, exponent)).toBe(
            pureCircuits.U8_powTo248(base, exponent),
          );
        },
      ),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
