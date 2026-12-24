import { beforeAll, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { isqrt, nthRoot } from '#test-utils/fixtures/math.js';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockUintN/contract/index.js';
import { UintNSimulator } from './simulators/UintNSimulator.js';

let uintNSimulator: UintNSimulator;

/** The mock's wrappers for one instantiation `UintN<n>`. */
type Width = {
  n: bigint;
  maxValue: () => Promise<bigint>;
  add: (a: bigint, b: bigint) => Promise<bigint>;
  sub: (a: bigint, b: bigint) => Promise<bigint>;
  wrappingAdd: (a: bigint, b: bigint) => Promise<bigint>;
  wrappingSub: (a: bigint, b: bigint) => Promise<bigint>;
  min: (a: bigint, b: bigint) => Promise<bigint>;
  max: (a: bigint, b: bigint) => Promise<bigint>;
};

const WIDTHS: Width[] = [
  {
    n: 7n,
    maxValue: () => uintNSimulator.MAX_7(),
    add: (a, b) => uintNSimulator.add7(a, b),
    sub: (a, b) => uintNSimulator.sub7(a, b),
    wrappingAdd: (a, b) => uintNSimulator.wrappingAdd7(a, b),
    wrappingSub: (a, b) => uintNSimulator.wrappingSub7(a, b),
    min: (a, b) => uintNSimulator.min7(a, b),
    max: (a, b) => uintNSimulator.max7(a, b),
  },
  {
    n: 8n,
    maxValue: () => uintNSimulator.MAX_8(),
    add: (a, b) => uintNSimulator.add8(a, b),
    sub: (a, b) => uintNSimulator.sub8(a, b),
    wrappingAdd: (a, b) => uintNSimulator.wrappingAdd8(a, b),
    wrappingSub: (a, b) => uintNSimulator.wrappingSub8(a, b),
    min: (a, b) => uintNSimulator.min8(a, b),
    max: (a, b) => uintNSimulator.max8(a, b),
  },
  {
    n: 64n,
    maxValue: () => uintNSimulator.MAX_64(),
    add: (a, b) => uintNSimulator.add64(a, b),
    sub: (a, b) => uintNSimulator.sub64(a, b),
    wrappingAdd: (a, b) => uintNSimulator.wrappingAdd64(a, b),
    wrappingSub: (a, b) => uintNSimulator.wrappingSub64(a, b),
    min: (a, b) => uintNSimulator.min64(a, b),
    max: (a, b) => uintNSimulator.max64(a, b),
  },
  {
    n: 247n,
    maxValue: () => uintNSimulator.MAX_247(),
    add: (a, b) => uintNSimulator.add247(a, b),
    sub: (a, b) => uintNSimulator.sub247(a, b),
    wrappingAdd: (a, b) => uintNSimulator.wrappingAdd247(a, b),
    wrappingSub: (a, b) => uintNSimulator.wrappingSub247(a, b),
    min: (a, b) => uintNSimulator.min247(a, b),
    max: (a, b) => uintNSimulator.max247(a, b),
  },
  {
    n: 248n,
    maxValue: () => uintNSimulator.MAX_248(),
    add: (a, b) => uintNSimulator.add248(a, b),
    sub: (a, b) => uintNSimulator.sub248(a, b),
    wrappingAdd: (a, b) => uintNSimulator.wrappingAdd248(a, b),
    wrappingSub: (a, b) => uintNSimulator.wrappingSub248(a, b),
    min: (a, b) => uintNSimulator.min248(a, b),
    max: (a, b) => uintNSimulator.max248(a, b),
  },
];

/** `[a, b, expected]` for every pair of `Uint<n>`. */
type TruthTable = readonly (readonly [bigint, bigint, bigint])[];

/** Widths too narrow for the `WIDTHS` literals, tested pair by pair. */
const DEGENERATE: (Width & {
  sums: TruthTable;
  differences: TruthTable;
  minima: TruthTable;
  maxima: TruthTable;
})[] = [
  {
    n: 0n,
    maxValue: () => uintNSimulator.MAX_0(),
    add: (a, b) => uintNSimulator.add0(a, b),
    sub: (a, b) => uintNSimulator.sub0(a, b),
    wrappingAdd: (a, b) => uintNSimulator.wrappingAdd0(a, b),
    wrappingSub: (a, b) => uintNSimulator.wrappingSub0(a, b),
    min: (a, b) => uintNSimulator.min0(a, b),
    max: (a, b) => uintNSimulator.max0(a, b),
    sums: [[0n, 0n, 0n]],
    differences: [[0n, 0n, 0n]],
    minima: [[0n, 0n, 0n]],
    maxima: [[0n, 0n, 0n]],
  },
  {
    n: 1n,
    maxValue: () => uintNSimulator.MAX_1(),
    add: (a, b) => uintNSimulator.add1(a, b),
    sub: (a, b) => uintNSimulator.sub1(a, b),
    wrappingAdd: (a, b) => uintNSimulator.wrappingAdd1(a, b),
    wrappingSub: (a, b) => uintNSimulator.wrappingSub1(a, b),
    min: (a, b) => uintNSimulator.min1(a, b),
    max: (a, b) => uintNSimulator.max1(a, b),
    sums: [
      [0n, 0n, 0n],
      [0n, 1n, 1n],
      [1n, 0n, 1n],
      [1n, 1n, 0n],
    ],
    differences: [
      [0n, 0n, 0n],
      [0n, 1n, 1n],
      [1n, 0n, 1n],
      [1n, 1n, 0n],
    ],
    minima: [
      [0n, 0n, 0n],
      [0n, 1n, 0n],
      [1n, 0n, 0n],
      [1n, 1n, 1n],
    ],
    maxima: [
      [0n, 0n, 0n],
      [0n, 1n, 1n],
      [1n, 0n, 1n],
      [1n, 1n, 1n],
    ],
  },
];

/** The mock's pure re-exports (`U<n>_*`), called through the contract's circuits. */
const PURE_REEXPORTS: Width[] = [
  {
    n: 0n,
    maxValue: () => uintNSimulator.circuits.pure.U0_MAX(),
    add: (a, b) => uintNSimulator.circuits.pure.U0_add(a, b),
    sub: (a, b) => uintNSimulator.circuits.pure.U0_sub(a, b),
    wrappingAdd: (a, b) => uintNSimulator.circuits.pure.U0_wrappingAdd(a, b),
    wrappingSub: (a, b) => uintNSimulator.circuits.pure.U0_wrappingSub(a, b),
    min: (a, b) => uintNSimulator.circuits.pure.U0_min(a, b),
    max: (a, b) => uintNSimulator.circuits.pure.U0_max(a, b),
  },
  {
    n: 1n,
    maxValue: () => uintNSimulator.circuits.pure.U1_MAX(),
    add: (a, b) => uintNSimulator.circuits.pure.U1_add(a, b),
    sub: (a, b) => uintNSimulator.circuits.pure.U1_sub(a, b),
    wrappingAdd: (a, b) => uintNSimulator.circuits.pure.U1_wrappingAdd(a, b),
    wrappingSub: (a, b) => uintNSimulator.circuits.pure.U1_wrappingSub(a, b),
    min: (a, b) => uintNSimulator.circuits.pure.U1_min(a, b),
    max: (a, b) => uintNSimulator.circuits.pure.U1_max(a, b),
  },
  {
    n: 7n,
    maxValue: () => uintNSimulator.circuits.pure.U7_MAX(),
    add: (a, b) => uintNSimulator.circuits.pure.U7_add(a, b),
    sub: (a, b) => uintNSimulator.circuits.pure.U7_sub(a, b),
    wrappingAdd: (a, b) => uintNSimulator.circuits.pure.U7_wrappingAdd(a, b),
    wrappingSub: (a, b) => uintNSimulator.circuits.pure.U7_wrappingSub(a, b),
    min: (a, b) => uintNSimulator.circuits.pure.U7_min(a, b),
    max: (a, b) => uintNSimulator.circuits.pure.U7_max(a, b),
  },
  {
    n: 8n,
    maxValue: () => uintNSimulator.circuits.pure.U8_MAX(),
    add: (a, b) => uintNSimulator.circuits.pure.U8_add(a, b),
    sub: (a, b) => uintNSimulator.circuits.pure.U8_sub(a, b),
    wrappingAdd: (a, b) => uintNSimulator.circuits.pure.U8_wrappingAdd(a, b),
    wrappingSub: (a, b) => uintNSimulator.circuits.pure.U8_wrappingSub(a, b),
    min: (a, b) => uintNSimulator.circuits.pure.U8_min(a, b),
    max: (a, b) => uintNSimulator.circuits.pure.U8_max(a, b),
  },
  {
    n: 64n,
    maxValue: () => uintNSimulator.circuits.pure.U64_MAX(),
    add: (a, b) => uintNSimulator.circuits.pure.U64_add(a, b),
    sub: (a, b) => uintNSimulator.circuits.pure.U64_sub(a, b),
    wrappingAdd: (a, b) => uintNSimulator.circuits.pure.U64_wrappingAdd(a, b),
    wrappingSub: (a, b) => uintNSimulator.circuits.pure.U64_wrappingSub(a, b),
    min: (a, b) => uintNSimulator.circuits.pure.U64_min(a, b),
    max: (a, b) => uintNSimulator.circuits.pure.U64_max(a, b),
  },
  {
    n: 247n,
    maxValue: () => uintNSimulator.circuits.pure.U247_MAX(),
    add: (a, b) => uintNSimulator.circuits.pure.U247_add(a, b),
    sub: (a, b) => uintNSimulator.circuits.pure.U247_sub(a, b),
    wrappingAdd: (a, b) => uintNSimulator.circuits.pure.U247_wrappingAdd(a, b),
    wrappingSub: (a, b) => uintNSimulator.circuits.pure.U247_wrappingSub(a, b),
    min: (a, b) => uintNSimulator.circuits.pure.U247_min(a, b),
    max: (a, b) => uintNSimulator.circuits.pure.U247_max(a, b),
  },
  {
    n: 248n,
    maxValue: () => uintNSimulator.circuits.pure.U248_MAX(),
    add: (a, b) => uintNSimulator.circuits.pure.U248_add(a, b),
    sub: (a, b) => uintNSimulator.circuits.pure.U248_sub(a, b),
    wrappingAdd: (a, b) => uintNSimulator.circuits.pure.U248_wrappingAdd(a, b),
    wrappingSub: (a, b) => uintNSimulator.circuits.pure.U248_wrappingSub(a, b),
    min: (a, b) => uintNSimulator.circuits.pure.U248_min(a, b),
    max: (a, b) => uintNSimulator.circuits.pure.U248_max(a, b),
  },
];

/** `M = 2^n`, the largest `Uint<n>`, `2^(n-1)`, and a mid-range value. */
const bounds = (n: bigint) => {
  const M = 1n << n;
  return { M, MAX: M - 1n, half: M / 2n, mid: M / 3n };
};

/** `[name of a, a, name of b, b]` with `a <= b`. */
type OrderedPairs = readonly (readonly [string, bigint, string, bigint])[];

/** Pairs at both ends of `Uint<n>`, and across `2^64` where the width holds it. */
const orderedPairs = (n: bigint): OrderedPairs => {
  const { MAX } = bounds(n);
  const pairs: OrderedPairs = [
    ['0', 0n, '0', 0n],
    ['0', 0n, '1', 1n],
    ['3', 3n, '7', 7n],
    ['7', 7n, '7', 7n],
    ['0', 0n, 'MAX', MAX],
    ['1', 1n, 'MAX', MAX],
    ['MAX - 1', MAX - 1n, 'MAX', MAX],
    ['MAX', MAX, 'MAX', MAX],
  ];
  return n > 64n
    ? [...pairs, ['2^64 - 1', (1n << 64n) - 1n, '2^64', 1n << 64n]]
    : pairs;
};

/** The bindings' type error for an argument of `M`, one past `Uint<n>`. */
const outOfRange = (M: bigint): string =>
  `expected value of type Uint<0..${M}> but received ${M}n`;

const CAST = 'cast from Field or Uint value to smaller Uint value failed';

/** The runtime's error for a cast of `value` to a `Uint` that cannot hold it. */
const castFailed = (value: bigint, max: bigint): string =>
  `${CAST}: ${value} is greater than ${max}`;

const UNDERFLOW = 'UintN: subtraction underflow';

describe('UintN', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  describe('MAX', () => {
    for (const { n, maxValue } of WIDTHS) {
      it(`should return 2^${n} - 1 for Uint<${n}>`, async () => {
        expect(await maxValue()).toBe((1n << n) - 1n);
      });
    }
  });

  describe('add', () => {
    for (const { n, add } of WIDTHS) {
      const { M, MAX, half, mid } = bounds(n);

      describe(`Uint<${n}>`, () => {
        it('should return 0 for 0 + 0', async () => {
          expect(await add(0n, 0n)).toBe(0n);
        });

        it('should return a for a + 0', async () => {
          expect(await add(mid, 0n)).toBe(mid);
        });

        it('should return MAX for (MAX - b) + b', async () => {
          expect(await add(MAX - mid, mid)).toBe(MAX);
        });

        it('should fail on (MAX - b + 1) + b', async () => {
          await expectRejection(add(MAX - mid + 1n, mid), castFailed(M, MAX));
        });

        it(`should fail on 2^${n - 1n} + 2^${n - 1n}`, async () => {
          await expectRejection(add(half, half), castFailed(M, MAX));
        });

        it('should fail on 1 + MAX', async () => {
          await expectRejection(add(1n, MAX), castFailed(M, MAX));
        });

        it('should fail on MAX + MAX', async () => {
          await expectRejection(add(MAX, MAX), castFailed(2n * MAX, MAX));
        });

        it(`should reject 2^${n} as the first operand`, async () => {
          await expectRejection(add(M, 0n), outOfRange(M));
        });

        it(`should reject 2^${n} as the second operand`, async () => {
          await expectRejection(add(0n, M), outOfRange(M));
        });
      });
    }
  });

  describe('sub', () => {
    for (const { n, sub } of WIDTHS) {
      const { M, MAX, mid } = bounds(n);

      describe(`Uint<${n}>`, () => {
        it('should return 0 for a - a', async () => {
          expect(await sub(mid, mid)).toBe(0n);
        });

        it('should return a for a - 0', async () => {
          expect(await sub(mid, 0n)).toBe(mid);
        });

        it('should return MAX - b for MAX - b', async () => {
          expect(await sub(MAX, mid)).toBe(MAX - mid);
        });

        it('should fail on 0 - 1', async () => {
          await expectRejection(sub(0n, 1n), UNDERFLOW);
        });

        it('should fail on a - (a + 1)', async () => {
          await expectRejection(sub(mid, mid + 1n), UNDERFLOW);
        });

        it('should fail on 0 - MAX', async () => {
          await expectRejection(sub(0n, MAX), UNDERFLOW);
        });

        it(`should reject 2^${n} as the first operand`, async () => {
          await expectRejection(sub(M, 0n), outOfRange(M));
        });

        it(`should reject 2^${n} as the second operand`, async () => {
          await expectRejection(sub(0n, M), outOfRange(M));
        });
      });
    }
  });

  describe('wrappingAdd', () => {
    for (const { n, wrappingAdd } of WIDTHS) {
      const { M, MAX, half, mid } = bounds(n);

      describe(`Uint<${n}>`, () => {
        it('should return 0 for 0 + 0', async () => {
          expect(await wrappingAdd(0n, 0n)).toBe(0n);
        });

        it('should return 2 for 1 + 1', async () => {
          expect(await wrappingAdd(1n, 1n)).toBe(2n);
        });

        it('should return a for a + 0', async () => {
          expect(await wrappingAdd(mid, 0n)).toBe(mid);
        });

        it('should return MAX for (MAX - b) + b', async () => {
          expect(await wrappingAdd(MAX - mid, mid)).toBe(MAX);
        });

        it(`should return MAX for 2^${n - 1n} + (2^${n - 1n} - 1)`, async () => {
          expect(await wrappingAdd(half, half - 1n)).toBe(MAX);
        });

        it('should wrap (MAX - b + 1) + b to 0', async () => {
          expect(await wrappingAdd(MAX - mid + 1n, mid)).toBe(0n);
        });

        it(`should wrap 2^${n - 1n} + 2^${n - 1n} to 0`, async () => {
          expect(await wrappingAdd(half, half)).toBe(0n);
        });

        it('should wrap MAX + 1 to 0', async () => {
          expect(await wrappingAdd(MAX, 1n)).toBe(0n);
        });

        it('should wrap 1 + MAX to 0', async () => {
          expect(await wrappingAdd(1n, MAX)).toBe(0n);
        });

        it('should wrap MAX + MAX to MAX - 1', async () => {
          expect(await wrappingAdd(MAX, MAX)).toBe(MAX - 1n);
        });

        it(`should reject 2^${n} as the first operand`, async () => {
          await expectRejection(wrappingAdd(M, 0n), outOfRange(M));
        });

        it(`should reject 2^${n} as the second operand`, async () => {
          await expectRejection(wrappingAdd(0n, M), outOfRange(M));
        });
      });
    }
  });

  describe('wrappingSub', () => {
    for (const { n, wrappingSub } of WIDTHS) {
      const { M, MAX, mid } = bounds(n);

      describe(`Uint<${n}>`, () => {
        it('should return 0 for 0 - 0', async () => {
          expect(await wrappingSub(0n, 0n)).toBe(0n);
        });

        it('should return 0 for 1 - 1', async () => {
          expect(await wrappingSub(1n, 1n)).toBe(0n);
        });

        it('should return a for a - 0', async () => {
          expect(await wrappingSub(mid, 0n)).toBe(mid);
        });

        it('should return 0 for a - a', async () => {
          expect(await wrappingSub(mid, mid)).toBe(0n);
        });

        it('should return 0 for MAX - MAX', async () => {
          expect(await wrappingSub(MAX, MAX)).toBe(0n);
        });

        it('should wrap 0 - 1 to MAX', async () => {
          expect(await wrappingSub(0n, 1n)).toBe(MAX);
        });

        it('should wrap 3 - 5 to MAX - 1', async () => {
          expect(await wrappingSub(3n, 5n)).toBe(MAX - 1n);
        });

        it('should wrap 0 - MAX to 1', async () => {
          expect(await wrappingSub(0n, MAX)).toBe(1n);
        });

        it(`should reject 2^${n} as the first operand`, async () => {
          await expectRejection(wrappingSub(M, 0n), outOfRange(M));
        });

        it(`should reject 2^${n} as the second operand`, async () => {
          await expectRejection(wrappingSub(0n, M), outOfRange(M));
        });
      });
    }
  });

  describe('min', () => {
    for (const { n, min } of WIDTHS) {
      const { M } = bounds(n);

      describe(`Uint<${n}>`, () => {
        for (const [smaller, a, larger, b] of orderedPairs(n)) {
          it(`should return ${smaller} for ${smaller} and ${larger}`, async () => {
            expect(await min(a, b)).toBe(a);
          });

          if (a !== b) {
            it(`should return ${smaller} for ${larger} and ${smaller}`, async () => {
              expect(await min(b, a)).toBe(a);
            });
          }
        }

        it(`should reject 2^${n} as the first operand`, async () => {
          await expectRejection(min(M, 0n), outOfRange(M));
        });

        it(`should reject 2^${n} as the second operand`, async () => {
          await expectRejection(min(0n, M), outOfRange(M));
        });
      });
    }
  });

  describe('max', () => {
    for (const { n, max } of WIDTHS) {
      const { M } = bounds(n);

      describe(`Uint<${n}>`, () => {
        for (const [smaller, a, larger, b] of orderedPairs(n)) {
          it(`should return ${larger} for ${smaller} and ${larger}`, async () => {
            expect(await max(a, b)).toBe(b);
          });

          if (a !== b) {
            it(`should return ${larger} for ${larger} and ${smaller}`, async () => {
              expect(await max(b, a)).toBe(b);
            });
          }
        }

        it(`should reject 2^${n} as the first operand`, async () => {
          await expectRejection(max(M, 0n), outOfRange(M));
        });

        it(`should reject 2^${n} as the second operand`, async () => {
          await expectRejection(max(0n, M), outOfRange(M));
        });
      });
    }
  });
});

