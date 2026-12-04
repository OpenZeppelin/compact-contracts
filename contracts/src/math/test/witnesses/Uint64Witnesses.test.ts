import type { WitnessContext } from '@midnight-ntwrk/compact-runtime';
import { describe, expect, it } from 'vitest';
import type { Ledger } from '../../../../artifacts/math/test/mocks/MockUint64/contract/index.js';
import {
  isqrt,
  Uint64PrivateState,
  Uint64Witnesses,
} from './Uint64Witnesses.js';

const MAX = (1n << 64n) - 1n;
const ROOT_MAX = (1n << 32n) - 1n;

/** A fabricated context carrying only the private state. */
const makeContext = (
  privateState: Uint64PrivateState,
): WitnessContext<Ledger, Uint64PrivateState> =>
  ({ privateState }) as WitnessContext<Ledger, Uint64PrivateState>;

describe('isqrt', () => {
  const CASES: readonly (readonly [bigint, bigint])[] = [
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
    [ROOT_MAX * ROOT_MAX - 1n, ROOT_MAX - 1n],
    [ROOT_MAX * ROOT_MAX, ROOT_MAX],
    [MAX, ROOT_MAX],
    [1n << 64n, 1n << 32n],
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

describe('Uint64PrivateState', () => {
  describe('honest', () => {
    it('should force neither witness', () => {
      expect(Uint64PrivateState.honest()).toStrictEqual({});
    });
  });

  describe('withDivRem', () => {
    it('should store the pair', () => {
      expect(
        Uint64PrivateState.withDivRem({ quotient: 2n, remainder: 1n }),
      ).toStrictEqual({ divRem: { quotient: 2n, remainder: 1n } });
    });

    it('should copy the pair', () => {
      const pair = { quotient: 2n, remainder: 1n };
      const state = Uint64PrivateState.withDivRem(pair);

      pair.quotient = 9n;
      expect(state.divRem).toStrictEqual({ quotient: 2n, remainder: 1n });
    });

    // The circuit rejects an out-of-range pair, this helper does not.
    it('should accept a pair outside Uint<64>', () => {
      const state = Uint64PrivateState.withDivRem({
        quotient: 1n << 64n,
        remainder: 0n,
      });

      expect(state.divRem?.quotient).toBe(1n << 64n);
    });
  });

  describe('withSqrt', () => {
    it('should store the root', () => {
      expect(Uint64PrivateState.withSqrt(3n)).toStrictEqual({ sqrt: 3n });
    });

    it('should accept a root outside Uint<32>', () => {
      expect(Uint64PrivateState.withSqrt(1n << 32n)).toStrictEqual({
        sqrt: 1n << 32n,
      });
    });
  });
});

describe('Uint64Witnesses', () => {
  const witnesses = Uint64Witnesses();

  describe('wit_Uint64DivRem', () => {
    it('should return the quotient and remainder', () => {
      const state = Uint64PrivateState.honest();

      expect(witnesses.wit_Uint64DivRem(makeContext(state), 7n, 3n)).toEqual([
        state,
        { quotient: 2n, remainder: 1n },
      ]);
    });

    it('should return MAX and 0 for MAX / 1', () => {
      const [, pair] = witnesses.wit_Uint64DivRem(
        makeContext(Uint64PrivateState.honest()),
        MAX,
        1n,
      );

      expect(pair).toStrictEqual({ quotient: MAX, remainder: 0n });
    });

    it('should return 0 and a for a < b', () => {
      const [, pair] = witnesses.wit_Uint64DivRem(
        makeContext(Uint64PrivateState.honest()),
        3n,
        7n,
      );

      expect(pair).toStrictEqual({ quotient: 0n, remainder: 3n });
    });

    it('should return zeros rather than throw for a zero divisor', () => {
      const [, pair] = witnesses.wit_Uint64DivRem(
        makeContext(Uint64PrivateState.honest()),
        7n,
        0n,
      );

      expect(pair).toStrictEqual({ quotient: 0n, remainder: 0n });
    });

    it('should return the forced pair whatever the arguments', () => {
      const state = Uint64PrivateState.withDivRem({
        quotient: 5n,
        remainder: 5n,
      });

      expect(witnesses.wit_Uint64DivRem(makeContext(state), 7n, 3n)).toEqual([
        state,
        { quotient: 5n, remainder: 5n },
      ]);
    });

    it('should return a copy of the forced pair', () => {
      const state = Uint64PrivateState.withDivRem({
        quotient: 5n,
        remainder: 5n,
      });
      const [, pair] = witnesses.wit_Uint64DivRem(makeContext(state), 7n, 3n);

      pair.quotient = 0n;
      expect(state.divRem).toStrictEqual({ quotient: 5n, remainder: 5n });
    });

    it('should return the private state by reference', () => {
      const state = Uint64PrivateState.honest();
      const [returned] = witnesses.wit_Uint64DivRem(makeContext(state), 7n, 3n);

      expect(returned).toBe(state);
    });
  });

  describe('wit_Uint64Sqrt', () => {
    it('should return the integer square root', () => {
      const state = Uint64PrivateState.honest();

      expect(witnesses.wit_Uint64Sqrt(makeContext(state), 10n)).toEqual([
        state,
        3n,
      ]);
    });

    it('should return 2^32 - 1 for MAX', () => {
      const [, root] = witnesses.wit_Uint64Sqrt(
        makeContext(Uint64PrivateState.honest()),
        MAX,
      );

      expect(root).toBe(ROOT_MAX);
    });

    it('should return the forced root whatever the argument', () => {
      const state = Uint64PrivateState.withSqrt(9n);

      expect(witnesses.wit_Uint64Sqrt(makeContext(state), 10n)).toEqual([
        state,
        9n,
      ]);
    });

    it('should return the private state by reference', () => {
      const state = Uint64PrivateState.honest();
      const [returned] = witnesses.wit_Uint64Sqrt(makeContext(state), 10n);

      expect(returned).toBe(state);
    });
  });
});

describe('Uint64Witnesses factory', () => {
  it('should return a fresh witnesses object on each call', () => {
    expect(Uint64Witnesses()).not.toBe(Uint64Witnesses());
  });

  it('should produce witnesses with identical behaviour', () => {
    const a = Uint64Witnesses();
    const b = Uint64Witnesses();
    const context = makeContext(Uint64PrivateState.honest());

    expect(a.wit_Uint64DivRem(context, 7n, 3n)).toEqual(
      b.wit_Uint64DivRem(context, 7n, 3n),
    );
    expect(a.wit_Uint64Sqrt(context, 10n)).toEqual(
      b.wit_Uint64Sqrt(context, 10n),
    );
  });
});
