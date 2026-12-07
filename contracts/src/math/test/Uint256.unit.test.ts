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
const u = (n: bigint): Uint256 => ({ lo: n & MAX128, hi: n >> 128n });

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

/** `[a, b]`, factors of `mulWide`. */
const WIDE_FACTORS: readonly (readonly [bigint, bigint])[] = [
  [0n, 0n],
  [0n, MAX128],
  [1n, MAX128],
  [3n, 5n],
  [M64, M64],
  [M64 - 1n, M64 - 1n],
  [M64, MAX128],
  [1n << 127n, 2n],
  [1n << 127n, 1n << 127n],
  [MAX128 - 1n, MAX128],
  [MAX128, MAX128],
];

/** `[a, b]` with `a * b` below `2^256`, one factor narrow. */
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
        expect(await uint256.fromUint128(x)).toStrictEqual({ lo: x, hi: 0n });
      });
    }

    it('should reject 2^128', async () => {
      await expectRejection(
        uint256.fromUint128(M128),
        `expected value of type Uint<0..${M128}> but received ${M128}n`,
      );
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
        uint256.lt({ lo: M128, hi: 0n }, u(0n)),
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

  describe('mulWide', () => {
    for (const [a, b] of WIDE_FACTORS) {
      it(`should return ${a * b} for ${a} * ${b}`, async () => {
        expect(await uint256.mulWide(a, b)).toStrictEqual(u(a * b));
      });
    }

    it('should reject 2^128 as a factor', async () => {
      await expectRejection(
        uint256.mulWide(M128, 1n),
        `expected value of type Uint<0..${M128}> but received ${M128}n`,
      );
    });
  });

  describe('verifyMulWide', () => {
    for (const [a, b] of WIDE_FACTORS) {
      it(`should accept ${a * b} for ${a} * ${b}`, async () => {
        expect(await uint256.verifyMulWide(a, b, u(a * b))).toStrictEqual([]);
      });
    }

    // The claims that satisfy the Field equation but not the bound, and
    // those off by one or by a limb.
    for (const [a, b] of WIDE_FACTORS) {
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
            uint256.verifyMulWide(a, b, u(lie)),
            'Uint256: invalid product',
          );
        });
      }
    }

    it('should reject the swapped limbs of a product', async () => {
      const product = u(MAX128 * MAX128);

      await expectRejection(
        uint256.verifyMulWide(MAX128, MAX128, {
          lo: product.hi,
          hi: product.lo,
        }),
        'Uint256: invalid product',
      );
    });
  });

  describe('mul', () => {
    for (const [a, b] of PRODUCTS) {
      it(`should return ${a * b} for ${a} * ${b}`, async () => {
        expect(await uint256.mul(u(a), u(b))).toStrictEqual(u(a * b));
      });
    }

    for (const [a, b] of OVERFLOWING_PRODUCTS) {
      it(`should fail on ${a} * ${b}`, async () => {
        await expectRejection(
          uint256.mul(u(a), u(b)),
          'Uint256: multiplication overflow',
        );
      });
    }
  });

  describe('verifyMul', () => {
    for (const [a, b] of PRODUCTS) {
      it(`should accept ${a * b} for ${a} * ${b}`, async () => {
        expect(await uint256.verifyMul(u(a), u(b), u(a * b))).toStrictEqual([]);
      });
    }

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
            uint256.verifyMul(u(a), u(b), u(lie)),
            'Uint256: invalid product',
          );
        });
      }
    }

    for (const [a, b] of OVERFLOWING_PRODUCTS) {
      it(`should reject the reduced product of ${a} * ${b}`, async () => {
        await expectRejection(
          uint256.verifyMul(u(a), u(b), u((a * b) % M256)),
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
              : 'Uint256: invalid product',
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
            'Uint256: invalid product',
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
              : 'Uint256: invalid product',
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

      it(`should reject a wrong square for ${n}`, async () => {
        await expectRejection(
          uint256.verifySqrt(u(n), root, u((root * root + 1n) % M256)),
          'Uint256: invalid product',
        );
      });
    }

    it('should reject a root paired with the square of another root', async () => {
      await expectRejection(
        uint256.verifySqrt(u(16n), 4n, u(9n)),
        'Uint256: invalid product',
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
      expect(await pure.Uint256_mulWide(MAX128, MAX128)).toStrictEqual(
        u(MAX128 * MAX128),
      );
      expect(await pure.Uint256_mul(u(3n), u(1n << 200n))).toStrictEqual(
        u(3n << 200n),
      );
      expect(await pure.Uint256_lt(u(1n), u(M128))).toBe(true);
      expect(await pure.Uint256_max(u(1n), u(M128))).toStrictEqual(u(M128));
    });

    it('should accept the right answers and reject the wrong ones', async () => {
      const pure = uint256.circuits.pure;

      expect(
        await pure.Uint256_verifyMulWide(MAX128, MAX128, u(MAX128 * MAX128)),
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
        pure.Uint256_verifyMulWide(MAX128, MAX128, u(MAX128 * MAX128 + 1n)),
        'Uint256: invalid product',
      );
      await expectRejection(
        pure.Uint256_verifyDivRem(u(7n), u(3n), {
          quotient: u(1n),
          remainder: u(1n),
        }),
        'Uint256: invalid product',
      );
      await expectRejection(
        pure.Uint256_verifySqrt(u(10n), 4n, u(16n)),
        'Uint256: sqrt overestimate',
      );
    });
  });

  describe('surface', () => {
    it('should expose fromUint128(x): Uint256 { lo, hi }', () => {
      const result = readContractInfo(ARTIFACT).circuits.find(
        ({ name }) => name === 'fromUint128',
      )?.['result-type'] as StructTypeInfo | undefined;

      expect(result?.['type-name']).toBe('Struct');
      expect(result?.name).toBe('Uint256');
      expect(result?.elements.map(({ name }) => name)).toStrictEqual([
        'lo',
        'hi',
      ]);
    });

    it('should re-export every circuit pure and wrap each one provably', () => {
      const names = [
        'add',
        'eq',
        'fromBytes',
        'fromField',
        'fromUint128',
        'gt',
        'gte',
        'isZero',
        'lt',
        'lte',
        'max',
        'min',
        'mul',
        'mulWide',
        'sub',
        'toBytes',
        'toField',
        'verifyDivRem',
        'verifyFromField',
        'verifyMul',
        'verifyMulWide',
        'verifySqrt',
        'verifyToBytes',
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
// Conversions to and from Field and Bytes<32>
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
      // 2^192 + 1 has the limbs { lo: 1, hi: 2^64 }.
      await expectRejection(
        uint256.verifyFromField((1n << 192n) + 1n, { lo: 1n << 64n, hi: 1n }),
        'Uint256: invalid field limbs',
      );
    });
  });

  describe('fromBytes', () => {
    for (const n of BYTE_VALUES) {
      it(`should decode ${n}`, async () => {
        expect(await uint256.fromBytes(le(n))).toStrictEqual(u(n));
      });
    }

    it('should read the first byte as the least significant', async () => {
      const first = new Uint8Array(32);
      first[0] = 1;
      const limb = new Uint8Array(32);
      limb[16] = 1;
      const last = new Uint8Array(32);
      last[31] = 1;

      expect(await uint256.fromBytes(first)).toStrictEqual(u(1n));
      expect(await uint256.fromBytes(limb)).toStrictEqual(u(M128));
      expect(await uint256.fromBytes(last)).toStrictEqual(u(1n << 248n));
    });
  });

  describe('toBytes', () => {
    for (const n of BYTE_VALUES) {
      it(`should encode ${n}`, async () => {
        expect(await uint256.toBytes(u(n))).toEqual(le(n));
      });
    }
  });

  describe('verifyToBytes', () => {
    for (const n of BYTE_VALUES) {
      it(`should accept the encoding of ${n}`, async () => {
        expect(await uint256.verifyToBytes(u(n), le(n))).toStrictEqual([]);
      });

      if (n < MAX256) {
        it(`should reject the encoding of ${n} + 1 for ${n}`, async () => {
          await expectRejection(
            uint256.verifyToBytes(u(n), le(n + 1n)),
            'Uint256: invalid bytes',
          );
        });
      }
    }

    it('should reject the halves swapped', async () => {
      const n = (3n << 128n) + 5n;
      const swapped = le((5n << 128n) + 3n);

      await expectRejection(
        uint256.verifyToBytes(u(n), swapped),
        'Uint256: invalid bytes',
      );
    });
  });
});
