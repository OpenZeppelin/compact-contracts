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
  FIELD_MODULUS,
  fromUint256,
  isqrt,
  toBytes32BE,
  toBytes32LE,
  toUint256,
} from '#test-utils/fixtures/math.js';
import {
  type Uint256,
  Uint256Simulator,
} from './simulators/Uint256Simulator.js';

const M128 = 1n << 128n;
const MAX128 = M128 - 1n;
const M256 = 1n << 256n;
const MAX256 = M256 - 1n;
const M64 = 1n << 64n;

const ARTIFACT = 'math/test/mocks/MockUint256';

/**
 * The bindings' type error for a limb of `2^128`, one past `Uint<128>`. It names
 * the struct as `UintN` declares it.
 */
const LIMB_OUT_OF_RANGE = 'expected value of type struct WideUint';

/**
 * The message a wrong product of `a` and `b` fails with. The module splits
 * the product into the factor that fits a limb times the other factor's
 * limbs and checks the cross term `limb * value.high` itself: a cross term
 * above a limb, or a claimed high limb below it, fails here. The rest is the
 * full product of two limbs, checked in `UintN`.
 */
const invalidProduct = (a: bigint, b: bigint, claim: bigint): string => {
  const [limb, value] = a < M128 ? [a, b] : [b, a];
  const cross = limb * (value >> 128n);
  return cross >= M128 || claim >> 128n < cross
    ? 'Uint256: invalid product'
    : 'UintN: invalid product';
};

let uint256: Uint256Simulator;

/** Values that cross the limb boundary and the top of the range, ascending. */
const VALUES: readonly bigint[] = [
  0n,
  1n,
  MAX128 - 1n,
  MAX128,
  M128,
  M128 + 1n,
  1n << 200n,
  1n << 255n,
  MAX256 - 1n,
  MAX256,
];

/** `[a, b]` with `a + b` below `2^256`. */
const SUMS: readonly (readonly [bigint, bigint])[] = [
  [0n, 0n],
  [0n, MAX256],
  [MAX256, 0n],
  [1n, MAX128],
  [MAX128, 1n],
  [MAX128, MAX128],
  [M128, M128],
  [MAX128, M128 + 1n],
  [1n << 255n, (1n << 255n) - 1n],
  [MAX256 - 1n, 1n],
  [MAX256 - MAX128, MAX128],
];

/** `[a, b]` with `a + b` at or above `2^256`. */
const OVERFLOWING_SUMS: readonly (readonly [bigint, bigint])[] = [
  [MAX256, 1n],
  [1n, MAX256],
  [1n << 255n, 1n << 255n],
  [MAX256, MAX256],
  [MAX256 - MAX128, M128],
];

/** `[a, b]` with `a >= b`. */
const DIFFERENCES: readonly (readonly [bigint, bigint])[] = [
  [0n, 0n],
  [MAX256, 0n],
  [MAX256, MAX256],
  [M128, 1n],
  [M128, MAX128],
  [M128 + 1n, M128],
  [1n << 255n, (1n << 255n) - 1n],
  [MAX256, MAX128],
  [MAX256, M128],
];

/** `[a, b]` with `a < b`. */
const UNDERFLOWING_DIFFERENCES: readonly (readonly [bigint, bigint])[] = [
  [0n, 1n],
  [MAX128, M128],
  [M128, M128 + 1n],
  [(1n << 255n) - 1n, 1n << 255n],
  [MAX256 - 1n, MAX256],
];

/** `[a, b]` with `a * b` below `2^256`, one factor fitting a limb. */
const PRODUCTS: readonly (readonly [bigint, bigint])[] = [
  [0n, 0n],
  [0n, MAX256],
  [MAX256, 0n],
  [1n, MAX256],
  [MAX256, 1n],
  [3n, 1n << 200n],
  [1n << 200n, 3n],
  [MAX128, M128],
  [M128, MAX128],
  [M64, 1n << 191n],
  [M64 - 1n, MAX256 / (M64 - 1n)],
  [MAX128, M128 + 1n],
  [M64, (1n << 192n) - 1n],
];

/** `[a, b]` with `a * b` at or above `2^256`. */
const OVERFLOWING_PRODUCTS: readonly (readonly [bigint, bigint])[] = [
  [M128, M128],
  [M128 + 1n, M128 + 1n],
  [MAX256, MAX256],
  [2n, 1n << 255n],
  [1n << 255n, 2n],
  [M64, 1n << 192n],
  [MAX256 / MAX128 + 1n, MAX128],
];

/**
 * `[label, x, y]` with a cross term `x * y.high` at or above `2^192`, which
 * fails with the module's message and never in a cast. One factor is
 * `2^64 + 1`, the smallest that reaches `2^192` against a full limb.
 */
const WIDE_CROSS_TERMS: readonly (readonly [string, bigint, bigint])[] = [
  ['a narrow factor of 2^64 + 1', M64 + 1n, MAX128 << 128n],
  ['a high limb of 2^64 + 1', MAX128, (M64 + 1n) << 128n],
];

