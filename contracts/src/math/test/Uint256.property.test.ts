/**
 * Properties of the Uint256 module over generated operands.
 *
 * The unit suite states each claim at fixed points. This states them where
 * nobody chose: every in-circuit result matches `bigint` arithmetic, and
 * every `verify` circuit accepts that result and rejects any other, including
 * the products off by a multiple of the field modulus.
 *
 * Every circuit is pure, so most properties run on the artifact's pure
 * circuits with many runs. A few run through the mock's impure wrappers,
 * the circuits a live run proves, with fewer runs since each is a
 * transaction there.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockUint256/contract/index.js';
import {
  type Uint256,
  Uint256Simulator,
} from './simulators/Uint256Simulator.js';

const M128 = 1n << 128n;
const MAX128 = M128 - 1n;
const M256 = 1n << 256n;
const MAX256 = M256 - 1n;

/** The field modulus: a 256-bit product reduced in `Field` wraps at this value. */
const P =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n;

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 30;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 500;

/** `n` as two limbs. */
const u = (n: bigint): Uint256 => ({ lo: n & MAX128, hi: n >> 128n });

/** The value of two limbs. */
const big = (x: Uint256): bigint => (x.hi << 128n) | x.lo;

/** A `Uint256`. */
const value = fc.bigInt({ min: 0n, max: MAX256 });

/** A non-zero `Uint256`. */
const divisor = fc.bigInt({ min: 1n, max: MAX256 });

/** A `Uint<128>`. */
const limb = fc.bigInt({ min: 0n, max: MAX128 });

/** `[a, b]` with `a * b` below `2^256`, `a` narrow. */
const fittingFactors = limb.chain((a) =>
  fc.tuple(
    fc.constant(a),
    fc.bigInt({ min: 0n, max: a === 0n ? MAX256 : MAX256 / a }),
  ),
);

/** `[a, b]` with `a * b` at or above `2^256`. */
const overflowingFactors = fc
  .bigInt({ min: 2n, max: MAX256 })
  .chain((a) =>
    fc.tuple(fc.constant(a), fc.bigInt({ min: MAX256 / a + 1n, max: MAX256 })),
  );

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

const pure = pureCircuits;

