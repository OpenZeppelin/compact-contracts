import type { WitnessContext } from '@midnight-ntwrk/compact-runtime';
import { describe, expect, it } from 'vitest';
import type { Ledger } from '../../../../artifacts/math/test/mocks/MockUint128/contract/index.js';
import {
  isqrt,
  splitHalves,
  Uint128PrivateState,
  Uint128Witnesses,
} from './Uint128Witnesses.js';

const M64 = 1n << 64n;
const MAX64 = M64 - 1n;
const MAX = (1n << 128n) - 1n;

/** A fabricated context carrying only the private state. */
const makeContext = (
  privateState: Uint128PrivateState,
): WitnessContext<Ledger, Uint128PrivateState> =>
  ({ privateState }) as WitnessContext<Ledger, Uint128PrivateState>;

describe('splitHalves', () => {
  const CASES: readonly (readonly [bigint, bigint, bigint])[] = [
    [0n, 0n, 0n],
    [1n, 1n, 0n],
    [MAX64, MAX64, 0n],
    [M64, 0n, 1n],
    [M64 + 5n, 5n, 1n],
    [1n << 127n, 0n, 1n << 63n],
    [MAX, MAX64, MAX64],
  ];

  for (const [x, lo, hi] of CASES) {
    it(`should split ${x} into ${lo} and ${hi}`, () => {
      expect(splitHalves(x)).toStrictEqual({ lo, hi });
    });
  }

  it('should recombine as hi * 2^64 + lo', () => {
    for (const x of [0n, 1n, M64 - 1n, M64, M64 + 1n, MAX - 1n, MAX]) {
      const { lo, hi } = splitHalves(x);
      expect(hi * M64 + lo).toBe(x);
    }
  });
});

describe('isqrt', () => {
  const CASES: readonly (readonly [bigint, bigint])[] = [
    [0n, 0n],
    [1n, 1n],
    [2n, 1n],
    [3n, 1n],
    [4n, 2n],
    [99n, 9n],
    [100n, 10n],
    [MAX64 * MAX64 - 1n, MAX64 - 1n],
    [MAX64 * MAX64, MAX64],
    [MAX, MAX64],
  ];

  for (const [n, root] of CASES) {
    it(`should return ${root} for ${n}`, () => {
      expect(isqrt(n)).toBe(root);
    });
  }

  it('should bracket every result as root^2 <= n < (root + 1)^2', () => {
    for (let n = 0n; n < 4_096n; n++) {
      const root = isqrt(n);
      expect(root * root <= n).toBe(true);
      expect((root + 1n) * (root + 1n) > n).toBe(true);
    }
  });

  it('should throw for a negative radicand', () => {
    expect(() => isqrt(-1n)).toThrowError('isqrt: negative radicand -1');
  });
});

describe('Uint128PrivateState', () => {
  it('should force no witness when honest', () => {
    expect(Uint128PrivateState.honest()).toStrictEqual({});
  });

  it('should copy the forced halves', () => {
    const halves = { lo: 5n, hi: 1n };
    const state = Uint128PrivateState.withHalves(halves);

    halves.lo = 9n;
    expect(state).toStrictEqual({ halves: { lo: 5n, hi: 1n } });
  });

  it('should copy the forced pair', () => {
    const pair = { quotient: 2n, remainder: 1n };
    const state = Uint128PrivateState.withDivRem(pair);

    pair.quotient = 9n;
    expect(state).toStrictEqual({ divRem: { quotient: 2n, remainder: 1n } });
  });

  it('should store the forced root', () => {
    expect(Uint128PrivateState.withSqrt(3n)).toStrictEqual({ sqrt: 3n });
  });

  // The circuit rejects an out-of-range value, these helpers do not.
  it('should accept values outside the witness types', () => {
    expect(Uint128PrivateState.withHalves({ lo: M64, hi: 0n }).halves?.lo).toBe(
      M64,
    );
    expect(
      Uint128PrivateState.withDivRem({ quotient: 1n << 128n, remainder: 0n })
        .divRem?.quotient,
    ).toBe(1n << 128n);
    expect(Uint128PrivateState.withSqrt(M64).sqrt).toBe(M64);
  });
});

