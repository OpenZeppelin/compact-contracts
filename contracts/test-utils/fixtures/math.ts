/**
 * Bigint references for the math specs: the field modulus and the integer square
 * root.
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