describe('Uint256 property: comparisons', () => {
  it('should agree with bigint on every comparison', () => {
    fc.assert(
      fc.property(value, value, (a, b) => {
        expect(pure.Uint256_eq(u(a), u(b))).toBe(a === b);
        expect(pure.Uint256_lt(u(a), u(b))).toBe(a < b);
        expect(pure.Uint256_lte(u(a), u(b))).toBe(a <= b);
        expect(pure.Uint256_gt(u(a), u(b))).toBe(a > b);
        expect(pure.Uint256_gte(u(a), u(b))).toBe(a >= b);
        const [smaller, larger] = a < b ? [a, b] : [b, a];
        expect(big(pure.Uint256_min(u(a), u(b)))).toBe(smaller);
        expect(big(pure.Uint256_max(u(a), u(b)))).toBe(larger);
        expect(pure.Uint256_isZero(u(a))).toBe(a === 0n);
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint256 property: addition and subtraction', () => {
  it('should add and subtract like bigint, and undo each other', () => {
    fc.assert(
      fc.property(value, value, (a, b) => {
        if (a + b <= MAX256) {
          const sum = pure.Uint256_add(u(a), u(b));
          expect(big(sum)).toBe(a + b);
          expect(big(pure.Uint256_sub(sum, u(b)))).toBe(a);
        } else {
          expect(() => pure.Uint256_add(u(a), u(b))).toThrow(
            'Uint256: addition overflow',
          );
        }
        if (a >= b) {
          expect(big(pure.Uint256_sub(u(a), u(b)))).toBe(a - b);
        } else {
          expect(() => pure.Uint256_sub(u(a), u(b))).toThrow(
            'Uint256: subtraction underflow',
          );
        }
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint256 property: multiplication', () => {
  it('should return the full product of two limbs and accept it', () => {
    fc.assert(
      fc.property(limb, limb, (a, b) => {
        const product = pure.Uint256_mulWide(a, b);
        expect(big(product)).toBe(a * b);
        expect(() => pure.Uint256_verifyMulWide(a, b, product)).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every wide product other than the right one', () => {
    fc.assert(
      fc.property(limb, limb, value, (a, b, claim) => {
        fc.pre(claim !== a * b);
        expect(() => pure.Uint256_verifyMulWide(a, b, u(claim))).toThrow(
          'Uint256: invalid product',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject the wide products off by a multiple of the field modulus', () => {
    fc.assert(
      fc.property(limb, limb, (a, b) => {
        const product = a * b;
        for (const lie of [product + P, product - P, product + 2n * P]) {
          if (lie < 0n || lie > MAX256) {
            continue;
          }
          expect(() => pure.Uint256_verifyMulWide(a, b, u(lie))).toThrow(
            'Uint256: invalid product',
          );
        }
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should return the checked product when it fits, either way round, and accept it', () => {
    fc.assert(
      fc.property(fittingFactors, ([a, b]) => {
        const product = pure.Uint256_mul(u(a), u(b));
        expect(big(product)).toBe(a * b);
        expect(big(pure.Uint256_mul(u(b), u(a)))).toBe(a * b);
        expect(() => pure.Uint256_verifyMul(u(a), u(b), product)).not.toThrow();
        expect(() => pure.Uint256_verifyMul(u(b), u(a), product)).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should fail when the checked product does not fit', () => {
    fc.assert(
      fc.property(overflowingFactors, ([a, b]) => {
        expect(() => pure.Uint256_mul(u(a), u(b))).toThrow(
          'Uint256: multiplication overflow',
        );
        expect(() =>
          pure.Uint256_verifyMul(u(a), u(b), u((a * b) % M256)),
        ).toThrow('Uint256: invalid product');
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every checked product other than the right one', () => {
    fc.assert(
      fc.property(fittingFactors, value, ([a, b], claim) => {
        fc.pre(claim !== a * b);
        expect(() => pure.Uint256_verifyMul(u(a), u(b), u(claim))).toThrow(
          'Uint256: invalid product',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint256 property: division', () => {
  it('should accept the bigint quotient and remainder', () => {
    fc.assert(
      fc.property(value, divisor, (a, b) => {
        expect(() =>
          pure.Uint256_verifyDivRem(u(a), u(b), {
            quotient: u(a / b),
            remainder: u(a % b),
          }),
        ).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every pair other than the quotient and remainder', () => {
    fc.assert(
      fc.property(value, divisor, value, value, (a, b, quotient, remainder) => {
        fc.pre(quotient !== a / b || remainder !== a % b);
        expect(() =>
          pure.Uint256_verifyDivRem(u(a), u(b), {
            quotient: u(quotient),
            remainder: u(remainder),
          }),
        ).toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint256 property: square root', () => {
  it('should accept the integer square root with its square', () => {
    fc.assert(
      fc.property(value, (n) => {
        const root = isqrt(n);
        expect(() =>
          pure.Uint256_verifySqrt(u(n), root, u(root * root)),
        ).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every root other than the integer square root', () => {
    fc.assert(
      fc.property(value, limb, (n, root) => {
        fc.pre(root !== isqrt(n));
        expect(() =>
          pure.Uint256_verifySqrt(u(n), root, u(root * root)),
        ).toThrow(
          root > isqrt(n)
            ? 'Uint256: sqrt overestimate'
            : 'Uint256: sqrt underestimate',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every square other than the root squared', () => {
    fc.assert(
      fc.property(value, value, (n, claim) => {
        const root = isqrt(n);
        fc.pre(claim !== root * root);
        expect(() => pure.Uint256_verifySqrt(u(n), root, u(claim))).toThrow(
          'Uint256: invalid product',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

/** A field element. */
const fieldElement = fc.bigInt({ min: 0n, max: P - 1n });

/** 32 bytes. */
const bytes32 = fc.uint8Array({ minLength: 32, maxLength: 32 });

/** `n` as 32 little-endian bytes. */
const le = (n: bigint): Uint8Array => {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = Number((n >> BigInt(8 * i)) & 0xffn);
  }
  return bytes;
};

describe('Uint256 property: conversions', () => {
  it('should split a field element into limbs that fold back and verify', () => {
    fc.assert(
      fc.property(fieldElement, (f) => {
        const x = pure.Uint256_fromField(f);
        expect(x).toStrictEqual(u(f));
        expect(pure.Uint256_toField(x)).toBe(f);
        expect(() => pure.Uint256_verifyFromField(f, x)).not.toThrow();
        expect(() => pure.Uint256_verifyFromField(f, u(f + P))).toThrow(
          'Uint256: field limbs exceed modulus',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every limb pair other than the field element', () => {
    fc.assert(
      fc.property(fieldElement, value, (f, claim) => {
        fc.pre(claim !== f);
        expect(() => pure.Uint256_verifyFromField(f, u(claim))).toThrow(
          claim < P
            ? 'Uint256: invalid field limbs'
            : 'Uint256: field limbs exceed modulus',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should fail toField at and above the modulus', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: P, max: MAX256 }), (x) => {
        expect(() => pure.Uint256_toField(u(x))).toThrow(
          'Uint256: value exceeds field modulus',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should encode to little-endian bytes and decode them back', () => {
    fc.assert(
      fc.property(value, (x) => {
        const bytes = pure.Uint256_toBytes(u(x));
        expect(bytes).toEqual(le(x));
        expect(pure.Uint256_fromBytes(bytes)).toStrictEqual(u(x));
        expect(() => pure.Uint256_verifyToBytes(u(x), bytes)).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should decode any 32 bytes and encode them back', () => {
    fc.assert(
      fc.property(bytes32, (bytes) => {
        const x = pure.Uint256_fromBytes(bytes);
        expect(pure.Uint256_toBytes(x)).toEqual(bytes);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every encoding other than the right one', () => {
    fc.assert(
      fc.property(value, bytes32, (x, claim) => {
        fc.pre(big(pure.Uint256_fromBytes(claim)) !== x);
        expect(() => pure.Uint256_verifyToBytes(u(x), claim)).toThrow(
          'Uint256: invalid bytes',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint256 property: impure wrappers', () => {
  let uint256: Uint256Simulator;

  beforeAll(async () => {
    uint256 = await Uint256Simulator.create();
  });

  it('should multiply and verify through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(limb, limb, async (a, b) => {
        const product = await uint256.mulWide(a, b);
        expect(big(product)).toBe(a * b);
        expect(await uint256.verifyMulWide(a, b, product)).toStrictEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should verify division and square roots through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(value, divisor, async (a, b) => {
        expect(
          await uint256.verifyDivRem(u(a), u(b), {
            quotient: u(a / b),
            remainder: u(a % b),
          }),
        ).toStrictEqual([]);
        const root = isqrt(a);
        expect(
          await uint256.verifySqrt(u(a), root, u(root * root)),
        ).toStrictEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
