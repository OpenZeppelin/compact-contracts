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
import { pureCircuits as bytes32Circuits } from '../../../artifacts/math/test/mocks/MockBytes32/contract/index.js';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockUint256/contract/index.js';
import { Bytes32Simulator } from './simulators/Bytes32Simulator.js';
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
const u = (n: bigint): Uint256 => ({ low: n & MAX128, high: n >> 128n });

/** The value of two limbs. */
const big = (x: Uint256): bigint => (x.high << 128n) | x.low;

/** The reference conversion: `high * 2^128 + low`, little-endian. */
const referenceBytes = (n: bigint): Uint8Array =>
  Uint8Array.from({ length: 32 }, (_, i) =>
    Number((n >> BigInt(8 * i)) & 0xffn),
  );

/** The message of a wrong product, from this module or from `Uint128`. */
const INVALID_PRODUCT = /Uint(128|256): invalid product/;

/** A `Uint256`. */
const value = fc.bigInt({ min: 0n, max: MAX256 });

/** A non-zero `Uint256`. */
const divisor = fc.bigInt({ min: 1n, max: MAX256 });

/** A `Uint<128>`. */
const limb = fc.bigInt({ min: 0n, max: MAX128 });

/** A field element. */
const fieldElement = fc.bigInt({ min: 0n, max: P - 1n });

/** 32 bytes. */
const bytes32 = fc.uint8Array({ minLength: 32, maxLength: 32 });

/** `[a, b]` with `a * b` below `2^256`, `a` fitting a limb. */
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

describe('Uint256 property: conversion', () => {
  it('should return the value from toUint256(toBytes32(value))', () => {
    fc.assert(
      fc.property(value, (n) => {
        expect(
          bytes32Circuits.Bytes32_toUint256(pure.Uint256_toBytes32(u(n))),
        ).toStrictEqual(u(n));
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should match the reference join', () => {
    fc.assert(
      fc.property(value, (n) => {
        expect(pure.Uint256_toBytes32(u(n))).toStrictEqual(referenceBytes(n));
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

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
  it('should return the product when it fits, either way round, and accept it', () => {
    fc.assert(
      fc.property(fittingFactors, ([a, b]) => {
        const product = pure.Uint256_mulChecked(u(a), u(b));
        expect(big(product)).toBe(a * b);
        expect(big(pure.Uint256_mulChecked(u(b), u(a)))).toBe(a * b);
        expect(() =>
          pure.Uint256_verifyMulChecked(u(a), u(b), product),
        ).not.toThrow();
        expect(() =>
          pure.Uint256_verifyMulChecked(u(b), u(a), product),
        ).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should fail when the product does not fit', () => {
    fc.assert(
      fc.property(overflowingFactors, ([a, b]) => {
        expect(() => pure.Uint256_mulChecked(u(a), u(b))).toThrow(
          'Uint256: multiplication overflow',
        );
        expect(() =>
          pure.Uint256_verifyMulChecked(u(a), u(b), u((a * b) % M256)),
        ).toThrow('Uint256: invalid product');
      }),
      { numRuns: PURE_RUNS },
    );
  });

  // A lie fails in this module's cross term or in Uint128's check of the
  // full product of two limbs; the unit suite pins which.
  it('should reject every product other than the right one', () => {
    fc.assert(
      fc.property(fittingFactors, value, ([a, b], claim) => {
        fc.pre(claim !== a * b);
        expect(() =>
          pure.Uint256_verifyMulChecked(u(a), u(b), u(claim)),
        ).toThrow(INVALID_PRODUCT);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject the products off by the field modulus', () => {
    fc.assert(
      fc.property(fittingFactors, ([a, b]) => {
        const product = a * b;
        for (const lie of [product + P, product - P]) {
          if (lie < 0n || lie > MAX256) {
            continue;
          }
          expect(() =>
            pure.Uint256_verifyMulChecked(u(a), u(b), u(lie)),
          ).toThrow(INVALID_PRODUCT);
        }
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

  // A claim off by one passes the bounds on the remainder and on the limbs
  // and reaches the identity check, which fails in this module's cross term
  // or in Uint128's full product. A quotient one above the true one fails
  // the limb bound instead when it and the divisor are both wide.
  it('should reject the quotient and remainder off by one at the identity check', () => {
    fc.assert(
      fc.property(value, divisor, (a, b) => {
        const quotient = a / b;
        const remainder = a % b;
        const rejects = (q: bigint, r: bigint, message: string | RegExp) =>
          expect(() =>
            pure.Uint256_verifyDivRem(u(a), u(b), {
              quotient: u(q),
              remainder: u(r),
            }),
          ).toThrow(message);

        if (quotient > 0n) {
          rejects(quotient - 1n, remainder, INVALID_PRODUCT);
        }
        if (quotient < MAX256) {
          rejects(
            quotient + 1n,
            remainder,
            quotient + 1n >= M128 && b >= M128
              ? 'Uint256: invalid quotient'
              : INVALID_PRODUCT,
          );
        }
        if (remainder + 1n < b && remainder + 1n <= a) {
          rejects(quotient, remainder + 1n, INVALID_PRODUCT);
        }
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject a remainder at or above the divisor before the identity check', () => {
    fc.assert(
      fc.property(value, divisor, (a, b) => {
        expect(() =>
          pure.Uint256_verifyDivRem(u(a), u(b), {
            quotient: u(a / b),
            remainder: u(b),
          }),
        ).toThrow('Uint256: invalid remainder');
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

  // The square is the full product of two limbs, checked in Uint128.
  it('should reject every square other than the root squared', () => {
    fc.assert(
      fc.property(value, value, (n, claim) => {
        const root = isqrt(n);
        fc.pre(claim !== root * root);
        expect(() => pure.Uint256_verifySqrt(u(n), root, u(claim))).toThrow(
          'Uint128: invalid product',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint256 property: impure wrappers', () => {
  let uint256: Uint256Simulator;
  let bytes32: Bytes32Simulator;

  beforeAll(async () => {
    uint256 = await Uint256Simulator.create();
    bytes32 = await Bytes32Simulator.create();
  });

  it('should convert to bytes and back through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(value, async (n) => {
        const bytes = await uint256.toBytes32(u(n));
        expect(bytes).toStrictEqual(referenceBytes(n));
        expect(await bytes32.toUint256(bytes)).toStrictEqual(u(n));
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should multiply and verify through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(fittingFactors, async ([a, b]) => {
        const product = await uint256.mulChecked(u(a), u(b));
        expect(big(product)).toBe(a * b);
        expect(
          await uint256.verifyMulChecked(u(a), u(b), product),
        ).toStrictEqual([]);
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

describe('Uint256 property: field conversions', () => {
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

  it('should accept the encoding toBytes32 produces and reject any other', () => {
    fc.assert(
      fc.property(value, bytes32, (x, claim) => {
        const bytes = pure.Uint256_toBytes32(u(x));
        expect(() => pure.Uint256_verifyToBytes32(u(x), bytes)).not.toThrow();
        fc.pre(big(bytes32Circuits.Bytes32_toUint256(claim)) !== x);
        expect(() => pure.Uint256_verifyToBytes32(u(x), claim)).toThrow(
          'Uint256: invalid bytes',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});
