import { beforeAll, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { UintNSimulator } from './simulators/UintNSimulator.js';

let uintNSimulator: UintNSimulator;

/** The mock's wrappers for one instantiation `UintN<n>`. */
type Width = {
  n: bigint;
  modulus: () => Promise<bigint>;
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
    modulus: () => uintNSimulator.MODULUS7(),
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
    modulus: () => uintNSimulator.MODULUS8(),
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
    modulus: () => uintNSimulator.MODULUS64(),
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
    modulus: () => uintNSimulator.MODULUS247(),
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
    modulus: () => uintNSimulator.MODULUS248(),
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
    modulus: () => uintNSimulator.MODULUS0(),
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
    modulus: () => uintNSimulator.MODULUS1(),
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
    modulus: () => uintNSimulator.circuits.pure.U0_MODULUS(),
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
    modulus: () => uintNSimulator.circuits.pure.U1_MODULUS(),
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
    modulus: () => uintNSimulator.circuits.pure.U7_MODULUS(),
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
    modulus: () => uintNSimulator.circuits.pure.U8_MODULUS(),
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
    modulus: () => uintNSimulator.circuits.pure.U64_MODULUS(),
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
    modulus: () => uintNSimulator.circuits.pure.U247_MODULUS(),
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
    modulus: () => uintNSimulator.circuits.pure.U248_MODULUS(),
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

/** The runtime's error for a cast of `value` to a `Uint` that cannot hold it. */
const castFailed = (value: bigint, max: bigint): string =>
  `cast from Field or Uint value to smaller Uint value failed: ${value} is greater than ${max}`;

const UNDERFLOW = 'UintN: subtraction underflow';

describe('UintN', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  describe('MODULUS', () => {
    for (const { n, modulus } of WIDTHS) {
      it(`should return 2^${n} for Uint<${n}>`, async () => {
        expect(await modulus()).toBe(1n << n);
      });
    }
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
    modulus,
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
      it(`should return 2^${n} from MODULUS`, async () => {
        expect(await modulus()).toBe(M);
      });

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
    modulus,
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
      it(`should return 2^${n} from MODULUS`, async () => {
        expect(await modulus()).toBe(M);
      });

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

/** One `UintN<n>.pow<w>(base, e)`, `e` a literal, through its impure and pure wrappers. */
type PowCase = {
  n: bigint;
  e: bigint;
  w: bigint;
  impure: (base: bigint) => Promise<bigint>;
  pure: (base: bigint) => Promise<bigint>;
};

const POW_CASES: PowCase[] = [
  {
    n: 0n,
    e: 3n,
    w: 0n,
    impure: (base) => uintNSimulator.pow0_3_0(base),
    pure: (base) => uintNSimulator.circuits.pure.U0_pow_3_0(base),
  },
  {
    n: 0n,
    e: 0n,
    w: 1n,
    impure: (base) => uintNSimulator.pow0_0_1(base),
    pure: (base) => uintNSimulator.circuits.pure.U0_pow_0_1(base),
  },
  {
    n: 1n,
    e: 254n,
    w: 248n,
    impure: (base) => uintNSimulator.pow1_254_248(base),
    pure: (base) => uintNSimulator.circuits.pure.U1_pow_254_248(base),
  },
  {
    n: 1n,
    e: 255n,
    w: 248n,
    impure: (base) => uintNSimulator.pow1_255_248(base),
    pure: (base) => uintNSimulator.circuits.pure.U1_pow_255_248(base),
  },
  {
    n: 7n,
    e: 36n,
    w: 248n,
    impure: (base) => uintNSimulator.pow7_36_248(base),
    pure: (base) => uintNSimulator.circuits.pure.U7_pow_36_248(base),
  },
  {
    n: 8n,
    e: 0n,
    w: 8n,
    impure: (base) => uintNSimulator.pow8_0_8(base),
    pure: (base) => uintNSimulator.circuits.pure.U8_pow_0_8(base),
  },
  {
    n: 8n,
    e: 1n,
    w: 8n,
    impure: (base) => uintNSimulator.pow8_1_8(base),
    pure: (base) => uintNSimulator.circuits.pure.U8_pow_1_8(base),
  },
  {
    n: 8n,
    e: 2n,
    w: 16n,
    impure: (base) => uintNSimulator.pow8_2_16(base),
    pure: (base) => uintNSimulator.circuits.pure.U8_pow_2_16(base),
  },
  {
    n: 8n,
    e: 2n,
    w: 8n,
    impure: (base) => uintNSimulator.pow8_2_8(base),
    pure: (base) => uintNSimulator.circuits.pure.U8_pow_2_8(base),
  },
  {
    n: 8n,
    e: 31n,
    w: 248n,
    impure: (base) => uintNSimulator.pow8_31_248(base),
    pure: (base) => uintNSimulator.circuits.pure.U8_pow_31_248(base),
  },
  {
    n: 8n,
    e: 32n,
    w: 248n,
    impure: (base) => uintNSimulator.pow8_32_248(base),
    pure: (base) => uintNSimulator.circuits.pure.U8_pow_32_248(base),
  },
  {
    n: 64n,
    e: 2n,
    w: 128n,
    impure: (base) => uintNSimulator.pow64_2_128(base),
    pure: (base) => uintNSimulator.circuits.pure.U64_pow_2_128(base),
  },
  {
    n: 64n,
    e: 3n,
    w: 192n,
    impure: (base) => uintNSimulator.pow64_3_192(base),
    pure: (base) => uintNSimulator.circuits.pure.U64_pow_3_192(base),
  },
  {
    n: 64n,
    e: 3n,
    w: 100n,
    impure: (base) => uintNSimulator.pow64_3_100(base),
    pure: (base) => uintNSimulator.circuits.pure.U64_pow_3_100(base),
  },
  {
    n: 64n,
    e: 4n,
    w: 248n,
    impure: (base) => uintNSimulator.pow64_4_248(base),
    pure: (base) => uintNSimulator.circuits.pure.U64_pow_4_248(base),
  },
  {
    n: 248n,
    e: 1n,
    w: 248n,
    impure: (base) => uintNSimulator.pow248_1_248(base),
    pure: (base) => uintNSimulator.circuits.pure.U248_pow_1_248(base),
  },
];

const POW_GUARD = 'UintN: exponent * N must be at most 254';

/** The cast's error when `base^e` exceeds `Uint<w>`. */
const powOverflow = (power: bigint, w: bigint): string =>
  castFailed(power, (1n << w) - 1n);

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

/** A `Uint<64>` whose 4th power exceeds the field modulus by less than `2^248`. */
const FIELD_WRAPPING_BASE = 15132376222941642752n;

describe('UintN: pow', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  for (const { n, e, w, impure, pure } of POW_CASES) {
    const M = 1n << n;
    const MAX = M - 1n;
    const bases = (
      [
        ['0', 0n],
        ['1', 1n],
        ['2', 2n],
        ['3', 3n],
        [`(2^${n} / 3)`, M / 3n],
        ['(MAX - 1)', MAX - 1n],
        ['MAX', MAX],
      ] as const
    ).filter(
      ([, base], index, all) =>
        base >= 0n &&
        base <= MAX &&
        all.findIndex(([, other]) => other === base) === index,
    );

    for (const [backend, pow] of [
      ['impure', impure],
      ['pure', pure],
    ] as const) {
      describe(`UintN<${n}>.pow<${w}>(base, ${e}), ${backend}`, () => {
        if (n * e > 254n) {
          for (const [name, base] of bases) {
            it(`should reject ${name} on the exponent * N guard`, async () => {
              await expectRejection(pow(base), POW_GUARD);
            });
          }

          if (n === 64n) {
            it('should reject a base whose power wraps the field below 2^248', async () => {
              await expectRejection(pow(FIELD_WRAPPING_BASE), POW_GUARD);
            });
          }
          return;
        }

        for (const [name, base] of bases) {
          const power = base ** e;
          if (power < 1n << w) {
            it(`should return ${name}^${e}`, async () => {
              expect(await pow(base)).toBe(power);
            });
          } else {
            it(`should reject ${name}^${e} as wider than Uint<${w}>`, async () => {
              await expectRejection(pow(base), powOverflow(power, w));
            });
          }
        }

        if (MAX ** e >= 1n << w) {
          const fits = largestFittingBase(n, e, w);

          it(`should return the power of the largest base that fits Uint<${w}>`, async () => {
            expect(await pow(fits)).toBe(fits ** e);
          });

          it(`should reject the power of the next base as wider than Uint<${w}>`, async () => {
            await expectRejection(
              pow(fits + 1n),
              powOverflow((fits + 1n) ** e, w),
            );
          });
        }

        it(`should reject 2^${n} as the base`, async () => {
          await expectRejection(pow(M), outOfRange(M));
        });
      });
    }
  }
});

/** The circuits that take the exponent at run time. */
type RunTimePow = {
  backend: string;
  pow8To248: (base: bigint, exponent: bigint) => Promise<bigint>;
  pow64To128: (base: bigint, exponent: bigint) => Promise<bigint>;
};

const RUN_TIME_POWS: RunTimePow[] = [
  {
    backend: 'impure',
    pow8To248: (base, exponent) => uintNSimulator.pow8To248(base, exponent),
    pow64To128: (base, exponent) => uintNSimulator.pow64To128(base, exponent),
  },
  {
    backend: 'pure',
    pow8To248: (base, exponent) =>
      uintNSimulator.circuits.pure.U8_powTo248(base, exponent),
    pow64To128: (base, exponent) =>
      uintNSimulator.circuits.pure.U64_powTo128(base, exponent),
  },
];

describe('UintN: pow, exponent at run time', () => {
  beforeAll(async () => {
    uintNSimulator = await UintNSimulator.create();
  });

  for (const { backend, pow8To248, pow64To128 } of RUN_TIME_POWS) {
    describe(`UintN<8>.pow<248>, ${backend}`, () => {
      for (const exponent of [0n, 1n, 2n, 17n, 31n]) {
        for (const base of [0n, 1n, 2n, 255n]) {
          it(`should return ${base}^${exponent}`, async () => {
            expect(await pow8To248(base, exponent)).toBe(base ** exponent);
          });
        }
      }

      // The guard reads the exponent alone, so it also rejects 0 and 1.
      for (const exponent of [32n, 255n]) {
        for (const base of [0n, 1n, 255n]) {
          it(`should reject ${base}^${exponent} on the exponent * N guard`, async () => {
            await expectRejection(pow8To248(base, exponent), POW_GUARD);
          });
        }
      }

      it('should reject 256 as the exponent', async () => {
        await expectRejection(pow8To248(2n, 256n), outOfRange(256n));
      });
    });

    describe(`UintN<64>.pow<128>, ${backend}`, () => {
      const MAX = (1n << 64n) - 1n;

      for (const [base, exponent] of [
        [MAX, 0n],
        [MAX, 1n],
        [MAX, 2n],
        [largestFittingBase(64n, 3n, 128n), 3n],
      ] as const) {
        it(`should return ${base}^${exponent}`, async () => {
          expect(await pow64To128(base, exponent)).toBe(base ** exponent);
        });
      }

      it('should reject a cube wider than Uint<128>', async () => {
        const base = largestFittingBase(64n, 3n, 128n) + 1n;

        await expectRejection(
          pow64To128(base, 3n),
          powOverflow(base ** 3n, 128n),
        );
      });

      it('should reject a 4th power on the exponent * N guard', async () => {
        await expectRejection(pow64To128(2n, 4n), POW_GUARD);
        await expectRejection(pow64To128(FIELD_WRAPPING_BASE, 4n), POW_GUARD);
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
      expect(await pure.U0_mul_0(0n, 0n)).toBe(0n);
      expect(await pure.U0_mul_8(0n, 0n)).toBe(0n);
      expect(await pure.U0_tryMul_0(0n, 0n)).toStrictEqual({
        is_some: true,
        value: 0n,
      });
      expect(await pure.U0_tryMul_8(0n, 0n)).toStrictEqual({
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
      expect(await pure.U0_sqrt_0(0n)).toBe(0n);
      expect(await pure.U0_verifySqrt_0(0n, 0n)).toStrictEqual([]);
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

  describe('a root size below N / 2', () => {
    const TOO_NARROW = 'UintN: R must be at least N / 2';

    for (const radicand of [0n, 1n, 49n, 255n]) {
      it(`should fail from UintN<8>.sqrt<3> and verifySqrt<3> on ${radicand}`, async () => {
        await expectRejection(pure.U8_sqrt_3(radicand), TOO_NARROW);
        await expectRejection(pure.U8_verifySqrt_3(radicand, 0n), TOO_NARROW);
      });
    }
  });
});
