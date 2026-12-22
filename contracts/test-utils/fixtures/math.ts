/**
 * Bigint references for the math specs: the field modulus, the integer square
 * root, and the limb and byte forms of a 256-bit value.
 *
 * Written out here, not read from the runtime, so a spec compares a circuit
 * against a value the circuit did not produce.
 */

const LIMB_BITS = 128n;
const LIMB_MODULUS = 1n << LIMB_BITS;
const UINT256_MODULUS = 1n << 256n;

/** The modulus of Compact's `Field`: `Field` arithmetic wraps at this value. */
export const FIELD_MODULUS =
  0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;

/** `Uint256` as the bindings pass it: `high * 2^128 + low`. */
export type Uint256 = {
  low: bigint;
  high: bigint;
};

/**
 * The floor of the square root of `n`.
 *
 * @throws {RangeError} When `n` is negative.
 */
export function isqrt(n: bigint): bigint {
  if (n < 0n) {
    throw new RangeError(`isqrt: ${n} is negative`);
  }
  if (n < 2n) {
    return n;
  }
  // Newton's iteration from a power of two at or above the root.
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) {
      return x;
    }
    x = y;
  }
}

/**
 * `n` as the two limbs of a `Uint256`.
 *
 * @throws {RangeError} When `n` is outside `[0, 2^256)`.
 */
export function toUint256(n: bigint): Uint256 {
  assertUint256('toUint256', n);
  return { low: n % LIMB_MODULUS, high: n >> LIMB_BITS };
}

/**
 * The value of two limbs: `high * 2^128 + low`.
 *
 * @throws {RangeError} When a limb is outside `[0, 2^128)`.
 */
export function fromUint256({ low, high }: Uint256): bigint {
  for (const limb of [low, high]) {
    if (limb < 0n || limb >= LIMB_MODULUS) {
      throw new RangeError(`fromUint256: limb ${limb} is outside [0, 2^128)`);
    }
  }
  return high * LIMB_MODULUS + low;
}

/**
 * `n` as 32 little-endian bytes: byte 0 is the least significant.
 *
 * @throws {RangeError} When `n` is outside `[0, 2^256)`.
 */
export function toBytes32LE(n: bigint): Uint8Array {
  assertUint256('toBytes32LE', n);
  return Uint8Array.from({ length: 32 }, (_, i) =>
    Number((n >> BigInt(8 * i)) & 0xffn),
  );
}

/**
 * `n` as 32 big-endian bytes: byte 0 is the most significant.
 *
 * @throws {RangeError} When `n` is outside `[0, 2^256)`.
 */
export function toBytes32BE(n: bigint): Uint8Array {
  assertUint256('toBytes32BE', n);
  return Uint8Array.from({ length: 32 }, (_, i) =>
    Number((n >> BigInt(8 * (31 - i))) & 0xffn),
  );
}

function assertUint256(caller: string, n: bigint): void {
  if (n < 0n || n >= UINT256_MODULUS) {
    throw new RangeError(`${caller}: ${n} is outside [0, 2^256)`);
  }
}