describe('Uint128Witnesses', () => {
  const witnesses = Uint128Witnesses();

  describe('wit_Uint128Halves', () => {
    it('should return the halves', () => {
      const state = Uint128PrivateState.honest();

      expect(witnesses.wit_Uint128Halves(makeContext(state), M64 + 5n)).toEqual(
        [state, { lo: 5n, hi: 1n }],
      );
    });

    it('should return the forced halves whatever the argument', () => {
      const state = Uint128PrivateState.withHalves({ lo: 7n, hi: 7n });

      expect(witnesses.wit_Uint128Halves(makeContext(state), M64 + 5n)).toEqual(
        [state, { lo: 7n, hi: 7n }],
      );
    });

    it('should return a copy of the forced halves', () => {
      const state = Uint128PrivateState.withHalves({ lo: 7n, hi: 7n });
      const [, halves] = witnesses.wit_Uint128Halves(makeContext(state), 0n);

      halves.lo = 0n;
      expect(state.halves).toStrictEqual({ lo: 7n, hi: 7n });
    });
  });

  describe('wit_Uint128DivRem', () => {
    it('should return the quotient and remainder', () => {
      const state = Uint128PrivateState.honest();

      expect(witnesses.wit_Uint128DivRem(makeContext(state), MAX, M64)).toEqual(
        [state, { quotient: MAX64, remainder: MAX64 }],
      );
    });

    it('should return zeros rather than throw for a zero divisor', () => {
      const [, pair] = witnesses.wit_Uint128DivRem(
        makeContext(Uint128PrivateState.honest()),
        7n,
        0n,
      );

      expect(pair).toStrictEqual({ quotient: 0n, remainder: 0n });
    });

    it('should return the forced pair whatever the arguments', () => {
      const state = Uint128PrivateState.withDivRem({
        quotient: 5n,
        remainder: 5n,
      });

      expect(witnesses.wit_Uint128DivRem(makeContext(state), 7n, 3n)).toEqual([
        state,
        { quotient: 5n, remainder: 5n },
      ]);
    });

    it('should return a copy of the forced pair', () => {
      const state = Uint128PrivateState.withDivRem({
        quotient: 5n,
        remainder: 5n,
      });
      const [, pair] = witnesses.wit_Uint128DivRem(makeContext(state), 7n, 3n);

      pair.quotient = 0n;
      expect(state.divRem).toStrictEqual({ quotient: 5n, remainder: 5n });
    });
  });

  describe('wit_Uint128Sqrt', () => {
    it('should return the integer square root', () => {
      const state = Uint128PrivateState.honest();

      expect(witnesses.wit_Uint128Sqrt(makeContext(state), MAX)).toEqual([
        state,
        MAX64,
      ]);
    });

    it('should return the forced root whatever the argument', () => {
      const state = Uint128PrivateState.withSqrt(9n);

      expect(witnesses.wit_Uint128Sqrt(makeContext(state), 10n)).toEqual([
        state,
        9n,
      ]);
    });
  });

  it('should return the private state by reference', () => {
    const state = Uint128PrivateState.honest();
    const context = makeContext(state);

    expect(witnesses.wit_Uint128Halves(context, 1n)[0]).toBe(state);
    expect(witnesses.wit_Uint128DivRem(context, 7n, 3n)[0]).toBe(state);
    expect(witnesses.wit_Uint128Sqrt(context, 10n)[0]).toBe(state);
  });
});

describe('Uint128Witnesses factory', () => {
  it('should return a fresh witnesses object on each call', () => {
    expect(Uint128Witnesses()).not.toBe(Uint128Witnesses());
  });

  it('should produce witnesses with identical behaviour', () => {
    const a = Uint128Witnesses();
    const b = Uint128Witnesses();
    const context = makeContext(Uint128PrivateState.honest());

    expect(a.wit_Uint128Halves(context, MAX)).toEqual(
      b.wit_Uint128Halves(context, MAX),
    );
    expect(a.wit_Uint128DivRem(context, 7n, 3n)).toEqual(
      b.wit_Uint128DivRem(context, 7n, 3n),
    );
    expect(a.wit_Uint128Sqrt(context, 10n)).toEqual(
      b.wit_Uint128Sqrt(context, 10n),
    );
  });
});