/** The smallest limb whose square exceeds the field modulus. */
const WRAPPING_FACTOR = isqrt(FIELD_MODULUS) + 1n;

/** `WRAPPING_FACTOR^2` reduced in `Field`, which fits a limb. */
const WRAPPED_CROSS_TERM = WRAPPING_FACTOR * WRAPPING_FACTOR - FIELD_MODULUS;

/** The smallest limb whose product with a full limb exceeds the modulus. */
const LEAST_WRAPPING_FACTOR = FIELD_MODULUS / MAX128 + 1n;

/** `LEAST_WRAPPING_FACTOR * (2^128 - 1)` reduced in `Field`. */
const LEAST_WRAPPED_CROSS_TERM = LEAST_WRAPPING_FACTOR * MAX128 - FIELD_MODULUS;

/** A product whose cross term `x * y.high` wraps the field. */
type WrappingCrossTerm = {
  label: string;
  x: bigint;
  y: bigint;
  claim: bigint;
  remainder: bigint;
};

/**
 * `x * y` is at or above `2^256`, and `claim` is the product a cross term
 * reduced in `Field` yields. `remainder` is added to `claim` as a dividend.
 */
const WRAPPING_CROSS_TERMS: readonly WrappingCrossTerm[] = [
  {
    label: 'a zero low limb',
    x: WRAPPING_FACTOR,
    y: WRAPPING_FACTOR << 128n,
    claim: WRAPPED_CROSS_TERM << 128n,
    remainder: 0n,
  },
  {
    label: 'a non-zero low limb',
    x: WRAPPING_FACTOR,
    y: (WRAPPING_FACTOR << 128n) + 5n,
    claim: (WRAPPED_CROSS_TERM << 128n) + 5n * WRAPPING_FACTOR,
    remainder: 3n,
  },
  {
    label: 'the smallest wrapping narrow factor',
    x: LEAST_WRAPPING_FACTOR,
    y: MAX128 << 128n,
    claim: LEAST_WRAPPED_CROSS_TERM << 128n,
    remainder: 0n,
  },
  {
    label: 'the smallest wrapping high limb',
    x: MAX128,
    y: LEAST_WRAPPING_FACTOR << 128n,
    claim: LEAST_WRAPPED_CROSS_TERM << 128n,
    remainder: 0n,
  },
];

/**
 * Asserts that `claim` satisfies every `Field` equation for `x * y`, so only
 * the `2^64` bound on the cross term's factors rejects it.
 */
const expectWrappingCrossTerm = ({ x, y, claim }: WrappingCrossTerm): void => {
  const yHigh = y >> 128n;
  const wrapped = (x * yHigh) % FIELD_MODULUS;

  expect(x >= M64 && x < M128).toBe(true);
  expect(yHigh >= M64).toBe(true);
  expect(x * y >= M256).toBe(true);
  expect(wrapped < M128).toBe(true);
  expect(claim).toBe(x * (y % M128) + (wrapped << 128n));
  expect(claim < M256).toBe(true);
};

/** `[a, b]`, dividend and divisor. */
const DIVISIONS: readonly (readonly [bigint, bigint])[] = [
  [0n, 1n],
  [7n, 3n],
  [3n, 7n],
  [0n, MAX256],
  [MAX256, 1n],
  [MAX256, 2n],
  [MAX256, 3n],
  [MAX256, MAX128],
  [MAX256, M128],
  [MAX256, M128 + 1n],
  [MAX256, 1n << 255n],
  [MAX256, MAX256],
  [MAX256 - 1n, MAX256],
  [1n << 255n, 1n << 255n],
  [1n << 255n, 1n << 127n],
  [(1n << 200n) + 12345n, (1n << 130n) + 7n],
];

/** Radicands, with the root and the square derived. */
const RADICANDS: readonly bigint[] = [
  0n,
  1n,
  2n,
  3n,
  4n,
  15n,
  16n,
  MAX128,
  M128,
  (MAX128 - 1n) * (MAX128 - 1n),
  MAX128 * MAX128 - 1n,
  MAX128 * MAX128,
  MAX128 * MAX128 + 1n,
  MAX256,
];

/** Roots whose halves are empty, full or one bit apart. */
const ROOTS: readonly bigint[] = [
  M64 - 1n,
  M64,
  M64 + 1n,
  1n << 127n,
  (1n << 127n) + M64 - 1n,
  MAX128 - M64,
  MAX128 - M64 + 1n,
];

/** Field elements that cross the limb boundary and the top of the field. */
const FIELD_VALUES: readonly bigint[] = [
  0n,
  1n,
  MAX128,
  M128,
  M128 + 1n,
  1n << 248n,
  (1n << 248n) + 1n,
  FIELD_MODULUS - 1n,
];

/** Values at or above the field modulus. */
const ABOVE_FIELD: readonly bigint[] = [
  FIELD_MODULUS,
  FIELD_MODULUS + 1n,
  1n << 255n,
  MAX256,
];

