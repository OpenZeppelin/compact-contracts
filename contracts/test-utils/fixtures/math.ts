/**
 * Bigint references for the math specs: the field modulus and integer roots.
 *
 * Written out here, not read from the runtime, so a spec compares a circuit
 * against a value the circuit did not produce.
 */

/** The modulus of Compact's `Field`: `Field` arithmetic wraps at this value. */
export const FIELD_MODULUS =
  0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;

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
 * The floor of the `degree`-th root of `n`.
 *
 * @throws {RangeError} When `n` is negative or `degree` is below 1.
 */
export function nthRoot(n: bigint, degree: bigint): bigint {
  if (n < 0n || degree < 1n) {
    throw new RangeError(`nthRoot: no root of degree ${degree} of ${n}`);
  }
  // `n < 2^length`, so the root is below `2^(length / degree + 1)`.
  let low = 0n;
  let above = 1n << (BigInt(n.toString(2).length) / degree + 1n);
  while (above - low > 1n) {
    const mid = (low + above) / 2n;
    if (mid ** degree <= n) {
      low = mid;
    } else {
      above = mid;
    }
  }
  return low;
}
