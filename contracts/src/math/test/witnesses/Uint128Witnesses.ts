// TEST-ONLY WITNESS. NOT FOR PRODUCTION USE.
// Drives the Uint128 module in off-chain tests.

import type { WitnessContext } from '@midnight-ntwrk/compact-runtime';

/** `Uint128.Halves` as the bindings pass it. */
export type Halves = {
  lo: bigint;
  hi: bigint;
};

/** `Uint128.DivRem` as the bindings pass it. */
export type DivRem = {
  quotient: bigint;
  remainder: bigint;
};

const MASK_64 = (1n << 64n) - 1n;

/**
 * @description Interface defining the witness methods for Uint128 operations.
 * @template L - The ledger type.
 * @template P - The private state type.
 */
export interface IUint128Witnesses<L, P> {
  /**
   * Returns the low and high 64 bits of `x`.
   * @param context - The witness context containing the private state.
   * @param x - The value to split.
   * @returns A tuple of the private state and the two halves.
   */
  wit_Uint128Halves(context: WitnessContext<L, P>, x: bigint): [P, Halves];

  /**
   * Returns the integer quotient and remainder of `a / b`.
   * @param context - The witness context containing the private state.
   * @param a - The dividend.
   * @param b - The divisor.
   * @returns A tuple of the private state and the quotient and remainder.
   */
  wit_Uint128DivRem(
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
  wit_Uint128Sqrt(context: WitnessContext<L, P>, n: bigint): [P, bigint];
}

/**
 * @description The private state of a Uint128 caller. Each field, when set,
 * is what the matching witness returns in place of the value it computes,
 * so a spec can make the witness lie and check that the circuit rejects it.
 */
export type Uint128PrivateState = {
  /** @description Returned by `wit_Uint128Halves` instead of the computed halves. */
  halves?: Halves;
  /** @description Returned by `wit_Uint128DivRem` instead of the computed pair. */
  divRem?: DivRem;
  /** @description Returned by `wit_Uint128Sqrt` instead of the computed root. */
  sqrt?: bigint;
};

/**
 * @description Utility object for managing the private state of a Uint128 caller.
 */
export const Uint128PrivateState = {
  /**
   * @description A state whose witnesses compute their answers.
   * @returns A fresh honest Uint128PrivateState instance.
   */
  honest: (): Uint128PrivateState => ({}),

  /**
   * @description A state whose `wit_Uint128Halves` returns `halves` whatever
   * its argument. Accepts any pair: the circuit is what rejects it.
   *
   * @param halves - The halves to return.
   * @returns A fresh Uint128PrivateState instance with a copy of the pair.
   */
  withHalves: (halves: Halves): Uint128PrivateState => ({
    halves: { lo: halves.lo, hi: halves.hi },
  }),

  /**
   * @description A state whose `wit_Uint128DivRem` returns `divRem` whatever
   * its arguments. Accepts any pair: the circuit is what rejects it.
   *
   * @param divRem - The quotient and remainder to return.
   * @returns A fresh Uint128PrivateState instance with a copy of the pair.
   */
  withDivRem: (divRem: DivRem): Uint128PrivateState => ({
    divRem: { quotient: divRem.quotient, remainder: divRem.remainder },
  }),

  /**
   * @description A state whose `wit_Uint128Sqrt` returns `sqrt` whatever its
   * argument. Accepts any value: the circuit is what rejects it.
   *
   * @param sqrt - The root to return.
   * @returns A fresh Uint128PrivateState instance.
   */
  withSqrt: (sqrt: bigint): Uint128PrivateState => ({ sqrt }),
};

/**
 * @description The low and high 64 bits of `x`: `x == hi * 2^64 + lo`.
 *
 * @param x - The value to split, non-negative.
 * @returns The two halves.
 */
export const splitHalves = (x: bigint): Halves => ({
  lo: x & MASK_64,
  hi: x >> 64n,
});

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
 * @description Factory function creating witness implementations for Uint128 operations.
 * @returns An object implementing the Witnesses interface for Uint128PrivateState.
 */
export const Uint128Witnesses = <L>(): IUint128Witnesses<
  L,
  Uint128PrivateState
> => ({
  wit_Uint128Halves(
    context: WitnessContext<L, Uint128PrivateState>,
    x: bigint,
  ): [Uint128PrivateState, Halves] {
    const { privateState } = context;
    const forced = privateState.halves;
    if (forced !== undefined) {
      return [privateState, { lo: forced.lo, hi: forced.hi }];
    }
    return [privateState, splitHalves(x)];
  },

  wit_Uint128DivRem(
    context: WitnessContext<L, Uint128PrivateState>,
    a: bigint,
    b: bigint,
  ): [Uint128PrivateState, DivRem] {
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

  wit_Uint128Sqrt(
    context: WitnessContext<L, Uint128PrivateState>,
    n: bigint,
  ): [Uint128PrivateState, bigint] {
    const { privateState } = context;
    const forced = privateState.sqrt;
    if (forced !== undefined) {
      return [privateState, forced];
    }
    return [privateState, isqrt(n)];
  },
});
