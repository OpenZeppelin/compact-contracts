import {
  MAX_FIELD,
  FIELD_MODULUS as RUNTIME_FIELD_MODULUS,
} from '@midnight-ntwrk/compact-runtime';
import { describe, expect, it } from 'vitest';
import { FIELD_MODULUS, isqrt, nthRoot } from '../math.js';

const LIMB_MODULUS = 1n << 128n;
const MAX_LIMB = LIMB_MODULUS - 1n;
const MAX_UINT256 = (1n << 256n) - 1n;

/** `[n, root]`. */
const ROOTS: readonly (readonly [bigint, bigint])[] = [
  [0n, 0n],
  [1n, 1n],
  [2n, 1n],
  [3n, 1n],
  [4n, 2n],
  [8n, 2n],
  [9n, 3n],
  [15n, 3n],
  [16n, 4n],
  [99n, 9n],
  [100n, 10n],
  [(1n << 64n) - 1n, (1n << 32n) - 1n],
  [1n << 64n, 1n << 32n],
  [MAX_LIMB, (1n << 64n) - 1n],
  [LIMB_MODULUS, 1n << 64n],
  [MAX_LIMB * MAX_LIMB - 1n, MAX_LIMB - 1n],
  [MAX_LIMB * MAX_LIMB, MAX_LIMB],
  [MAX_UINT256, MAX_LIMB],
];

describe('FIELD_MODULUS', () => {
  it('should equal the decimal value of the modulus', () => {
    expect(FIELD_MODULUS).toBe(
      52435875175126190479447740508185965837690552500527637822603658699938581184513n,
    );
  });

  it("should equal the runtime's Field modulus", () => {
    expect(FIELD_MODULUS).toBe(RUNTIME_FIELD_MODULUS);
    expect(FIELD_MODULUS).toBe(MAX_FIELD + 1n);
  });

  it('should lie between 2^254 and 2^255', () => {
    expect(FIELD_MODULUS > 1n << 254n).toBe(true);
    expect(FIELD_MODULUS < 1n << 255n).toBe(true);
  });
});

describe('isqrt', () => {
  for (const [n, root] of ROOTS) {
    it(`should return ${root} for ${n}`, () => {
      expect(isqrt(n)).toBe(root);
    });
  }

  it('should return the root whose successor squares past the modulus', () => {
    const root = isqrt(FIELD_MODULUS);

    expect(root).toBe(228988810152649578064853576960394133503n);
    expect(root * root <= FIELD_MODULUS).toBe(true);
    expect((root + 1n) * (root + 1n) > FIELD_MODULUS).toBe(true);
  });

  it('should throw on a negative argument', () => {
    expect(() => isqrt(-1n)).toThrow(new RangeError('isqrt: -1 is negative'));
  });
});

describe('nthRoot', () => {
  for (const [n, root] of ROOTS) {
    it(`should return ${root} for the square root of ${n}`, () => {
      expect(nthRoot(n, 2n)).toBe(root);
    });
  }

  for (const [n, degree, root] of [
    [0n, 3n, 0n],
    [1n, 255n, 1n],
    [7n, 1n, 7n],
    [26n, 3n, 2n],
    [27n, 3n, 3n],
    [255n, 8n, 1n],
    [256n, 8n, 2n],
    [MAX_UINT256, 1n, MAX_UINT256],
    [MAX_UINT256, 255n, 2n],
    [MAX_UINT256, 256n, 1n],
  ]) {
    it(`should return ${root} for the root of degree ${degree} of ${n}`, () => {
      expect(nthRoot(n, degree)).toBe(root);
    });
  }

  it('should throw on a negative argument and on a degree of 0', () => {
    expect(() => nthRoot(-1n, 2n)).toThrow(
      new RangeError('nthRoot: no root of degree 2 of -1'),
    );
    expect(() => nthRoot(4n, 0n)).toThrow(
      new RangeError('nthRoot: no root of degree 0 of 4'),
    );
  });
});