describe('UintN: Uint<0> and Uint<1>, whole domain', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  for (const {
    n,
    maxValue,
    add,
    sub,
    wrappingAdd,
    wrappingSub,
    min,
    max,
    sums,
    differences,
    minima,
    maxima,
  } of DEGENERATE) {
    const M = 1n << n;

    describe(`Uint<${n}>`, () => {
      it(`should return ${M - 1n} from MAX`, async () => {
        expect(await maxValue()).toBe(M - 1n);
      });

      describe('add', () => {
        for (const [a, b, sum] of sums) {
          if (a + b < M) {
            it(`should return ${sum} for ${a} + ${b}`, async () => {
              expect(await add(a, b)).toBe(sum);
            });
          } else {
            it(`should fail on ${a} + ${b}`, async () => {
              await expectRejection(add(a, b), castFailed(a + b, M - 1n));
            });
          }
        }
      });

      describe('sub', () => {
        for (const [a, b, difference] of differences) {
          if (a >= b) {
            it(`should return ${difference} for ${a} - ${b}`, async () => {
              expect(await sub(a, b)).toBe(difference);
            });
          } else {
            it(`should fail on ${a} - ${b}`, async () => {
              await expectRejection(sub(a, b), UNDERFLOW);
            });
          }
        }
      });

      describe('wrappingAdd', () => {
        for (const [a, b, sum] of sums) {
          it(`should return ${sum} for ${a} + ${b}`, async () => {
            expect(await wrappingAdd(a, b)).toBe(sum);
          });
        }

        it(`should reject 2^${n} as the first operand`, async () => {
          await expectRejection(wrappingAdd(M, 0n), outOfRange(M));
        });

        it(`should reject 2^${n} as the second operand`, async () => {
          await expectRejection(wrappingAdd(0n, M), outOfRange(M));
        });
      });

      describe('wrappingSub', () => {
        for (const [a, b, difference] of differences) {
          it(`should return ${difference} for ${a} - ${b}`, async () => {
            expect(await wrappingSub(a, b)).toBe(difference);
          });
        }

        it(`should reject 2^${n} as the first operand`, async () => {
          await expectRejection(wrappingSub(M, 0n), outOfRange(M));
        });

        it(`should reject 2^${n} as the second operand`, async () => {
          await expectRejection(wrappingSub(0n, M), outOfRange(M));
        });
      });

      describe('min', () => {
        for (const [a, b, minimum] of minima) {
          it(`should return ${minimum} for ${a} and ${b}`, async () => {
            expect(await min(a, b)).toBe(minimum);
          });
        }

        it(`should reject 2^${n} as the first operand`, async () => {
          await expectRejection(min(M, 0n), outOfRange(M));
        });

        it(`should reject 2^${n} as the second operand`, async () => {
          await expectRejection(min(0n, M), outOfRange(M));
        });
      });

      describe('max', () => {
        for (const [a, b, maximum] of maxima) {
          it(`should return ${maximum} for ${a} and ${b}`, async () => {
            expect(await max(a, b)).toBe(maximum);
          });
        }

        it(`should reject 2^${n} as the first operand`, async () => {
          await expectRejection(max(M, 0n), outOfRange(M));
        });

        it(`should reject 2^${n} as the second operand`, async () => {
          await expectRejection(max(0n, M), outOfRange(M));
        });
      });
    });
  }
});