/** Values whose byte encodings exercise every limb and the top byte. */
const BYTE_VALUES: readonly bigint[] = [
  0n,
  1n,
  255n,
  256n,
  MAX128,
  M128,
  M128 + 1n,
  (1n << 248n) - 1n,
  1n << 248n,
  FIELD_MODULUS - 1n,
  FIELD_MODULUS,
  FIELD_MODULUS + 1n,
  (255n << 248n) - 1n,
  255n << 248n,
  MAX256 - 1n,
  MAX256,
];

/** `0x01, 0x02, ..., 0x20`: index 0 holds `0x01`. */
const PINNED_BYTES = Uint8Array.from({ length: 32 }, (_, i) => i + 1);

/** `PINNED_BYTES` with bytes `from` to `from + 15` set to `0xff`. */
const pinnedWithHalfMax = (from: number): Uint8Array =>
  PINNED_BYTES.slice().fill(0xff, from, from + 16);

/** One byte order: its three circuits, its encoder and its pinned vector. */
type ByteOrder = {
  name: 'Le' | 'Be';
  encode: (n: bigint) => Uint8Array;
  otherEncode: (n: bigint) => Uint8Array;
  toBytes: (value: Uint256) => Promise<Uint8Array>;
  verify: (x: Uint256, bytes: Uint8Array) => Promise<[]>;
  fromBytes: (bytes: Uint8Array) => Promise<Uint256>;
  /** The limbs of `PINNED_BYTES`. */
  pinned: Uint256;
  /** The byte index of `256^power`. */
  indexOf: (power: number) => number;
};

const BYTE_ORDERS: readonly ByteOrder[] = [
  {
    name: 'Le',
    encode: toBytes32LE,
    otherEncode: toBytes32BE,
    toBytes: (value) => uint256.toLeBytes32(value),
    verify: (x, bytes) => uint256.verifyLeBytes32(x, bytes),
    fromBytes: (bytes) => uint256.fromLeBytes32(bytes),
    pinned: {
      low: 0x100f0e0d0c0b0a090807060504030201n,
      high: 0x201f1e1d1c1b1a191817161514131211n,
    },
    indexOf: (power) => power,
  },
  {
    name: 'Be',
    encode: toBytes32BE,
    otherEncode: toBytes32LE,
    toBytes: (value) => uint256.toBeBytes32(value),
    verify: (x, bytes) =>
      uint256.verifyBeBytes32(
        x,
        Array.from(bytes, (byte) => BigInt(byte)),
      ),
    fromBytes: (bytes) => uint256.fromBeBytes32(bytes),
    pinned: {
      low: 0x1112131415161718191a1b1c1d1e1f20n,
      high: 0x0102030405060708090a0b0c0d0e0f10n,
    },
    indexOf: (power) => 31 - power,
  },
];

const INVALID_BYTES = 'Uint256: invalid bytes';

/** `0` to `31`. */
const POWERS = Array.from({ length: 32 }, (_, i) => i);

/** The bindings' type error for `value` with a limb of `2^128`. */
const outOfRange = ({ low, high }: { low: bigint; high: bigint }): string =>
  `expected value of type struct WideUint<low: Uint<0..${M128}>, high: Uint<0..${M128}>> but received { low: ${low}n, high: ${high}n }`;

beforeAll(async () => {
  uint256 = await Uint256Simulator.create();
});

