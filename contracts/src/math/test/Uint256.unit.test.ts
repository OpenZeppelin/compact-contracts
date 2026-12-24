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
  type Uint256,
  Uint256Simulator,
} from './simulators/Uint256Simulator.js';

const M128 = 1n << 128n;
const MAX128 = M128 - 1n;
const M256 = 1n << 256n;
const MAX256 = M256 - 1n;
const M64 = 1n << 64n;

/** The field modulus: a 256-bit product reduced in `Field` wraps at this value. */
const P =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n;

const ARTIFACT = 'math/test/mocks/MockUint256';

/** The bindings' type error for a limb of `2^128`, one past `Uint<128>`. */
const LIMB_OUT_OF_RANGE = 'expected value of type struct Uint256';

/** `n` as two limbs. */
const u = (n: bigint): Uint256 => ({ low: n & MAX128, high: n >> 128n });

/** `0x01, 0x02, ..., 0x20`: index 0 holds `0x01`. */
const PINNED_BYTES = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const PINNED_LIMBS = {
  low: 0x100f0e0d0c0b0a090807060504030201n,
  high: 0x201f1e1d1c1b1a191817161514131211n,
};

const ZERO_BYTES = new Uint8Array(32);
const MAX_BYTES = new Uint8Array(32).fill(0xff);

/** Zero bytes except `0xab` at `index`. */
const singleByte = (index: number): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes[index] = 0xab;
  return bytes;
};

/** `[index, limbs]` for `singleByte(index)`. */
const SINGLE_BYTES = [
  [0, { low: 0xabn, high: 0n }],
  [15, { low: 0xabn << 120n, high: 0n }],
  [16, { low: 0n, high: 0xabn }],
  [31, { low: 0n, high: 0xabn << 120n }],
] as const;

/** `PINNED_BYTES` with bytes `from` to `from + 15` set to `0xff`. */
const pinnedWithHalfMax = (from: 0 | 16): Uint8Array => {
  const bytes = PINNED_BYTES.slice();
  bytes.fill(0xff, from, from + 16);
  return bytes;
};

/** The bindings' type error for `value` with a limb of `2^128`. */
const outOfRange = ({ low, high }: Uint256): string =>
  `expected value of type struct Uint256<low: Uint<0..${M128}>, high: Uint<0..${M128}>> but received { low: ${low}n, high: ${high}n }`;

/**
 * The message a wrong product of `a` and `b` fails with. The module splits
 * the product into the factor that fits a limb times the other factor's
 * limbs and checks the cross term `limb * value.high` itself: a cross term
 * above a limb, or a claimed high limb below it, fails here. The rest is the
 * full product of two limbs, checked in `Uint128`.
 */
const invalidProduct = (a: bigint, b: bigint, claim: bigint): string => {
  const [limb, value] = a < M128 ? [a, b] : [b, a];
  const cross = limb * (value >> 128n);
  return cross >= M128 || claim >> 128n < cross
    ? 'Uint256: invalid product'
    : 'Uint128: invalid product';
};

/** The floor of the square root of `n`. */
const isqrt = (n: bigint): bigint => {
  if (n < 2n) {
    return n;
  }
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) {
      return x;
    }
    x = y;
  }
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

beforeAll(async () => {
  uint256 = await Uint256Simulator.create();
});

