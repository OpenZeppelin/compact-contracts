import {
  MAX_FIELD,
  FIELD_MODULUS as RUNTIME_FIELD_MODULUS,
} from '@midnight-ntwrk/compact-runtime';
import { describe, expect, it } from 'vitest';
import {
  FIELD_MODULUS,
  fromUint256,
  isqrt,
  toBytes32BE,
  toBytes32LE,
  toUint256,
} from '../math.js';

const LIMB_MODULUS = 1n << 128n;
const MAX_LIMB = LIMB_MODULUS - 1n;
const UINT256_MODULUS = 1n << 256n;
const MAX_UINT256 = UINT256_MODULUS - 1n;

/** `[n, low, high]`. */
const LIMBS: readonly (readonly [bigint, bigint, bigint])[] = [
  [0n, 0n, 0n],
  [1n, 1n, 0n],
  [MAX_LIMB, MAX_LIMB, 0n],
  [LIMB_MODULUS, 0n, 1n],
  [LIMB_MODULUS + 5n, 5n, 1n],
  [(3n << 128n) + 7n, 7n, 3n],
  [MAX_UINT256 - 1n, MAX_LIMB - 1n, MAX_LIMB],
  [MAX_UINT256, MAX_LIMB, MAX_LIMB],
];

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

describe('toUint256', () => {
  for (const [n, low, high] of LIMBS) {
    it(`should split ${n} into low ${low} and high ${high}`, () => {
      expect(toUint256(n)).toStrictEqual({ low, high });
    });
  }

  it('should throw on a negative argument', () => {
    expect(() => toUint256(-1n)).toThrow(
      new RangeError('toUint256: -1 is outside [0, 2^256)'),
    );
  });

  it('should throw on 2^256', () => {
    expect(() => toUint256(UINT256_MODULUS)).toThrow(
      new RangeError(`toUint256: ${UINT256_MODULUS} is outside [0, 2^256)`),
    );
  });
});

describe('fromUint256', () => {
  for (const [n, low, high] of LIMBS) {
    it(`should join low ${low} and high ${high} into ${n}`, () => {
      expect(fromUint256({ low, high })).toBe(n);
    });
  }

  it('should throw on a negative limb', () => {
    expect(() => fromUint256({ low: -1n, high: 0n })).toThrow(
      new RangeError('fromUint256: limb -1 is outside [0, 2^128)'),
    );
    expect(() => fromUint256({ low: 0n, high: -1n })).toThrow(
      new RangeError('fromUint256: limb -1 is outside [0, 2^128)'),
    );
  });

  it('should throw on a limb of 2^128', () => {
    const message = `fromUint256: limb ${LIMB_MODULUS} is outside [0, 2^128)`;

    expect(() => fromUint256({ low: LIMB_MODULUS, high: 0n })).toThrow(
      new RangeError(message),
    );
    expect(() => fromUint256({ low: 0n, high: LIMB_MODULUS })).toThrow(
      new RangeError(message),
    );
  });
});

describe('toBytes32LE', () => {
  it('should encode 0 as 32 zero bytes', () => {
    expect(toBytes32LE(0n)).toStrictEqual(new Uint8Array(32));
  });

  it('should encode 2^256 - 1 as 32 bytes of 0xff', () => {
    expect(toBytes32LE(MAX_UINT256)).toStrictEqual(
      new Uint8Array(32).fill(0xff),
    );
  });

  it('should put the least significant byte first', () => {
    const value =
      0x201f1e1d1c1b1a191817161514131211100f0e0d0c0b0a090807060504030201n;

    expect(toBytes32LE(value)).toStrictEqual(
      Uint8Array.from({ length: 32 }, (_, i) => i + 1),
    );
  });

  for (const index of [0, 15, 16, 31]) {
    it(`should write 256^${index} to byte ${index} alone`, () => {
      const expected = new Uint8Array(32);
      expected[index] = 1;

      expect(toBytes32LE(256n ** BigInt(index))).toStrictEqual(expected);
    });
  }

  it('should throw on a negative argument', () => {
    expect(() => toBytes32LE(-1n)).toThrow(
      new RangeError('toBytes32LE: -1 is outside [0, 2^256)'),
    );
  });

  it('should throw on 2^256', () => {
    expect(() => toBytes32LE(UINT256_MODULUS)).toThrow(
      new RangeError(`toBytes32LE: ${UINT256_MODULUS} is outside [0, 2^256)`),
    );
  });
});

describe('toBytes32BE', () => {
  it('should encode 0 as 32 zero bytes', () => {
    expect(toBytes32BE(0n)).toStrictEqual(new Uint8Array(32));
  });

  it('should encode 2^256 - 1 as 32 bytes of 0xff', () => {
    expect(toBytes32BE(MAX_UINT256)).toStrictEqual(
      new Uint8Array(32).fill(0xff),
    );
  });

  it('should put the most significant byte first', () => {
    const value =
      0x0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20n;

    expect(toBytes32BE(value)).toStrictEqual(
      Uint8Array.from({ length: 32 }, (_, i) => i + 1),
    );
  });

  for (const index of [0, 15, 16, 31]) {
    it(`should write 256^${index} to byte ${31 - index} alone`, () => {
      const expected = new Uint8Array(32);
      expected[31 - index] = 1;

      expect(toBytes32BE(256n ** BigInt(index))).toStrictEqual(expected);
    });
  }

  it('should throw on a negative argument', () => {
    expect(() => toBytes32BE(-1n)).toThrow(
      new RangeError('toBytes32BE: -1 is outside [0, 2^256)'),
    );
  });

  it('should throw on 2^256', () => {
    expect(() => toBytes32BE(UINT256_MODULUS)).toThrow(
      new RangeError(`toBytes32BE: ${UINT256_MODULUS} is outside [0, 2^256)`),
    );
  });
});