describe('UintN: pure re-exports', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  for (const {
    n,
    maxValue,
    add,
    sub,
    wrappingAdd,
    wrappingSub,
    min,
    max,
  } of PURE_REEXPORTS) {
    const M = 1n << n;
    const MAX = M - 1n;

    describe(`Uint<${n}>`, () => {
      it(`should return 2^${n} - 1 from MAX`, async () => {
        expect(await maxValue()).toBe(MAX);
      });

      it('should return MAX from add(MAX, 0) and sub(MAX, 0)', async () => {
        expect(await add(MAX, 0n)).toBe(MAX);
        expect(await sub(MAX, 0n)).toBe(MAX);
      });

      if (MAX > 0n) {
        it('should fail on add(MAX, 1) and sub(0, 1)', async () => {
          await expectRejection(add(MAX, 1n), castFailed(M, MAX));
          await expectRejection(sub(0n, 1n), UNDERFLOW);
        });
      }

      it(`should reject 2^${n} as an add or sub operand`, async () => {
        await expectRejection(add(M, 0n), outOfRange(M));
        await expectRejection(sub(0n, M), outOfRange(M));
      });

      it(`should return (MAX + MAX) mod 2^${n} from wrappingAdd`, async () => {
        expect(await wrappingAdd(MAX, MAX)).toBe((MAX + MAX) % M);
      });

      it(`should return (0 - MAX) mod 2^${n} from wrappingSub`, async () => {
        expect(await wrappingSub(0n, MAX)).toBe((M - MAX) % M);
      });

      it(`should reject 2^${n} as a wrappingAdd operand`, async () => {
        await expectRejection(wrappingAdd(M, 0n), outOfRange(M));
      });

      it(`should reject 2^${n} as a wrappingSub operand`, async () => {
        await expectRejection(wrappingSub(0n, M), outOfRange(M));
      });

      it('should return 0 from min(0, MAX)', async () => {
        expect(await min(0n, MAX)).toBe(0n);
      });

      it('should return MAX from max(0, MAX)', async () => {
        expect(await max(0n, MAX)).toBe(MAX);
      });

      it(`should reject 2^${n} as a min operand`, async () => {
        await expectRejection(min(M, 0n), outOfRange(M));
      });

      it(`should reject 2^${n} as a max operand`, async () => {
        await expectRejection(max(0n, M), outOfRange(M));
      });
    });
  }
});

