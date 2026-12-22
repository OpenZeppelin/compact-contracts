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
import {
  FIELD_MODULUS,
  fromUint256,
  isqrt,
  toBytes32BE,
  toBytes32LE,
  toUint256,
} from '#test-utils/fixtures/math.js';
import { pureCircuits as uint256Circuits } from '../../../artifacts/math/test/mocks/MockUint256/contract/index.js';
import {
  type Uint256,
  Uint256Simulator,
} from './simulators/Uint256Simulator.js';

const M64 = 1n << 64n;
const M128 = 1n << 128n;
const MAX128 = M128 - 1n;
const M256 = 1n << 256n;
const MAX256 = M256 - 1n;

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 2_000;

/** The message of a wrong product, from this module or from `Uint128`. */
const INVALID_PRODUCT = /Uint(128|256): invalid product/;

/** A `Uint256`. */
const value = fc.bigInt({ min: 0n, max: MAX256 });

/** A non-zero `Uint256`. */
const divisor = fc.bigInt({ min: 1n, max: MAX256 });

/** A `Uint<128>`. */
const limb = fc.bigInt({ min: 0n, max: MAX128 });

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

/**
 * A narrow `x` and a wide `y` whose cross term `x * y.high` exceeds the field
 * modulus by `wrapped`, below `x`. `x` is any limb that can wrap against a
 * limb. `claim` is the product a cross term reduced in `Field` yields, and
 * may exceed `2^256 - 1`.
 */
const wrappingCrossTerm = fc
  .tuple(fc.bigInt({ min: FIELD_MODULUS / MAX128 + 1n, max: MAX128 }), limb)
  .map(([x, yLow]) => {
    const yHigh = FIELD_MODULUS / x + 1n;
    const wrapped = x * yHigh - FIELD_MODULUS;
    return {
      x,
      y: (yHigh << 128n) | yLow,
      wrapped,
      claim: x * yLow + (wrapped << 128n),
    };
  });

/** A limb at or above `2^64`. */
const wideLimb = fc.bigInt({ min: M64, max: MAX128 });

/** A narrow `x` and a wide `y`, with `x` and `y.high` at or above `2^64`. */
const unboundedCrossTerm = fc
  .tuple(wideLimb, wideLimb, limb)
  .map(([x, yHigh, yLow]) => ({ x, y: (yHigh << 128n) | yLow }));

/** A field element. */
const fieldElement = fc.bigInt({ min: 0n, max: FIELD_MODULUS - 1n });

/** 32 bytes. */
const bytes32 = fc.uint8Array({ minLength: 32, maxLength: 32 });

/** The value of 32 bytes, byte 0 most significant. */
const bigEndianValue = (bytes: Uint8Array): bigint =>
  bytes.reduce((acc, byte) => (acc << 8n) | BigInt(byte), 0n);

/** `bytes` as `verifyBeBytes32` takes them. */
const toList = (bytes: Uint8Array): bigint[] =>
  Array.from(bytes, (byte) => BigInt(byte));

/** One byte order: its pure circuits and its bigint reference. */
type ByteOrder = {
  name: string;
  encode: (n: bigint) => Uint8Array;
  decode: (bytes: Uint8Array) => bigint;
  toBytes: (value: Uint256) => Uint8Array;
  verify: (x: Uint256, bytes: Uint8Array) => [];
  fromBytes: (bytes: Uint8Array) => Uint256;
};

const BYTE_ORDERS: readonly ByteOrder[] = [
  {
    name: 'little-endian',
    encode: toBytes32LE,
    decode: (bytes) => bigEndianValue(bytes.toReversed()),
    toBytes: uint256Circuits.Uint256_toLeBytes32,
    verify: uint256Circuits.Uint256_verifyLeBytes32,
    fromBytes: uint256Circuits.Uint256_fromLeBytes32,
  },
  {
    name: 'big-endian',
    encode: toBytes32BE,
    decode: bigEndianValue,
    toBytes: uint256Circuits.Uint256_toBeBytes32,
    verify: (x, bytes) =>
      uint256Circuits.Uint256_verifyBeBytes32(x, toList(bytes)),
    fromBytes: uint256Circuits.Uint256_fromBeBytes32,
  },
];

