/**
 * Bigint references for the math specs.
 *
 * Written out here, not read from the runtime, so a spec compares a circuit
 * against a value the circuit did not produce.
 */

/** The modulus of Compact's `Field`: `Field` arithmetic wraps at this value. */
export const FIELD_MODULUS =
  0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