/** `UintN<n>.pow(base, e)`, through the wrapper that fixes `e` and the pure circuit. */
type PowCase = {
  n: bigint;
  e: bigint;
  impure: (base: bigint) => Promise<bigint>;
  pure: (base: bigint) => Promise<bigint>;
};

const POW_CASES: PowCase[] = [
  {
    n: 0n,
    e: 0n,
    impure: (base) => uintNSimulator.pow0_0(base),
    pure: (base) => uintNSimulator.circuits.pure.U0_pow(base, 0n),
  },
  {
    n: 0n,
    e: 3n,
    impure: (base) => uintNSimulator.pow0_3(base),
    pure: (base) => uintNSimulator.circuits.pure.U0_pow(base, 3n),
  },
  {
    n: 7n,
    e: 3n,
    impure: (base) => uintNSimulator.pow7_3(base),
    pure: (base) => uintNSimulator.circuits.pure.U7_pow(base, 3n),
  },
  {
    n: 8n,
    e: 0n,
    impure: (base) => uintNSimulator.pow8_0(base),
    pure: (base) => uintNSimulator.circuits.pure.U8_pow(base, 0n),
  },
  {
    n: 8n,
    e: 1n,
    impure: (base) => uintNSimulator.pow8_1(base),
    pure: (base) => uintNSimulator.circuits.pure.U8_pow(base, 1n),
  },
  {
    n: 8n,
    e: 2n,
    impure: (base) => uintNSimulator.pow8_2(base),
    pure: (base) => uintNSimulator.circuits.pure.U8_pow(base, 2n),
  },
  {
    n: 8n,
    e: 5n,
    impure: (base) => uintNSimulator.pow8_5(base),
    pure: (base) => uintNSimulator.circuits.pure.U8_pow(base, 5n),
  },
  {
    n: 64n,
    e: 2n,
    impure: (base) => uintNSimulator.pow64_2(base),
    pure: (base) => uintNSimulator.circuits.pure.U64_pow(base, 2n),
  },
  {
    n: 64n,
    e: 3n,
    impure: (base) => uintNSimulator.pow64_3(base),
    pure: (base) => uintNSimulator.circuits.pure.U64_pow(base, 3n),
  },
  {
    n: 64n,
    e: 18n,
    impure: (base) => uintNSimulator.pow64_18(base),
    pure: (base) => uintNSimulator.circuits.pure.U64_pow(base, 18n),
  },
  {
    n: 84n,
    e: 3n,
    impure: (base) => uintNSimulator.pow84_3(base),
    pure: (base) => uintNSimulator.circuits.pure.U84_pow(base, 3n),
  },
  {
    n: 85n,
    e: 3n,
    impure: (base) => uintNSimulator.pow85_3(base),
    pure: (base) => uintNSimulator.circuits.pure.U85_pow(base, 3n),
  },
  {
    n: 248n,
    e: 1n,
    impure: (base) => uintNSimulator.pow248_1(base),
    pure: (base) => uintNSimulator.circuits.pure.U248_pow(base, 1n),
  },
  {
    n: 248n,
    e: 2n,
    impure: (base) => uintNSimulator.pow248_2(base),
    pure: (base) => uintNSimulator.circuits.pure.U248_pow(base, 2n),
  },
];