describe('Uint256', () => {
  describe('MAX', () => {
    it('should return 2^256 - 1, which no sum can pass', async () => {
      expect(await uint256.maxValue()).toStrictEqual(toUint256(MAX256));
      await expectRejection(
        uint256.add(await uint256.maxValue(), toUint256(1n)),
        'Uint256: addition overflow',
      );
    });
  });

  describe('into on a Uint<128>', () => {
    for (const x of [0n, 1n, MAX128]) {
      it(`should lift ${x}`, async () => {
        expect(await uint256.intoFromUint128(x)).toStrictEqual({
          low: x,
          high: 0n,
        });
      });
    }

    it('should reject 2^128', async () => {
      await expectRejection(
        uint256.intoFromUint128(M128),
        `expected value of type Uint<0..${M128}> but received ${M128}n`,
      );
    });
  });

  describe('comparisons', () => {
    for (const a of VALUES) {
      for (const b of VALUES) {
        it(`should compare ${a} with ${b}`, async () => {
          expect(await uint256.lt(toUint256(a), toUint256(b))).toBe(a < b);
          expect(await uint256.lte(toUint256(a), toUint256(b))).toBe(a <= b);
          expect(await uint256.gt(toUint256(a), toUint256(b))).toBe(a > b);
          expect(await uint256.gte(toUint256(a), toUint256(b))).toBe(a >= b);
          const [smaller, larger] = a < b ? [a, b] : [b, a];
          expect(await uint256.min(toUint256(a), toUint256(b))).toStrictEqual(
            toUint256(smaller),
          );
          expect(await uint256.max(toUint256(a), toUint256(b))).toStrictEqual(
            toUint256(larger),
          );
        });
      }
    }

    it('should reject a limb of 2^128', async () => {
      const error = await expectRejection(
        uint256.lt({ low: M128, high: 0n }, toUint256(0n)),
        LIMB_OUT_OF_RANGE,
      );
      expect(rejectionIncludes(error, `${M128}n`)).toBe(true);
    });
  });

  describe('add', () => {
    for (const [a, b] of SUMS) {
      it(`should return ${a + b} for ${a} + ${b}`, async () => {
        expect(await uint256.add(toUint256(a), toUint256(b))).toStrictEqual(
          toUint256(a + b),
        );
      });
    }

    for (const [a, b] of OVERFLOWING_SUMS) {
      it(`should fail on ${a} + ${b}`, async () => {
        await expectRejection(
          uint256.add(toUint256(a), toUint256(b)),
          'Uint256: addition overflow',
        );
      });
    }
  });

  describe('sub', () => {
    for (const [a, b] of DIFFERENCES) {
      it(`should return ${a - b} for ${a} - ${b}`, async () => {
        expect(await uint256.sub(toUint256(a), toUint256(b))).toStrictEqual(
          toUint256(a - b),
        );
      });
    }

    for (const [a, b] of UNDERFLOWING_DIFFERENCES) {
      it(`should fail on ${a} - ${b}`, async () => {
        await expectRejection(
          uint256.sub(toUint256(a), toUint256(b)),
          'Uint256: subtraction underflow',
        );
      });
    }
  });

  describe('mul', () => {
    for (const [a, b] of PRODUCTS) {
      it(`should return ${a * b} for ${a} * ${b}`, async () => {
        expect(await uint256.mul(toUint256(a), toUint256(b))).toStrictEqual(
          toUint256(a * b),
        );
      });
    }

    for (const [a, b] of OVERFLOWING_PRODUCTS) {
      it(`should fail on ${a} * ${b}`, async () => {
        await expectRejection(
          uint256.mul(toUint256(a), toUint256(b)),
          'Uint256: multiplication overflow',
        );
      });
    }

    for (const [label, x, y] of WIDE_CROSS_TERMS) {
      for (const [order, a, b] of [
        ['narrow factor first', x, y],
        ['wide factor first', y, x],
      ] as const) {
        it(`should fail on a cross term at or above 2^192, with ${label}, ${order}`, async () => {
          expect(x * (y >> 128n) >= 1n << 192n).toBe(true);

          await expectRejection(
            uint256.mul(toUint256(a), toUint256(b)),
            'Uint256: multiplication overflow',
          );
        });
      }
    }

    for (const wrapping of WRAPPING_CROSS_TERMS) {
      const { label, x, y } = wrapping;

      for (const [order, a, b] of [
        ['narrow factor first', x, y],
        ['wide factor first', y, x],
      ] as const) {
        it(`should fail on a cross term that wraps the field, with ${label}, ${order}`, async () => {
          expectWrappingCrossTerm(wrapping);

          await expectRejection(
            uint256.mul(toUint256(a), toUint256(b)),
            'Uint256: multiplication overflow',
          );
        });
      }
    }
  });

  describe('verifyMul', () => {
    for (const [a, b] of PRODUCTS) {
      it(`should accept ${a * b} for ${a} * ${b}`, async () => {
        expect(
          await uint256.verifyMul(toUint256(a), toUint256(b), toUint256(a * b)),
        ).toStrictEqual([]);
      });
    }

    it('should fail in the module whose check the lie reaches', async () => {
      // A high limb below the cross term fails here; a wrong full product
      // of the limbs fails in UintN.
      await expectRejection(
        uint256.verifyMul(toUint256(3n), toUint256(1n << 200n), toUint256(0n)),
        'Uint256: invalid product',
      );
      await expectRejection(
        uint256.verifyMul(
          toUint256(3n),
          toUint256(1n << 200n),
          toUint256((3n << 200n) + 1n),
        ),
        'UintN: invalid product',
      );
    });

    for (const [a, b] of PRODUCTS) {
      const product = a * b;
      const lies = [
        product + FIELD_MODULUS,
        product - FIELD_MODULUS,
        product + 1n,
        product - 1n,
        product + M128,
      ].filter((w) => w >= 0n && w <= MAX256 && w !== product);

      for (const lie of lies) {
        it(`should reject ${lie} for ${a} * ${b}`, async () => {
          await expectRejection(
            uint256.verifyMul(toUint256(a), toUint256(b), toUint256(lie)),
            invalidProduct(a, b, lie),
          );
        });
      }
    }

    for (const [a, b] of OVERFLOWING_PRODUCTS) {
      it(`should reject the reduced product of ${a} * ${b}`, async () => {
        await expectRejection(
          uint256.verifyMul(
            toUint256(a),
            toUint256(b),
            toUint256((a * b) % M256),
          ),
          'Uint256: invalid product',
        );
      });
    }

    for (const [label, x, y] of WIDE_CROSS_TERMS) {
      for (const [order, a, b] of [
        ['narrow factor first', x, y],
        ['wide factor first', y, x],
      ] as const) {
        it(`should reject the reduced product of a cross term at or above 2^192, with ${label}, ${order}`, async () => {
          expect(x * (y >> 128n) >= 1n << 192n).toBe(true);

          await expectRejection(
            uint256.verifyMul(
              toUint256(a),
              toUint256(b),
              toUint256((a * b) % M256),
            ),
            'Uint256: invalid product',
          );
        });
      }
    }

    for (const wrapping of WRAPPING_CROSS_TERMS) {
      const { label, x, y, claim } = wrapping;

      for (const [order, a, b] of [
        ['narrow factor first', x, y],
        ['wide factor first', y, x],
      ] as const) {
        it(`should reject the product of a cross term that wraps the field, with ${label}, ${order}`, async () => {
          expectWrappingCrossTerm(wrapping);

          await expectRejection(
            uint256.verifyMul(toUint256(a), toUint256(b), toUint256(claim)),
            'Uint256: invalid product',
          );
        });
      }
    }
  });

  describe('verifyDivRem', () => {
    for (const [a, b] of DIVISIONS) {
      it(`should accept ${a / b} remainder ${a % b} for ${a} / ${b}`, async () => {
        expect(
          await uint256.verifyDivRem(toUint256(a), toUint256(b), {
            quotient: toUint256(a / b),
            remainder: toUint256(a % b),
          }),
        ).toStrictEqual([]);
      });
    }

    for (const [a, b] of DIVISIONS) {
      const quotient = a / b;
      const remainder = a % b;

      it(`should reject a remainder of ${b} for ${a} / ${b}`, async () => {
        await expectRejection(
          uint256.verifyDivRem(toUint256(a), toUint256(b), {
            quotient: toUint256(quotient),
            remainder: toUint256(b),
          }),
          'Uint256: invalid remainder',
        );
      });

      if (remainder + 1n < b) {
        it(`should reject ${quotient} remainder ${remainder + 1n} for ${a} / ${b}`, async () => {
          await expectRejection(
            uint256.verifyDivRem(toUint256(a), toUint256(b), {
              quotient: toUint256(quotient),
              remainder: toUint256(remainder + 1n),
            }),
            remainder + 1n > a
              ? 'Uint256: invalid remainder'
              : invalidProduct(quotient, b, a - remainder - 1n),
          );
        });
      }

      if (quotient > 0n) {
        it(`should reject ${quotient - 1n} remainder ${remainder} for ${a} / ${b}`, async () => {
          await expectRejection(
            uint256.verifyDivRem(toUint256(a), toUint256(b), {
              quotient: toUint256(quotient - 1n),
              remainder: toUint256(remainder),
            }),
            invalidProduct(quotient - 1n, b, a - remainder),
          );
        });
      }

      if (quotient < MAX256) {
        it(`should reject ${quotient + 1n} remainder ${remainder} for ${a} / ${b}`, async () => {
          await expectRejection(
            uint256.verifyDivRem(toUint256(a), toUint256(b), {
              quotient: toUint256(quotient + 1n),
              remainder: toUint256(remainder),
            }),
            quotient + 1n >= M128 && b >= M128
              ? 'Uint256: invalid quotient'
              : invalidProduct(quotient + 1n, b, a - remainder),
          );
        });
      }
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(
        uint256.verifyDivRem(toUint256(7n), toUint256(0n), {
          quotient: toUint256(0n),
          remainder: toUint256(0n),
        }),
        'Uint256: division by zero',
      );
    });

    for (const [label, x, y] of WIDE_CROSS_TERMS) {
      for (const [order, divisor, quotient] of [
        ['narrow divisor', x, y],
        ['narrow quotient', y, x],
      ] as const) {
        it(`should reject the quotient of a cross term at or above 2^192, with ${label}, ${order}`, async () => {
          expect(x * (y >> 128n) >= 1n << 192n).toBe(true);

          await expectRejection(
            uint256.verifyDivRem(
              toUint256((x * y) % M256),
              toUint256(divisor),
              {
                quotient: toUint256(quotient),
                remainder: toUint256(0n),
              },
            ),
            'Uint256: invalid product',
          );
        });
      }
    }

    for (const wrapping of WRAPPING_CROSS_TERMS) {
      const { label, x, y, claim, remainder } = wrapping;

      for (const [order, divisor, quotient] of [
        ['narrow divisor', x, y],
        ['narrow quotient', y, x],
      ] as const) {
        it(`should reject the quotient of a cross term that wraps the field, with ${label}, ${order}`, async () => {
          expectWrappingCrossTerm(wrapping);
          expect(remainder < divisor).toBe(true);
          expect(claim + remainder < M256).toBe(true);

          await expectRejection(
            uint256.verifyDivRem(
              toUint256(claim + remainder),
              toUint256(divisor),
              {
                quotient: toUint256(quotient),
                remainder: toUint256(remainder),
              },
            ),
            'Uint256: invalid product',
          );
        });
      }
    }

    it('should reject a wide quotient with a wide divisor', async () => {
      await expectRejection(
        uint256.verifyDivRem(toUint256(MAX256), toUint256(M128), {
          quotient: toUint256(M128),
          remainder: toUint256(0n),
        }),
        'Uint256: invalid quotient',
      );
    });
  });

  describe('sqrt', () => {
    const radicands = [
      ...RADICANDS,
      ...ROOTS.flatMap((root) => [
        root * root - 1n,
        root * root,
        root * root + 1n,
      ]),
    ];

    for (const n of radicands) {
      it(`should return ${isqrt(n)} for ${n}`, async () => {
        expect(await uint256.sqrt(toUint256(n))).toBe(isqrt(n));
      });
    }

    it('should reject a limb of 2^128', async () => {
      for (const value of [
        { low: M128, high: 0n },
        { low: 0n, high: M128 },
      ]) {
        await expectRejection(uint256.sqrt(value), outOfRange(value));
      }
    });
  });

  describe('verifySqrt', () => {
    for (const n of RADICANDS) {
      const root = isqrt(n);

      it(`should accept ${root} for ${n}`, async () => {
        expect(
          await uint256.verifySqrt(toUint256(n), root, toUint256(root * root)),
        ).toStrictEqual([]);
      });

      if (root < MAX128) {
        it(`should reject ${root + 1n} as the root of ${n}`, async () => {
          await expectRejection(
            uint256.verifySqrt(
              toUint256(n),
              root + 1n,
              toUint256((root + 1n) * (root + 1n)),
            ),
            'Uint256: sqrt overestimate',
          );
        });
      }

      if (root > 0n) {
        it(`should reject ${root - 1n} as the root of ${n}`, async () => {
          await expectRejection(
            uint256.verifySqrt(
              toUint256(n),
              root - 1n,
              toUint256((root - 1n) * (root - 1n)),
            ),
            'Uint256: sqrt underestimate',
          );
        });
      }

      // The square is the full product of two limbs, checked in UintN.
      it(`should reject a wrong square for ${n}`, async () => {
        await expectRejection(
          uint256.verifySqrt(
            toUint256(n),
            root,
            toUint256((root * root + 1n) % M256),
          ),
          'UintN: invalid product',
        );
      });
    }

    it('should reject a root paired with the square of another root', async () => {
      await expectRejection(
        uint256.verifySqrt(toUint256(16n), 4n, toUint256(9n)),
        'UintN: invalid product',
      );
    });

    it('should reject 2^128 as the root', async () => {
      await expectRejection(
        uint256.verifySqrt(toUint256(MAX256), M128, toUint256(0n)),
        `expected value of type Uint<0..${M128}> but received ${M128}n`,
      );
    });
  });

  describe('toField', () => {
    for (const f of FIELD_VALUES) {
      it(`should return ${f}`, async () => {
        expect(await uint256.toField(toUint256(f))).toBe(f);
      });
    }

    for (const x of ABOVE_FIELD) {
      it(`should fail on ${x}`, async () => {
        await expectRejection(
          uint256.toField(toUint256(x)),
          'Uint256: value exceeds field modulus',
        );
      });
    }
  });

  describe('into on a Field', () => {
    for (const f of FIELD_VALUES) {
      it(`should split ${f}`, async () => {
        expect(await uint256.intoFromField(f)).toStrictEqual(toUint256(f));
      });
    }

    it('should reject the modulus as a Field argument', async () => {
      await expectRejection(
        uint256.intoFromField(FIELD_MODULUS),
        'expected value of type Field',
      );
    });
  });

  describe('verifyFromField', () => {
    for (const f of FIELD_VALUES) {
      it(`should accept the limbs of ${f}`, async () => {
        expect(await uint256.verifyFromField(f, toUint256(f))).toStrictEqual(
          [],
        );
      });

      // The limbs of `f + p` satisfy the Field equation and fit a Uint256.
      it(`should reject the limbs of ${f} + p`, async () => {
        await expectRejection(
          uint256.verifyFromField(f, toUint256(f + FIELD_MODULUS)),
          'Uint256: field limbs exceed modulus',
        );
      });

      if (f + 1n < FIELD_MODULUS) {
        it(`should reject the limbs of ${f} + 1 for ${f}`, async () => {
          await expectRejection(
            uint256.verifyFromField(f, toUint256(f + 1n)),
            'Uint256: invalid field limbs',
          );
        });
      }
    }

    it('should reject swapped limbs', async () => {
      // 2^192 + 1 has the limbs { low: 1, high: 2^64 }.
      await expectRejection(
        uint256.verifyFromField((1n << 192n) + 1n, {
          low: 1n << 64n,
          high: 1n,
        }),
        'Uint256: invalid field limbs',
      );
    });
  });

  for (const order of BYTE_ORDERS) {
    const { name, encode, otherEncode, toBytes, verify, fromBytes } = order;
    const { pinned, indexOf } = order;
    // The first byte of each limb's half.
    const lowHalf = Math.min(indexOf(0), indexOf(15));
    const highHalf = Math.min(indexOf(16), indexOf(31));

    describe(`to${name}Bytes32`, () => {
      it('should encode the pinned limbs as 0x01 to 0x20', async () => {
        expect(await toBytes(pinned)).toStrictEqual(PINNED_BYTES);
      });

      it('should write each byte at its place value alone', async () => {
        for (const power of POWERS) {
          const expected = new Uint8Array(32);
          expected[indexOf(power)] = 0xab;

          expect(
            await toBytes(toUint256(0xabn * 256n ** BigInt(power))),
          ).toStrictEqual(expected);
        }
      });

      it('should change only the bytes of the limb that changes', async () => {
        expect(await toBytes({ ...pinned, low: MAX128 })).toStrictEqual(
          pinnedWithHalfMax(lowHalf),
        );
        expect(await toBytes({ ...pinned, high: MAX128 })).toStrictEqual(
          pinnedWithHalfMax(highHalf),
        );
      });

      for (const n of BYTE_VALUES) {
        it(`should encode ${n}`, async () => {
          expect(await toBytes(toUint256(n))).toStrictEqual(encode(n));
        });
      }

      it('should reject a limb of 2^128', async () => {
        for (const value of [
          { low: M128, high: 0n },
          { low: 0n, high: M128 },
        ]) {
          await expectRejection(toBytes(value), outOfRange(value));
        }
      });
    });

    describe(`from${name}Bytes32`, () => {
      it('should decode 0x01 to 0x20 as the pinned limbs', async () => {
        expect(await fromBytes(PINNED_BYTES)).toStrictEqual(pinned);
      });

      it('should read each byte at its place value', async () => {
        for (const power of POWERS) {
          const bytes = new Uint8Array(32);
          bytes[indexOf(power)] = 0xab;

          expect(await fromBytes(bytes)).toStrictEqual(
            toUint256(0xabn * 256n ** BigInt(power)),
          );
        }
      });

      it('should change only the limb whose bytes change', async () => {
        expect(await fromBytes(pinnedWithHalfMax(lowHalf))).toStrictEqual({
          ...pinned,
          low: MAX128,
        });
        expect(await fromBytes(pinnedWithHalfMax(highHalf))).toStrictEqual({
          ...pinned,
          high: MAX128,
        });
      });

      for (const n of BYTE_VALUES) {
        it(`should decode the encoding of ${n}`, async () => {
          expect(await fromBytes(encode(n))).toStrictEqual(toUint256(n));
        });
      }

      for (const length of [31, 33]) {
        it(`should reject ${length} bytes`, async () => {
          await expectRejection(
            fromBytes(new Uint8Array(length)),
            'expected value of type Bytes<32> but received',
          );
        });
      }
    });

    describe(`verify${name}Bytes32`, () => {
      for (const n of BYTE_VALUES) {
        it(`should accept the encoding of ${n}`, async () => {
          expect(await verify(toUint256(n), encode(n))).toStrictEqual([]);
        });

        // `n + p` and `n - p` equal `n` in Field.
        const lies = [
          ['n + 1', n + 1n],
          ['n - 1', n - 1n],
          ['n + p', n + FIELD_MODULUS],
          ['n - p', n - FIELD_MODULUS],
        ] as const;
        for (const [label, lie] of lies) {
          if (lie >= 0n && lie <= MAX256) {
            it(`should reject the encoding of ${label} for n = ${n}`, async () => {
              await expectRejection(
                verify(toUint256(n), encode(lie)),
                INVALID_BYTES,
              );
            });
          }
        }
      }

      for (const index of POWERS) {
        it(`should reject byte ${index} off by one`, async () => {
          for (const change of [1, -1]) {
            const bytes = PINNED_BYTES.slice();
            bytes[index] += change;

            await expectRejection(verify(pinned, bytes), INVALID_BYTES);
          }
        });
      }

      it('should reject the encoding in the other byte order', async () => {
        const n = fromUint256(pinned);

        await expectRejection(verify(pinned, otherEncode(n)), INVALID_BYTES);
      });

      it('should reject the halves swapped', async () => {
        const swapped = encode((5n << 128n) + 3n);

        await expectRejection(
          verify({ low: 5n, high: 3n }, swapped),
          INVALID_BYTES,
        );
      });

      it('should reject a limb of 2^128', async () => {
        const value = { low: M128, high: 0n };

        await expectRejection(verify(value, encode(0n)), outOfRange(value));
      });
    });
  }

  describe('verifyBeBytes32 on a list that is not 32 bytes', () => {
    const zeros = (length: number): bigint[] =>
      Array.from({ length }, () => 0n);

    for (const length of [31, 33]) {
      it(`should reject ${length} bytes`, async () => {
        await expectRejection(
          uint256.verifyBeBytes32(toUint256(0n), zeros(length)),
          'expected value of type Vector<32, Uint<0..256>> but received',
        );
      });
    }

    // 256 at the last place spells the same number as 1 one place up.
    it('should reject 256 as a byte', async () => {
      await expectRejection(
        uint256.verifyBeBytes32(toUint256(256n), [...zeros(31), 256n]),
        'expected value of type Vector<32, Uint<0..256>> but received',
      );
    });
  });

  describe('pure re-exports', () => {
    it('should compute through the pure circuits', async () => {
      const pure = uint256.circuits.pure;

      expect(await pure.Uint256_MAX()).toStrictEqual(toUint256(MAX256));
      expect(await pure.Uint256_intoFromUint128(7n)).toStrictEqual(
        toUint256(7n),
      );
      expect(await pure.Uint256_intoFromField(M128)).toStrictEqual(
        toUint256(M128),
      );
      expect(
        await pure.Uint256_add(toUint256(MAX128), toUint256(1n)),
      ).toStrictEqual(toUint256(M128));
      expect(
        await pure.Uint256_sub(toUint256(M128), toUint256(1n)),
      ).toStrictEqual(toUint256(MAX128));
      expect(
        await pure.Uint256_mul(toUint256(3n), toUint256(1n << 200n)),
      ).toStrictEqual(toUint256(3n << 200n));
      expect(await pure.Uint256_sqrt(toUint256(MAX256))).toBe(MAX128);
      expect(await pure.Uint256_lt(toUint256(1n), toUint256(M128))).toBe(true);
      expect(
        await pure.Uint256_max(toUint256(1n), toUint256(M128)),
      ).toStrictEqual(toUint256(M128));
    });

    it('should accept the right answers and reject the wrong ones', async () => {
      const pure = uint256.circuits.pure;

      expect(
        await pure.Uint256_verifyMul(
          toUint256(3n),
          toUint256(1n << 200n),
          toUint256(3n << 200n),
        ),
      ).toStrictEqual([]);
      expect(
        await pure.Uint256_verifyDivRem(toUint256(7n), toUint256(3n), {
          quotient: toUint256(2n),
          remainder: toUint256(1n),
        }),
      ).toStrictEqual([]);
      expect(
        await pure.Uint256_verifySqrt(toUint256(10n), 3n, toUint256(9n)),
      ).toStrictEqual([]);
      expect(
        await pure.Uint256_verifyLeBytes32(toUint256(7n), toBytes32LE(7n)),
      ).toStrictEqual([]);
      expect(
        await pure.Uint256_verifyBeBytes32(
          toUint256(7n),
          Array.from(toBytes32BE(7n), (byte) => BigInt(byte)),
        ),
      ).toStrictEqual([]);

      await expectRejection(
        pure.Uint256_verifyMul(
          toUint256(3n),
          toUint256(1n << 200n),
          toUint256((3n << 200n) + 1n),
        ),
        'UintN: invalid product',
      );
      await expectRejection(
        pure.Uint256_verifyDivRem(toUint256(7n), toUint256(3n), {
          quotient: toUint256(1n),
          remainder: toUint256(1n),
        }),
        'UintN: invalid product',
      );
      await expectRejection(
        pure.Uint256_verifySqrt(toUint256(10n), 4n, toUint256(16n)),
        'Uint256: sqrt overestimate',
      );
    });
  });

  describe('surface', () => {
    it('should return the WideUint of UintN<128>, { low, high }, from into', () => {
      const result = readContractInfo(ARTIFACT).circuits.find(
        ({ name }) => name === 'intoFromUint128',
      )?.['result-type'] as StructTypeInfo | undefined;

      expect(result?.['type-name']).toBe('Struct');
      expect(result?.name).toBe('WideUint');
      expect(result?.elements.map(({ name }) => name)).toStrictEqual([
        'low',
        'high',
      ]);
    });

    // `proof` is pinned from the compiler's metadata, which marks these pure
    // re-exports provable while emitting no ZKIR for them, and `MAX` and a pure
    // circuit declared in the mock `proof: false`.
    it('should re-export every circuit pure and wrap each one provably', () => {
      const names = [
        'add',
        'fromBeBytes32',
        'fromLeBytes32',
        'gt',
        'gte',
        'intoFromField',
        'intoFromUint128',
        'lt',
        'lte',
        'max',
        'min',
        'mul',
        'sqrt',
        'sub',
        'toBeBytes32',
        'toField',
        'toLeBytes32',
        'verifyBeBytes32',
        'verifyDivRem',
        'verifyFromField',
        'verifyLeBytes32',
        'verifyMul',
        'verifySqrt',
      ];
      // `MAX` is wrapped as `maxValue`, which sorts after `max`.
      const wrappers = names.flatMap((name) =>
        name === 'max' ? [name, 'maxValue'] : [name],
      );

      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual([
        ...['MAX', ...names].map((name) => ({
          name: `Uint256_${name}`,
          pure: true,
          proof: name !== 'MAX' && !name.startsWith('into'),
        })),
        ...wrappers.map((name) => ({ name, pure: false, proof: true })),
      ]);
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await uint256.add(toUint256(1n), toUint256(2n));

      expect(await uint256.getPublicState()).toStrictEqual({});
    });
  });
});
