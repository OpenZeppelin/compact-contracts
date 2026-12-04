// TEST-ONLY WITNESS. NOT FOR PRODUCTION USE.
// Drives the Uint64 module in off-chain tests.

import type { WitnessContext } from '@midnight-ntwrk/compact-runtime';

/** `Uint64.DivRem` as the bindings pass it. */
export type DivRem = {
  quotient: bigint;
  remainder: bigint;
};

/**
 * @description Interface defining the witness methods for Uint64 operations.
 * @template L - The ledger type.
 * @template P - The private state type.
 */
export interface IUint64Witnesses<L, P> {
  /**
   * Returns the integer quotient and remainder of `a / b`.
   * @param context - The witness context containing the private state.
   * @param a - The dividend.
   * @param b - The divisor.
   * @returns A tuple of the private state and the quotient and remainder.
   */
  wit_Uint64DivRem(
    context: WitnessContext<L, P>,
    a: bigint,
    b: bigint,
  ): [P, DivRem];

  /**
   * Returns the floor of the square root of `n`.
   * @param context - The witness context containing the private state.
   * @param n - The radicand.
   * @returns A tuple of the private state and the root.
   */
  wit_Uint64Sqrt(context: WitnessContext<L, P>, n: bigint): [P, bigint];
}

/**
 * @description The private state of a Uint64 caller. Each field, when set,
 * is what the matching witness returns in place of the value it computes,
 * so a spec can make the witness lie and check that the circuit rejects it.
 */
export type Uint64PrivateState = {
  /** @description Returned by `wit_Uint64DivRem` instead of the computed pair. */
  divRem?: DivRem;
  /** @description Returned by `wit_Uint64Sqrt` instead of the computed root. */
  sqrt?: bigint;
};

/**
 * @description Utility object for managing the private state of a Uint64 caller.
 */
export const Uint64PrivateState = {
  /**
   * @description A state whose witnesses compute their answers.
   * @returns A fresh honest Uint64PrivateState instance.
   */
  honest: (): Uint64PrivateState => ({}),

  /**
   * @description A state whose `wit_Uint64DivRem` returns `divRem` whatever
   * its arguments. Accepts any pair: the circuit is what rejects it.
   *
   * @param divRem - The quotient and remainder to return.
   * @returns A fresh Uint64PrivateState instance with a copy of the pair.
   */
  withDivRem: (divRem: DivRem): Uint64PrivateState => ({
    divRem: { quotient: divRem.quotient, remainder: divRem.remainder },
  }),

  /**
   * @description A state whose `wit_Uint64Sqrt` returns `sqrt` whatever its
   * argument. Accepts any value: the circuit is what rejects it.
   *
   * @param sqrt - The root to return.
   * @returns A fresh Uint64PrivateState instance.
   */
  withSqrt: (sqrt: bigint): Uint64PrivateState => ({ sqrt }),
};

/**
 * @description The floor of the square root of `n`: the largest `r` with
 * `r * r <= n`. Newton's method from a power of two above the root, which
 * descends monotonically and stops at the floor.
 *
 * @param n - The radicand, non-negative.
 * @returns The integer square root.
 */
export const isqrt = (n: bigint): bigint => {
  if (n < 0n) {
    throw new RangeError(`isqrt: negative radicand ${n}`);
  }
  if (n < 2n) {
    return n;
  }
  // 2^ceil(bits / 2) >= sqrt(n) since n < 2^bits.
  let x = 1n << BigInt((n.toString(2).length + 1) >> 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) {
      return x;
    }
    x = y;
  }
};

/**
 * @description Factory function creating witness implementations for Uint64 operations.
 * @returns An object implementing the Witnesses interface for Uint64PrivateState.
 */
export const Uint64Witnesses = <L>(): IUint64Witnesses<
  L,
  Uint64PrivateState
> => ({
  wit_Uint64DivRem(
    context: WitnessContext<L, Uint64PrivateState>,
    a: bigint,
    b: bigint,
  ): [Uint64PrivateState, DivRem] {
    const { privateState } = context;
    const forced = privateState.divRem;
    if (forced !== undefined) {
      return [
        privateState,
        { quotient: forced.quotient, remainder: forced.remainder },
      ];
    }
    // The circuit rejects a zero divisor before it calls the witness. The
    // zeros keep a direct call from throwing where the circuit would assert.
    if (b === 0n) {
      return [privateState, { quotient: 0n, remainder: 0n }];
    }
    return [privateState, { quotient: a / b, remainder: a % b }];
  },

  wit_Uint64Sqrt(
    context: WitnessContext<L, Uint64PrivateState>,
    n: bigint,
  ): [Uint64PrivateState, bigint] {
    const { privateState } = context;
    const forced = privateState.sqrt;
    if (forced !== undefined) {
      return [privateState, forced];
    }
    return [privateState, isqrt(n)];
  },
});