/**
 * The error for a power of a `Uint<n>` that does not fit. At 248 bits the size
 * check catches every square that overflows. Up to 127 bits the cast does.
 */
const powOverflow = (n: bigint): string =>
  n === 248n ? 'UintN: multiplication overflow' : CAST;

describe('UintN: pow', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  for (const { n, e, impure, pure } of POW_CASES) {
    const M = 1n << n;
    const MAX = M - 1n;
    // The largest base whose power fits, and the next one.
    const edge = e === 0n ? MAX : nthRoot(MAX, e);
    const bases = [
      0n,
      1n,
      2n,
      3n,
      M / 3n,
      edge,
      edge + 1n,
      MAX - 1n,
      MAX,
    ].filter(
      (base, index, all) =>
        base >= 0n && base <= MAX && all.indexOf(base) === index,
    );

    for (const [backend, pow] of [
      ['impure', impure],
      ['pure', pure],
    ] as const) {
      describe(`UintN<${n}>.pow(base, ${e}), ${backend}`, () => {
        for (const base of bases) {
          if (base ** e < M) {
            it(`should return ${base}^${e}`, async () => {
              expect(await pow(base)).toBe(base ** e);
            });
          } else {
            it(`should fail on ${base}^${e}`, async () => {
              await expectRejection(pow(base), powOverflow(n));
            });
          }
        }

        it(`should reject 2^${n} as the base`, async () => {
          await expectRejection(pow(M), outOfRange(M));
        });
      });
    }
  }
});