describe('Uint256', () => {
  describe('fromUint128', () => {
    for (const x of [0n, 1n, MAX128]) {
      it(`should lift ${x}`, async () => {
        expect(await uint256.fromUint128(x)).toStrictEqual({
          low: x,
          high: 0n,
        });
      });
    }

    it('should reject 2^128', async () => {
      await expectRejection(
        uint256.fromUint128(M128),
        `expected value of type Uint<0..${M128}> but received ${M128}n`,
      );
    });
  });

  describe('toBytes32', () => {
    it('should join the pinned limbs into the pinned vector', async () => {
      expect(await uint256.toBytes32(PINNED_LIMBS)).toStrictEqual(PINNED_BYTES);
    });

    it('should join zero limbs into all-zero bytes', async () => {
      expect(await uint256.toBytes32(u(0n))).toStrictEqual(ZERO_BYTES);
    });

    it('should join two limbs of 2^128 - 1 into all-0xff bytes', async () => {
      expect(await uint256.toBytes32(u(MAX256))).toStrictEqual(MAX_BYTES);
    });

    for (const [index, limbs] of SINGLE_BYTES) {
      it(`should write byte ${index} from its little-endian position`, async () => {
        expect(await uint256.toBytes32(limbs)).toStrictEqual(singleByte(index));
      });
    }

    it('should keep bytes 0 to 15 when only high changes', async () => {
      expect(
        await uint256.toBytes32({ low: PINNED_LIMBS.low, high: MAX128 }),
      ).toStrictEqual(pinnedWithHalfMax(16));
    });

    it('should keep bytes 16 to 31 when only low changes', async () => {
      expect(
        await uint256.toBytes32({ low: MAX128, high: PINNED_LIMBS.high }),
      ).toStrictEqual(pinnedWithHalfMax(0));
    });

    it('should reject a low limb of 2^128', async () => {
      const value = { low: M128, high: 0n };
      await expectRejection(uint256.toBytes32(value), outOfRange(value));
    });

    it('should reject a high limb of 2^128', async () => {
      const value = { low: 0n, high: M128 };
      await expectRejection(uint256.toBytes32(value), outOfRange(value));
    });
  });

  describe('comparisons', () => {
    for (const a of VALUES) {
      for (const b of VALUES) {
        it(`should compare ${a} with ${b}`, async () => {
          expect(await uint256.eq(u(a), u(b))).toBe(a === b);
          expect(await uint256.lt(u(a), u(b))).toBe(a < b);
          expect(await uint256.lte(u(a), u(b))).toBe(a <= b);
          expect(await uint256.gt(u(a), u(b))).toBe(a > b);
          expect(await uint256.gte(u(a), u(b))).toBe(a >= b);
          const [smaller, larger] = a < b ? [a, b] : [b, a];
          expect(await uint256.min(u(a), u(b))).toStrictEqual(u(smaller));
          expect(await uint256.max(u(a), u(b))).toStrictEqual(u(larger));
        });
      }
    }

    for (const x of VALUES) {
      it(`should tell whether ${x} is zero`, async () => {
        expect(await uint256.isZero(u(x))).toBe(x === 0n);
      });
    }

    it('should reject a limb of 2^128', async () => {
      const error = await expectRejection(
        uint256.lt({ low: M128, high: 0n }, u(0n)),
        LIMB_OUT_OF_RANGE,
      );
      expect(rejectionIncludes(error, `${M128}n`)).toBe(true);
    });
  });

  describe('add', () => {
    for (const [a, b] of SUMS) {
      it(`should return ${a + b} for ${a} + ${b}`, async () => {
        expect(await uint256.add(u(a), u(b))).toStrictEqual(u(a + b));
      });
    }

    for (const [a, b] of OVERFLOWING_SUMS) {
      it(`should fail on ${a} + ${b}`, async () => {
        await expectRejection(
          uint256.add(u(a), u(b)),
          'Uint256: addition overflow',
        );
      });
    }
  });

  describe('sub', () => {
    for (const [a, b] of DIFFERENCES) {
      it(`should return ${a - b} for ${a} - ${b}`, async () => {
        expect(await uint256.sub(u(a), u(b))).toStrictEqual(u(a - b));
      });
    }

    for (const [a, b] of UNDERFLOWING_DIFFERENCES) {
      it(`should fail on ${a} - ${b}`, async () => {
        await expectRejection(
          uint256.sub(u(a), u(b)),
          'Uint256: subtraction underflow',
        );
      });
    }
  });

  describe('mulChecked', () => {
    for (const [a, b] of PRODUCTS) {
      it(`should return ${a * b} for ${a} * ${b}`, async () => {
        expect(await uint256.mulChecked(u(a), u(b))).toStrictEqual(u(a * b));
      });
    }

    for (const [a, b] of OVERFLOWING_PRODUCTS) {
      it(`should fail on ${a} * ${b}`, async () => {
        await expectRejection(
          uint256.mulChecked(u(a), u(b)),
          'Uint256: multiplication overflow',
        );
      });
    }
  });

  describe('verifyMulChecked', () => {
    for (const [a, b] of PRODUCTS) {
      it(`should accept ${a * b} for ${a} * ${b}`, async () => {
        expect(
          await uint256.verifyMulChecked(u(a), u(b), u(a * b)),
        ).toStrictEqual([]);
      });
    }

    it('should fail in the module whose check the lie reaches', async () => {
      // A high limb below the cross term fails here; a wrong full product
      // of the limbs fails in Uint128.
      await expectRejection(
        uint256.verifyMulChecked(u(3n), u(1n << 200n), u(0n)),
        'Uint256: invalid product',
      );
      await expectRejection(
        uint256.verifyMulChecked(u(3n), u(1n << 200n), u((3n << 200n) + 1n)),
        'Uint128: invalid product',
      );
    });

    for (const [a, b] of PRODUCTS) {
      const product = a * b;
      const lies = [
        product + P,
        product - P,
        product + 1n,
        product - 1n,
        product + M128,
      ].filter((w) => w >= 0n && w <= MAX256 && w !== product);

      for (const lie of lies) {
        it(`should reject ${lie} for ${a} * ${b}`, async () => {
          await expectRejection(
            uint256.verifyMulChecked(u(a), u(b), u(lie)),
            invalidProduct(a, b, lie),
          );
        });
      }
    }

    for (const [a, b] of OVERFLOWING_PRODUCTS) {
      it(`should reject the reduced product of ${a} * ${b}`, async () => {
        await expectRejection(
          uint256.verifyMulChecked(u(a), u(b), u((a * b) % M256)),
          'Uint256: invalid product',
        );
      });
    }
  });

  describe('verifyDivRem', () => {
    for (const [a, b] of DIVISIONS) {
      it(`should accept ${a / b} remainder ${a % b} for ${a} / ${b}`, async () => {
        expect(
          await uint256.verifyDivRem(u(a), u(b), {
            quotient: u(a / b),
            remainder: u(a % b),
          }),
        ).toStrictEqual([]);
      });
    }

    for (const [a, b] of DIVISIONS) {
      const quotient = a / b;
      const remainder = a % b;

      it(`should reject a remainder of ${b} for ${a} / ${b}`, async () => {
        await expectRejection(
          uint256.verifyDivRem(u(a), u(b), {
            quotient: u(quotient),
            remainder: u(b),
          }),
          'Uint256: invalid remainder',
        );
      });

      if (remainder + 1n < b) {
        it(`should reject ${quotient} remainder ${remainder + 1n} for ${a} / ${b}`, async () => {
          await expectRejection(
            uint256.verifyDivRem(u(a), u(b), {
              quotient: u(quotient),
              remainder: u(remainder + 1n),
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
            uint256.verifyDivRem(u(a), u(b), {
              quotient: u(quotient - 1n),
              remainder: u(remainder),
            }),
            invalidProduct(quotient - 1n, b, a - remainder),
          );
        });
      }

      if (quotient < MAX256) {
        it(`should reject ${quotient + 1n} remainder ${remainder} for ${a} / ${b}`, async () => {
          await expectRejection(
            uint256.verifyDivRem(u(a), u(b), {
              quotient: u(quotient + 1n),
              remainder: u(remainder),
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
        uint256.verifyDivRem(u(7n), u(0n), {
          quotient: u(0n),
          remainder: u(0n),
        }),
        'Uint256: division by zero',
      );
    });

    it('should reject a wide quotient with a wide divisor', async () => {
      await expectRejection(
        uint256.verifyDivRem(u(MAX256), u(M128), {
          quotient: u(M128),
          remainder: u(0n),
        }),
        'Uint256: invalid quotient',
      );
    });
  });

  describe('verifySqrt', () => {
    for (const n of RADICANDS) {
      const root = isqrt(n);

      it(`should accept ${root} for ${n}`, async () => {
        expect(
          await uint256.verifySqrt(u(n), root, u(root * root)),
        ).toStrictEqual([]);
      });

      if (root < MAX128) {
        it(`should reject ${root + 1n} as the root of ${n}`, async () => {
          await expectRejection(
            uint256.verifySqrt(u(n), root + 1n, u((root + 1n) * (root + 1n))),
            'Uint256: sqrt overestimate',
          );
        });
      }

      if (root > 0n) {
        it(`should reject ${root - 1n} as the root of ${n}`, async () => {
          await expectRejection(
            uint256.verifySqrt(u(n), root - 1n, u((root - 1n) * (root - 1n))),
            'Uint256: sqrt underestimate',
          );
        });
      }

      // The square is the full product of two limbs, checked in Uint128.
      it(`should reject a wrong square for ${n}`, async () => {
        await expectRejection(
          uint256.verifySqrt(u(n), root, u((root * root + 1n) % M256)),
          'Uint128: invalid product',
        );
      });
    }

    it('should reject a root paired with the square of another root', async () => {
      await expectRejection(
        uint256.verifySqrt(u(16n), 4n, u(9n)),
        'Uint128: invalid product',
      );
    });

    it('should reject 2^128 as the root', async () => {
      await expectRejection(
        uint256.verifySqrt(u(MAX256), M128, u(0n)),
        `expected value of type Uint<0..${M128}> but received ${M128}n`,
      );
    });
  });

  describe('pure re-exports', () => {
    it('should compute through the pure circuits', async () => {
      const pure = uint256.circuits.pure;

      expect(await pure.Uint256_fromUint128(7n)).toStrictEqual(u(7n));
      expect(await pure.Uint256_add(u(MAX128), u(1n))).toStrictEqual(u(M128));
      expect(await pure.Uint256_sub(u(M128), u(1n))).toStrictEqual(u(MAX128));
      expect(await pure.Uint256_mulChecked(u(3n), u(1n << 200n))).toStrictEqual(
        u(3n << 200n),
      );
      expect(await pure.Uint256_lt(u(1n), u(M128))).toBe(true);
      expect(await pure.Uint256_max(u(1n), u(M128))).toStrictEqual(u(M128));
    });

    it('should accept the right answers and reject the wrong ones', async () => {
      const pure = uint256.circuits.pure;

      expect(
        await pure.Uint256_verifyMulChecked(
          u(3n),
          u(1n << 200n),
          u(3n << 200n),
        ),
      ).toStrictEqual([]);
      expect(
        await pure.Uint256_verifyDivRem(u(7n), u(3n), {
          quotient: u(2n),
          remainder: u(1n),
        }),
      ).toStrictEqual([]);
      expect(await pure.Uint256_verifySqrt(u(10n), 3n, u(9n))).toStrictEqual(
        [],
      );

      await expectRejection(
        pure.Uint256_verifyMulChecked(
          u(3n),
          u(1n << 200n),
          u((3n << 200n) + 1n),
        ),
        'Uint128: invalid product',
      );
      await expectRejection(
        pure.Uint256_verifyDivRem(u(7n), u(3n), {
          quotient: u(1n),
          remainder: u(1n),
        }),
        'Uint128: invalid product',
      );
      await expectRejection(
        pure.Uint256_verifySqrt(u(10n), 4n, u(16n)),
        'Uint256: sqrt overestimate',
      );
    });
  });

  describe('surface', () => {
    it('should expose fromUint128(x): Uint256 { low, high }', () => {
      const result = readContractInfo(ARTIFACT).circuits.find(
        ({ name }) => name === 'fromUint128',
      )?.['result-type'] as StructTypeInfo | undefined;

      expect(result?.['type-name']).toBe('Struct');
      expect(result?.name).toBe('Uint256');
      expect(result?.elements.map(({ name }) => name)).toStrictEqual([
        'low',
        'high',
      ]);
    });

    // `proof` is pinned from the compiler's metadata, not derived from
    // `pure`: compiler 0.36.0 flags these re-exports provable (each has an
    // impure wrapper here) while emitting no key for them, and flags the
    // `UintN` mock's re-exports and a pure circuit declared in a contract
    // `proof: false`. A change here is a compiler change to decide on.
    it('should re-export every circuit pure and wrap each one provably', () => {
      const names = [
        'add',
        'eq',
        'fromField',
        'fromUint128',
        'gt',
        'gte',
        'isZero',
        'lt',
        'lte',
        'max',
        'min',
        'mulChecked',
        'sub',
        'toBytes32',
        'toField',
        'verifyDivRem',
        'verifyFromField',
        'verifyMulChecked',
        'verifySqrt',
        'verifyToBytes32',
      ];

      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual([
        ...names.map((name) => ({
          name: `Uint256_${name}`,
          pure: true,
          proof: true,
        })),
        ...names.map((name) => ({ name, pure: false, proof: true })),
      ]);
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await uint256.add(u(1n), u(2n));

      expect(await uint256.getPublicState()).toStrictEqual({});
    });
  });
});

// ---------------------------------------------------------------------------
// Conversions to and from Field, and the check of a byte encoding
// ---------------------------------------------------------------------------

/** `n` as 32 little-endian bytes. */
const le = (n: bigint): Uint8Array => {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = Number((n >> BigInt(8 * i)) & 0xffn);
  }
  return bytes;
};

/** Field elements that cross the limb boundary and the top of the field. */
const FIELD_VALUES: readonly bigint[] = [
  0n,
  1n,
  MAX128,
  M128,
  M128 + 1n,
  1n << 248n,
  (1n << 248n) + 1n,
  P - 1n,
];

/** Values at or above the field modulus. */
const ABOVE_FIELD: readonly bigint[] = [P, P + 1n, 1n << 255n, MAX256];

/** Values whose byte encodings exercise every limb and the top byte. */
const BYTE_VALUES: readonly bigint[] = [
  0n,
  1n,
  255n,
  256n,
  MAX128,
  M128,
  M128 + 1n,
  1n << 248n,
  P,
  MAX256 - 1n,
  MAX256,
];

describe('Uint256 conversions', () => {
  describe('toField', () => {
    for (const f of FIELD_VALUES) {
      it(`should return ${f}`, async () => {
        expect(await uint256.toField(u(f))).toBe(f);
      });
    }

    for (const x of ABOVE_FIELD) {
      it(`should fail on ${x}`, async () => {
        await expectRejection(
          uint256.toField(u(x)),
          'Uint256: value exceeds field modulus',
        );
      });
    }
  });

  describe('fromField', () => {
    for (const f of FIELD_VALUES) {
      it(`should split ${f}`, async () => {
        expect(await uint256.fromField(f)).toStrictEqual(u(f));
      });
    }

    it('should reject the modulus as a Field argument', async () => {
      await expectRejection(
        uint256.fromField(P),
        'expected value of type Field',
      );
    });
  });

  describe('verifyFromField', () => {
    for (const f of FIELD_VALUES) {
      it(`should accept the limbs of ${f}`, async () => {
        expect(await uint256.verifyFromField(f, u(f))).toStrictEqual([]);
      });

      // The limbs of `f + p` satisfy the Field equation and fit a Uint256.
      it(`should reject the limbs of ${f} + p`, async () => {
        await expectRejection(
          uint256.verifyFromField(f, u(f + P)),
          'Uint256: field limbs exceed modulus',
        );
      });

      if (f + 1n < P) {
        it(`should reject the limbs of ${f} + 1 for ${f}`, async () => {
          await expectRejection(
            uint256.verifyFromField(f, u(f + 1n)),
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

  describe('verifyToBytes32', () => {
    for (const n of BYTE_VALUES) {
      it(`should accept the encoding of ${n}`, async () => {
        expect(await uint256.verifyToBytes32(u(n), le(n))).toStrictEqual([]);
      });

      if (n < MAX256) {
        it(`should reject the encoding of ${n} + 1 for ${n}`, async () => {
          await expectRejection(
            uint256.verifyToBytes32(u(n), le(n + 1n)),
            'Uint256: invalid bytes',
          );
        });
      }
    }

    it('should reject the halves swapped', async () => {
      const n = (3n << 128n) + 5n;
      const swapped = le((5n << 128n) + 3n);

      await expectRejection(
        uint256.verifyToBytes32(u(n), swapped),
        'Uint256: invalid bytes',
      );
    });
  });
});
