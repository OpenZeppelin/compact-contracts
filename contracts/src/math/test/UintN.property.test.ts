import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { isqrt, nthRoot } from '#test-utils/fixtures/math.js';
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
      mul: pureCircuits.U1_mul,
      tryMul: pureCircuits.U1_tryMul,
      sqrt: pureCircuits.U1_sqrt,
      verifySqrt: pureCircuits.U1_verifySqrt,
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
      mul: pureCircuits.U7_mul,
      tryMul: pureCircuits.U7_tryMul,
      sqrt: pureCircuits.U7_sqrt,
      verifySqrt: pureCircuits.U7_verifySqrt,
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
      mul: pureCircuits.U8_mul,
      tryMul: pureCircuits.U8_tryMul,
      sqrt: pureCircuits.U8_sqrt,
      verifySqrt: pureCircuits.U8_verifySqrt,
    },
  ];

  for (const { n, ...uint } of NARROW) {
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

      it('should return the product from mul and tryMul, or fail and return none', () => {
        const failing = failingPairs((a, b) => {
          const { is_some, value } = uint.tryMul(a, b);
          return a * b < M
            ? uint.mul(a, b) === a * b && is_some && value === a * b
            : throwsOneOf(() => uint.mul(a, b), [CAST]) &&
                !is_some &&
                value === 0n;
        });

        expect(failing).toStrictEqual([]);
      }, 60_000);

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

      it(`should return the integer square root, the only Uint<${n}> verifySqrt accepts`, () => {
        const wrong = values.flatMap((value) => {
          const root = isqrt(value);
          const rejected = values.filter(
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

  it('should return the product from mul and tryMul, or fail and return none', () => {
    fc.assert(
      fc.property(operand, operand, (a, b) => {
        if (a * b < M) {
          expect(pureCircuits.U129_mul(a, b)).toBe(a * b);
          expect(pureCircuits.U129_tryMul(a, b)).toStrictEqual({
            is_some: true,
            value: a * b,
          });
        } else {
          expect(
            throwsOneOf(
              () => pureCircuits.U129_mul(a, b),
              ['UintN: multiplication overflow', CAST],
            ),
          ).toBe(true);
          expect(pureCircuits.U129_tryMul(a, b)).toStrictEqual({
            is_some: false,
            value: 0n,
          });
        }
      }),
      { numRuns: PURE_RUNS },
    );
  }, 60_000);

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
        expect(pureCircuits.U129_sqrt(value)).toBe(isqrt(value));
        expect(pureCircuits.U129_verifySqrt(value, isqrt(value))).toStrictEqual(
          [],
        );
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

describe('UintN property: pow', () => {
  for (const { n, pow } of [
    { n: 7n, pow: pureCircuits.U7_pow },
    { n: 8n, pow: pureCircuits.U8_pow },
  ]) {
    const M = 1n << n;

    it(`should return base^exponent from UintN<${n}>.pow, or fail above Uint<${n}>, for every base and exponent`, () => {
      const failing = domain(M).flatMap((base) =>
        domain(256n)
          .filter((exponent) =>
            base ** exponent < M
              ? pow(base, exponent) !== base ** exponent
              : !throwsOneOf(() => pow(base, exponent), [CAST]),
          )
          .map((exponent) => `${base}^${exponent}`),
      );

      expect(failing).toStrictEqual([]);
    }, 60_000);
  }

  // `pow` checks each step with one cast up to 84 bits, and with two `mul`
  // above. The fixed widths are in `UintNFixedWidth.property.test.ts`.
  const POW_WIDTHS = [
    { n: 84n, pow: pureCircuits.U84_pow },
    { n: 85n, pow: pureCircuits.U85_pow },
    { n: 129n, pow: pureCircuits.U129_pow },
  ];

  for (const { n, pow } of POW_WIDTHS) {
    const MAX = (1n << n) - 1n;

    // Half the bases are drawn below the largest that fits, so both outcomes
    // come up at every exponent.
    const power = fc
      .bigInt({ min: 1n, max: 255n })
      .chain((exponent) =>
        fc.tuple(
          fc.oneof(
            fc.bigInt({ min: 0n, max: nthRoot(MAX, exponent) }),
            fc.bigInt({ min: 0n, max: MAX }),
          ),
          fc.constant(exponent),
        ),
      );

    it(`should return base^exponent from UintN<${n}>.pow, or fail above Uint<${n}>`, () => {
      fc.assert(
        fc.property(power, ([base, exponent]) => {
          if (base ** exponent <= MAX) {
            expect(pow(base, exponent)).toBe(base ** exponent);
          } else {
            expect(
              throwsOneOf(
                () => pow(base, exponent),
                n < 128n ? [CAST] : ['UintN: multiplication overflow', CAST],
              ),
            ).toBe(true);
          }
        }),
        { numRuns: PURE_RUNS },
      );
    }, 60_000);
  }
});

describe('UintN property: pow, impure wrappers', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  for (const { n, exponent, pow } of [
    { n: 64n, exponent: 3n, pow: (b: bigint) => uintNSimulator.pow64_3(b) },
    { n: 64n, exponent: 18n, pow: (b: bigint) => uintNSimulator.pow64_18(b) },
    { n: 85n, exponent: 3n, pow: (b: bigint) => uintNSimulator.pow85_3(b) },
  ]) {
    const base = fc.bigInt({
      min: 0n,
      max: nthRoot((1n << n) - 1n, exponent),
    });

    it(`should return base^${exponent} from UintN<${n}>.pow(base, ${exponent})`, async () => {
      await fc.assert(
        fc.asyncProperty(base, async (b) => {
          expect(await pow(b)).toBe(b ** exponent);
        }),
        { numRuns: PROPERTY_RUNS },
      );
    });
  }

  it('should agree with the pure circuit on an exponent at run time', async () => {
    const power = fc
      .bigInt({ min: 1n, max: 255n })
      .chain((exponent) =>
        fc.tuple(
          fc.bigInt({ min: 0n, max: nthRoot(255n, exponent) }),
          fc.constant(exponent),
        ),
      );

    await fc.assert(
      fc.asyncProperty(power, async ([base, exponent]) => {
        expect(await uintNSimulator.pow8(base, exponent)).toBe(
          pureCircuits.U8_pow(base, exponent),
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