// Run-time exponents at 64, 128 and 248 bits are in
// `UintNFixedWidth.unit.test.ts`.
describe('UintN: pow, exponent at run time', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  for (const [backend, pow] of [
    [
      'impure',
      (base: bigint, exponent: bigint) => uintNSimulator.pow8(base, exponent),
    ],
    [
      'pure',
      (base: bigint, exponent: bigint) =>
        uintNSimulator.circuits.pure.U8_pow(base, exponent),
    ],
  ] as const) {
    describe(`UintN<8>.pow, ${backend}`, () => {
      for (const exponent of [0n, 1n, 2n, 7n, 8n, 128n, 255n]) {
        for (const base of [0n, 1n, 2n, 15n, 255n]) {
          if (base ** exponent < 256n) {
            it(`should return ${base}^${exponent}`, async () => {
              expect(await pow(base, exponent)).toBe(base ** exponent);
            });
          } else {
            it(`should fail on ${base}^${exponent}`, async () => {
              await expectRejection(pow(base, exponent), powOverflow(8n));
            });
          }
        }
      }

      it('should reject 256 as the base and as the exponent', async () => {
        await expectRejection(pow(256n, 1n), outOfRange(256n));
        await expectRejection(pow(1n, 256n), outOfRange(256n));
      });
    });
  }
});

