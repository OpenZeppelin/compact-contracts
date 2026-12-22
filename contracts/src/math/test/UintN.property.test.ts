import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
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

describe('UintN property: Uint<64>, Uint<247> and Uint<248>, pure circuits', () => {
  const PURE_WIDTHS = [
    {
      n: 64n,
      add: pureCircuits.U64_wrappingAdd,
      sub: pureCircuits.U64_wrappingSub,
      min: pureCircuits.U64_min,
      max: pureCircuits.U64_max,
    },
    {
      n: 247n,
      add: pureCircuits.U247_wrappingAdd,
      sub: pureCircuits.U247_wrappingSub,
      min: pureCircuits.U247_min,
      max: pureCircuits.U247_max,
    },
    {
      n: 248n,
      add: pureCircuits.U248_wrappingAdd,
      sub: pureCircuits.U248_wrappingSub,
      min: pureCircuits.U248_min,
      max: pureCircuits.U248_max,
    },
  ];

  for (const { n, add, sub, min, max } of PURE_WIDTHS) {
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

const POW_CAST_FAILURE =
  'cast from Field or Uint value to smaller Uint value failed';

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
            expect(() => pow(b)).toThrow(POW_CAST_FAILURE);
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
          expect(pow).toThrow(POW_CAST_FAILURE);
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