describe('Uint256 property: comparisons', () => {
  it('should agree with bigint on every comparison', () => {
    fc.assert(
      fc.property(value, value, (a, b) => {
        const [x, y] = [toUint256(a), toUint256(b)];
        expect(uint256Circuits.Uint256_lt(x, y)).toBe(a < b);
        expect(uint256Circuits.Uint256_lte(x, y)).toBe(a <= b);
        expect(uint256Circuits.Uint256_gt(x, y)).toBe(a > b);
        expect(uint256Circuits.Uint256_gte(x, y)).toBe(a >= b);
        const [smaller, larger] = a < b ? [a, b] : [b, a];
        expect(fromUint256(uint256Circuits.Uint256_min(x, y))).toBe(smaller);
        expect(fromUint256(uint256Circuits.Uint256_max(x, y))).toBe(larger);
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint256 property: addition and subtraction', () => {
  it('should add and subtract like bigint, and undo each other', () => {
    fc.assert(
      fc.property(value, value, (a, b) => {
        const [x, y] = [toUint256(a), toUint256(b)];
        if (a + b <= MAX256) {
          const sum = uint256Circuits.Uint256_add(x, y);
          expect(fromUint256(sum)).toBe(a + b);
          expect(fromUint256(uint256Circuits.Uint256_sub(sum, y))).toBe(a);
        } else {
          expect(() => uint256Circuits.Uint256_add(x, y)).toThrow(
            'Uint256: addition overflow',
          );
        }
        if (a >= b) {
          expect(fromUint256(uint256Circuits.Uint256_sub(x, y))).toBe(a - b);
        } else {
          expect(() => uint256Circuits.Uint256_sub(x, y)).toThrow(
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
        const [x, y] = [toUint256(a), toUint256(b)];
        const product = uint256Circuits.Uint256_strictMul(x, y);
        expect(fromUint256(product)).toBe(a * b);
        expect(fromUint256(uint256Circuits.Uint256_strictMul(y, x))).toBe(
          a * b,
        );
        expect(() =>
          uint256Circuits.Uint256_verifyStrictMul(x, y, product),
        ).not.toThrow();
        expect(() =>
          uint256Circuits.Uint256_verifyStrictMul(y, x, product),
        ).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  }, 60_000);

  it('should fail when the product does not fit', () => {
    fc.assert(
      fc.property(overflowingFactors, ([a, b]) => {
        const [x, y] = [toUint256(a), toUint256(b)];
        expect(() => uint256Circuits.Uint256_strictMul(x, y)).toThrow(
          'Uint256: multiplication overflow',
        );
        expect(() =>
          uint256Circuits.Uint256_verifyStrictMul(
            x,
            y,
            toUint256((a * b) % M256),
          ),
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
          uint256Circuits.Uint256_verifyStrictMul(
            toUint256(a),
            toUint256(b),
            toUint256(claim),
          ),
        ).toThrow(INVALID_PRODUCT);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject the products off by the field modulus', () => {
    fc.assert(
      fc.property(fittingFactors, ([a, b]) => {
        const product = a * b;
        for (const lie of [product + FIELD_MODULUS, product - FIELD_MODULUS]) {
          if (lie < 0n || lie > MAX256) {
            continue;
          }
          expect(() =>
            uint256Circuits.Uint256_verifyStrictMul(
              toUint256(a),
              toUint256(b),
              toUint256(lie),
            ),
          ).toThrow(INVALID_PRODUCT);
        }
      }),
      { numRuns: PURE_RUNS },
    );
  });

  // `claim` satisfies every Field equation for `x * y`, so only the 2^64
  // bound on the cross term's factors rejects it.
  it('should reject every product and quotient whose cross term wraps the field', () => {
    fc.assert(
      fc.property(
        wrappingCrossTerm,
        fc.bigInt({ min: 0n, max: M64 - 1n }),
        ({ x, y, wrapped, claim }, remainder) => {
          fc.pre(claim + remainder < M256);
          const yHigh = y >> 128n;
          expect(x >= M64 && yHigh >= M64 && yHigh < M128).toBe(true);
          expect(wrapped > 0n && wrapped < x).toBe(true);
          expect((x * yHigh) % FIELD_MODULUS).toBe(wrapped);
          expect(x * y >= M256).toBe(true);

          for (const [a, b] of [
            [toUint256(x), toUint256(y)],
            [toUint256(y), toUint256(x)],
          ]) {
            expect(() => uint256Circuits.Uint256_strictMul(a, b)).toThrow(
              'Uint256: multiplication overflow',
            );
            expect(() =>
              uint256Circuits.Uint256_verifyStrictMul(a, b, toUint256(claim)),
            ).toThrow('Uint256: invalid product');
            expect(() =>
              uint256Circuits.Uint256_verifyDivRem(
                toUint256(claim + remainder),
                a,
                { quotient: b, remainder: toUint256(remainder) },
              ),
            ).toThrow('Uint256: invalid product');
          }
        },
      ),
      { numRuns: PURE_RUNS },
    );
  }, 60_000);

  it('should fail with its own message on every cross term whose factors both reach 2^64', () => {
    fc.assert(
      fc.property(unboundedCrossTerm, value, ({ x, y }, claim) => {
        for (const [a, b] of [
          [toUint256(x), toUint256(y)],
          [toUint256(y), toUint256(x)],
        ]) {
          expect(() => uint256Circuits.Uint256_strictMul(a, b)).toThrow(
            'Uint256: multiplication overflow',
          );
          expect(() =>
            uint256Circuits.Uint256_verifyStrictMul(a, b, toUint256(claim)),
          ).toThrow('Uint256: invalid product');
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
          uint256Circuits.Uint256_verifyDivRem(toUint256(a), toUint256(b), {
            quotient: toUint256(a / b),
            remainder: toUint256(a % b),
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
        const invalidQuotient =
          quotient >= M128 && b >= M128
            ? 'Uint256: invalid quotient'
            : INVALID_PRODUCT;
        expect(() =>
          uint256Circuits.Uint256_verifyDivRem(toUint256(a), toUint256(b), {
            quotient: toUint256(quotient),
            remainder: toUint256(remainder),
          }),
        ).toThrow(
          remainder >= b || remainder > a
            ? 'Uint256: invalid remainder'
            : invalidQuotient,
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint256 property: square root', () => {
  it('should return the integer square root and accept it with its square', () => {
    fc.assert(
      fc.property(value, (n) => {
        const root = uint256Circuits.Uint256_sqrt(toUint256(n));
        expect(root).toBe(isqrt(n));
        expect(() =>
          uint256Circuits.Uint256_verifySqrt(
            toUint256(n),
            root,
            toUint256(root * root),
          ),
        ).not.toThrow();
      }),
      { numRuns: PURE_RUNS },
    );
  }, 60_000);

  it('should return the root of a square, and one less just below it', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: MAX128 }), (root) => {
        const square = root * root;
        expect(uint256Circuits.Uint256_sqrt(toUint256(square))).toBe(root);
        expect(uint256Circuits.Uint256_sqrt(toUint256(square - 1n))).toBe(
          root - 1n,
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every root other than the integer square root', () => {
    fc.assert(
      fc.property(value, limb, (n, root) => {
        fc.pre(root !== isqrt(n));
        expect(() =>
          uint256Circuits.Uint256_verifySqrt(
            toUint256(n),
            root,
            toUint256(root * root),
          ),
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
        expect(() =>
          uint256Circuits.Uint256_verifySqrt(
            toUint256(n),
            root,
            toUint256(claim),
          ),
        ).toThrow('Uint128: invalid product');
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint256 property: conversions', () => {
  it('should split a field element into limbs that fold back and verify', () => {
    fc.assert(
      fc.property(fieldElement, (f) => {
        const x = uint256Circuits.Uint256_intoFromField(f);
        expect(x).toStrictEqual(toUint256(f));
        expect(uint256Circuits.Uint256_toField(x)).toBe(f);
        expect(() =>
          uint256Circuits.Uint256_verifyFromField(f, x),
        ).not.toThrow();
        expect(() =>
          uint256Circuits.Uint256_verifyFromField(
            f,
            toUint256(f + FIELD_MODULUS),
          ),
        ).toThrow('Uint256: field limbs exceed modulus');
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should reject every limb pair other than the field element', () => {
    fc.assert(
      fc.property(fieldElement, value, (f, claim) => {
        fc.pre(claim !== f);
        expect(() =>
          uint256Circuits.Uint256_verifyFromField(f, toUint256(claim)),
        ).toThrow(
          claim < FIELD_MODULUS
            ? 'Uint256: invalid field limbs'
            : 'Uint256: field limbs exceed modulus',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should fail toField at and above the modulus', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: FIELD_MODULUS, max: MAX256 }), (x) => {
        expect(() => uint256Circuits.Uint256_toField(toUint256(x))).toThrow(
          'Uint256: value exceeds field modulus',
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });

  for (const {
    name,
    encode,
    decode,
    toBytes,
    verify,
    fromBytes,
  } of BYTE_ORDERS) {
    it(`should encode to ${name} bytes, decode them back and accept them`, () => {
      fc.assert(
        fc.property(value, (x) => {
          const bytes = toBytes(toUint256(x));
          expect(bytes).toStrictEqual(encode(x));
          expect(fromBytes(bytes)).toStrictEqual(toUint256(x));
          expect(() => verify(toUint256(x), bytes)).not.toThrow();
        }),
        { numRuns: PURE_RUNS },
      );
    });

    it(`should decode any 32 ${name} bytes, encode them back and accept them`, () => {
      fc.assert(
        fc.property(bytes32, (bytes) => {
          const x = fromBytes(bytes);
          expect(x).toStrictEqual(toUint256(decode(bytes)));
          expect(toBytes(x)).toStrictEqual(bytes);
          expect(() => verify(x, bytes)).not.toThrow();
        }),
        { numRuns: PURE_RUNS },
      );
    });

    it(`should reject every ${name} encoding other than the right one`, () => {
      fc.assert(
        fc.property(value, bytes32, (x, claim) => {
          fc.pre(decode(claim) !== x);
          expect(() => verify(toUint256(x), claim)).toThrow(
            'Uint256: invalid bytes',
          );
        }),
        { numRuns: PURE_RUNS },
      );
    });

    // `x + p` and `x - p` equal `x` in Field.
    it(`should reject the ${name} encodings of x + p and x - p`, () => {
      fc.assert(
        fc.property(value, (x) => {
          for (const lie of [x + FIELD_MODULUS, x - FIELD_MODULUS]) {
            if (lie >= 0n && lie <= MAX256) {
              expect(() => verify(toUint256(x), encode(lie))).toThrow(
                'Uint256: invalid bytes',
              );
            }
          }
        }),
        { numRuns: PURE_RUNS },
      );
    });

    it(`should reject the right ${name} encoding with one byte changed`, () => {
      fc.assert(
        fc.property(
          value,
          fc.integer({ min: 0, max: 31 }),
          fc.integer({ min: 1, max: 255 }),
          (x, index, change) => {
            const claim = encode(x);
            claim[index] ^= change;
            expect(() => verify(toUint256(x), claim)).toThrow(
              'Uint256: invalid bytes',
            );
          },
        ),
        { numRuns: PURE_RUNS },
      );
    });
  }
});

describe('Uint256 property: impure wrappers', () => {
  let uint256Simulator: Uint256Simulator;

  beforeAll(async () => {
    uint256Simulator = await Uint256Simulator.create();
  });

  it('should encode, decode and verify bytes through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(value, async (n) => {
        const x = toUint256(n);
        const le = await uint256Simulator.toLeBytes32(x);
        const be = await uint256Simulator.toBeBytes32(x);

        expect(le).toStrictEqual(toBytes32LE(n));
        expect(be).toStrictEqual(toBytes32BE(n));
        expect(await uint256Simulator.fromLeBytes32(le)).toStrictEqual(x);
        expect(await uint256Simulator.fromBeBytes32(be)).toStrictEqual(x);
        expect(await uint256Simulator.verifyLeBytes32(x, le)).toStrictEqual([]);
        expect(
          await uint256Simulator.verifyBeBytes32(x, toList(be)),
        ).toStrictEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should multiply and verify through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(fittingFactors, async ([a, b]) => {
        const product = await uint256Simulator.strictMul(
          toUint256(a),
          toUint256(b),
        );
        expect(fromUint256(product)).toBe(a * b);
        expect(
          await uint256Simulator.verifyStrictMul(
            toUint256(a),
            toUint256(b),
            product,
          ),
        ).toStrictEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should root, and verify division and square roots, through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(value, divisor, async (a, b) => {
        expect(
          await uint256Simulator.verifyDivRem(toUint256(a), toUint256(b), {
            quotient: toUint256(a / b),
            remainder: toUint256(a % b),
          }),
        ).toStrictEqual([]);
        const root = await uint256Simulator.sqrt(toUint256(a));
        expect(root).toBe(isqrt(a));
        expect(
          await uint256Simulator.verifySqrt(
            toUint256(a),
            root,
            toUint256(root * root),
          ),
        ).toStrictEqual([]);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