// Every circuit at 64, 128 and 248 bits is in `UintNFixedWidth.unit.test.ts`,
// and the narrow widths are swept in `UintN.property.test.ts`.
describe('UintN: products, divisions and roots at the edge widths', () => {
  let pure: UintNSimulator['circuits']['pure'];

  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
    pure = uintNSimulator.circuits.pure;
  });

  describe('Uint<0>', () => {
    const NOTHING = { low: 0n, high: 0n };

    it('should return 0 from every product', async () => {
      expect(await pure.U0_mul(0n, 0n)).toBe(0n);
      expect(await pure.U0_tryMul(0n, 0n)).toStrictEqual({
        is_some: true,
        value: 0n,
      });
      expect(await pure.U0_wideningMul(0n, 0n)).toStrictEqual(NOTHING);
      expect(await pure.U0_verifyWideningMul(0n, 0n, NOTHING)).toStrictEqual(
        [],
      );
    });

    it('should fail every division, whose divisor can only be 0', async () => {
      const result = { quotient: 0n, remainder: 0n };
      for (const division of [
        pure.U0_divRem(0n, 0n),
        pure.U0_div(0n, 0n),
        pure.U0_rem(0n, 0n),
        pure.U0_verifyDivRem(0n, 0n, result),
        pure.U0_verifyDiv(0n, 0n, 0n),
      ]) {
        await expectRejection(division, 'UintN: division by zero');
      }
    });

    it('should return 0 from sqrt and accept it', async () => {
      expect(await pure.U0_sqrt(0n)).toBe(0n);
      expect(await pure.U0_verifySqrt(0n, 0n)).toStrictEqual([]);
    });
  });

  describe('Uint<129>, one above the narrow algorithms', () => {
    const { M, MAX, half } = bounds(129n);

    for (const [a, b] of [
      [0n, MAX],
      [1n, MAX],
      [MAX, MAX],
      [half, 2n],
      [half - 1n, half + 1n],
      [(1n << 124n) - 1n, (1n << 124n) + 1n],
    ]) {
      it(`should return the full product of ${a} and ${b}`, async () => {
        expect(await pure.U129_wideningMul(a, b)).toStrictEqual({
          low: (a * b) % M,
          high: (a * b) / M,
        });
      });
    }

    for (const [a, b] of [
      [0n, 1n],
      [MAX, 1n],
      [MAX, 2n],
      [MAX, 3n],
      [MAX, half],
      [MAX, MAX],
      [half, MAX],
    ]) {
      it(`should return ${a / b} remainder ${a % b} for ${a} / ${b}`, async () => {
        expect(await pure.U129_divRem(a, b)).toStrictEqual({
          quotient: a / b,
          remainder: a % b,
        });
      });
    }

    it('should fail from verifyWideningMul on a right product', async () => {
      await expectRejection(
        pure.U129_verifyWideningMul(3n, 5n, { low: 15n, high: 0n }),
        'UintN: N must be at most 128',
      );
    });

    it('should fail from verifyWideningMul on a product above the field modulus', async () => {
      const product = MAX * MAX;

      await expectRejection(
        pure.U129_verifyWideningMul(MAX, MAX, {
          low: product % M,
          high: product / M,
        }),
        'UintN: N must be at most 128',
      );
    });
  });

  // From these widths up a product can fit without either factor being short
  // enough to prove it, so `mul` and `tryMul` count leading zeros.
  describe('Uint<166> and Uint<170>, two factors of the same length', () => {
    it('should return 2^168 from mul for 2^84 * 2^84 at 170 bits', async () => {
      const factor = 1n << 84n;

      expect(await pure.U170_mul(factor, factor)).toBe(1n << 168n);
    });

    it('should fail from mul on 2^85 * 2^85 at 170 bits', async () => {
      const factor = 1n << 85n;

      await expectRejection(
        pure.U170_mul(factor, factor),
        'UintN: multiplication overflow',
      );
    });

    it('should return some 2^164 from tryMul for 2^82 * 2^82 at 166 bits', async () => {
      const factor = 1n << 82n;

      expect(await pure.U166_tryMul(factor, factor)).toStrictEqual({
        is_some: true,
        value: 1n << 164n,
      });
    });

    it('should return none from tryMul for 2^83 * 2^83 at 166 bits', async () => {
      const factor = 1n << 83n;

      expect(await pure.U166_tryMul(factor, factor)).toStrictEqual({
        is_some: false,
        value: 0n,
      });
    });
  });

  // `sqrt` picks its loop from six root sizes by `N`.
  describe('sqrt and verifySqrt at the edges of each root size', () => {
    const EDGES = [
      { n: 8n, sqrt: pureCircuits.U8_sqrt, verify: pureCircuits.U8_verifySqrt },
      { n: 9n, sqrt: pureCircuits.U9_sqrt, verify: pureCircuits.U9_verifySqrt },
      {
        n: 16n,
        sqrt: pureCircuits.U16_sqrt,
        verify: pureCircuits.U16_verifySqrt,
      },
      {
        n: 17n,
        sqrt: pureCircuits.U17_sqrt,
        verify: pureCircuits.U17_verifySqrt,
      },
      {
        n: 32n,
        sqrt: pureCircuits.U32_sqrt,
        verify: pureCircuits.U32_verifySqrt,
      },
      {
        n: 33n,
        sqrt: pureCircuits.U33_sqrt,
        verify: pureCircuits.U33_verifySqrt,
      },
      {
        n: 65n,
        sqrt: pureCircuits.U65_sqrt,
        verify: pureCircuits.U65_verifySqrt,
      },
      {
        n: 129n,
        sqrt: pureCircuits.U129_sqrt,
        verify: pureCircuits.U129_verifySqrt,
      },
    ];

    for (const { n, sqrt, verify } of EDGES) {
      const { MAX } = bounds(n);
      const top = isqrt(MAX);

      for (const radicand of [0n, 1n, top * top - 1n, top * top, MAX]) {
        const root = isqrt(radicand);

        it(`should return ${root} for the Uint<${n}> ${radicand} and accept it alone`, () => {
          expect(sqrt(radicand)).toBe(root);
          expect(verify(radicand, root)).toStrictEqual([]);
          expect(() => verify(radicand, root + 1n)).toThrow(
            'UintN: sqrt overestimate',
          );
          if (root > 0n) {
            expect(() => verify(radicand, root - 1n)).toThrow(
              'UintN: sqrt underestimate',
            );
          }
        });
      }
    }
  });
});
