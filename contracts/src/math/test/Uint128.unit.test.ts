import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  expectRejection,
  rejectionIncludes,
} from '#test-utils/assertions/rejection.js';
import {
  circuitSurface,
  readContractInfo,
  type StructTypeInfo,
} from '#test-utils/compiler/contractInfo.js';
import { Uint128Simulator } from './simulators/Uint128Simulator.js';
import type { DivRem, Halves } from './witnesses/Uint128Witnesses.js';

const M = 1n << 128n;
const MAX = M - 1n;
const M64 = 1n << 64n;
const MAX64 = M64 - 1n;

/** The field modulus: the `Field` sums in `divRem` wrap at this value. */
const P =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n;

const ARTIFACT = 'math/test/mocks/MockUint128';

/** The bindings' type error for an argument of `2^128`, one past `Uint<128>`. */
const OUT_OF_RANGE = `expected value of type Uint<0..${M}> but received ${M}n`;

let uint128: Uint128Simulator;

/** `[x, lo, hi]`. */
const SPLITS: readonly (readonly [bigint, bigint, bigint])[] = [
  [0n, 0n, 0n],
  [1n, 1n, 0n],
  [MAX64, MAX64, 0n],
  [M64, 0n, 1n],
  [M64 + 5n, 5n, 1n],
  [1n << 127n, 0n, 1n << 63n],
  [MAX - 1n, MAX64 - 1n, MAX64],
  [MAX, MAX64, MAX64],
];

/** `[a, b, product]`, products that fit. */
const PRODUCTS: readonly (readonly [bigint, bigint, bigint])[] = [
  [0n, 0n, 0n],
  [0n, MAX, 0n],
  [MAX, 0n, 0n],
  [1n, MAX, MAX],
  [MAX, 1n, MAX],
  [3n, 5n, 15n],
  [MAX64, MAX64, MAX64 * MAX64],
  [M64, MAX64, M64 * MAX64],
  [MAX64, M64, M64 * MAX64],
  [1n << 127n, 1n, 1n << 127n],
  [(1n << 127n) - 1n, 2n, M - 2n],
  [1n << 96n, (1n << 32n) - 1n, (1n << 96n) * ((1n << 32n) - 1n)],
];

/** `[a, b, bits]`, products that overflow, and the cast that catches them. */
const OVERFLOWS: readonly (readonly [bigint, bigint, bigint])[] = [
  [M64, M64, 64n],
  [1n << 127n, 2n, 128n],
  [2n, 1n << 127n, 64n],
  [MAX, 2n, 128n],
  [2n, MAX, 64n],
  [MAX, MAX, 64n],
  [M64 + 1n, M64, 64n],
  [1n << 96n, 1n << 32n, 128n],
  // The only case whose high half is non-zero and passes the first cast.
  [MAX64, (1n << 65n) - 1n, 128n],
];

/** `[a, b, quotient, remainder]`. */
const DIVISIONS: readonly (readonly [bigint, bigint, bigint, bigint])[] = [
  [0n, 1n, 0n, 0n],
  [1n, 1n, 1n, 0n],
  [6n, 3n, 2n, 0n],
  [7n, 3n, 2n, 1n],
  [3n, 7n, 0n, 3n],
  [M64 + 5n, M64, 1n, 5n],
  [0n, MAX, 0n, 0n],
  [MAX - 1n, MAX, 0n, MAX - 1n],
  [MAX, 1n, MAX, 0n],
  [MAX, 2n, (1n << 127n) - 1n, 1n],
  [MAX, 3n, MAX / 3n, 0n],
  [MAX, M64, MAX64, MAX64],
  [MAX, 1n << 127n, 1n, (1n << 127n) - 1n],
  [MAX, MAX, 1n, 0n],
  [1n << 127n, 1n << 63n, M64, 0n],
  [1n << 127n, 1n << 127n, 1n, 0n],
];

/** `[a, b, isMultiple]`. */
const MULTIPLES: readonly (readonly [bigint, bigint, boolean])[] = [
  [0n, 1n, true],
  [0n, MAX, true],
  [1n, 1n, true],
  [6n, 3n, true],
  [7n, 3n, false],
  [3n, 7n, false],
  [MAX, 1n, true],
  [MAX, MAX, true],
  // 2^128 - 1 = (2^64 - 1)(2^64 + 1) = 3 * 5 * 17 * 257 * 641 * 65537 * 274177 * 6700417 * 67280421310721.
  [MAX, 2n, false],
  [MAX, 3n, true],
  [MAX, 5n, true],
  [MAX, 7n, false],
  [MAX, 17n, true],
  [MAX, MAX64, true],
  [MAX, M64 + 1n, true],
  [1n << 127n, M64, true],
  [(1n << 127n) + 1n, 2n, false],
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
  [MAX64, (1n << 32n) - 1n],
  [M64, 1n << 32n],
  [(1n << 126n) - 1n, (1n << 63n) - 1n],
  [1n << 126n, 1n << 63n],
  [MAX64 * MAX64 - 1n, MAX64 - 1n],
  [MAX64 * MAX64, MAX64],
  [MAX64 * MAX64 + 1n, MAX64],
  [MAX, MAX64],
];

/** `[a, b, min, max]`. */
const EXTREMES: readonly (readonly [bigint, bigint, bigint, bigint])[] = [
  [0n, 0n, 0n, 0n],
  [0n, 1n, 0n, 1n],
  [1n, 0n, 0n, 1n],
  [7n, 7n, 7n, 7n],
  [3n, 7n, 3n, 7n],
  [7n, 3n, 3n, 7n],
  [MAX64, M64, MAX64, M64],
  [0n, MAX, 0n, MAX],
  [MAX, 0n, 0n, MAX],
  [MAX - 1n, MAX, MAX - 1n, MAX],
  [MAX, MAX, MAX, MAX],
];

beforeAll(async () => {
  uint128 = await Uint128Simulator.create();
});

describe('Uint128', () => {
  describe('halves', () => {
    for (const [x, lo, hi] of SPLITS) {
      it(`should split ${x} into ${lo} and ${hi}`, async () => {
        expect(await uint128.halves(x)).toStrictEqual({ lo, hi });
      });
    }

    it('should reject 2^128', async () => {
      await expectRejection(uint128.halves(M), OUT_OF_RANGE);
    });
  });

  describe('mulChecked', () => {
    for (const [a, b, product] of PRODUCTS) {
      it(`should return ${product} for ${a} * ${b}`, async () => {
        expect(await uint128.mulChecked(a, b)).toBe(product);
      });
    }

    for (const [a, b, bits] of OVERFLOWS) {
      it(`should fail on ${a} * ${b}`, async () => {
        await expectRejection(
          uint128.mulChecked(a, b),
          `cast from Field or Uint value to smaller Uint value failed: ${a * (bits === 64n ? b >> 64n : b)} is greater than ${(1n << bits) - 1n}`,
        );
      });
    }

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.mulChecked(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint128.mulChecked(1n, M), OUT_OF_RANGE);
    });
  });

  describe('divRem', () => {
    for (const [a, b, quotient, remainder] of DIVISIONS) {
      it(`should return ${quotient} remainder ${remainder} for ${a} / ${b}`, async () => {
        expect(await uint128.divRem(a, b)).toStrictEqual({
          quotient,
          remainder,
        });
      });
    }

    for (const a of [0n, 1n, MAX]) {
      it(`should fail on a zero divisor for ${a}`, async () => {
        await expectRejection(
          uint128.divRem(a, 0n),
          'Uint128: division by zero',
        );
      });
    }

    it('should reject 2^128 as the dividend', async () => {
      await expectRejection(uint128.divRem(M, 1n), OUT_OF_RANGE);
    });

    it('should reject 2^128 as the divisor', async () => {
      await expectRejection(uint128.divRem(1n, M), OUT_OF_RANGE);
    });
  });

  describe('div', () => {
    for (const [a, b, quotient] of DIVISIONS) {
      it(`should return ${quotient} for ${a} / ${b}`, async () => {
        expect(await uint128.div(a, b)).toBe(quotient);
      });
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(uint128.div(7n, 0n), 'Uint128: division by zero');
    });

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.div(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint128.div(1n, M), OUT_OF_RANGE);
    });
  });

  describe('rem', () => {
    for (const [a, b, , remainder] of DIVISIONS) {
      it(`should return ${remainder} for ${a} mod ${b}`, async () => {
        expect(await uint128.rem(a, b)).toBe(remainder);
      });
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(uint128.rem(7n, 0n), 'Uint128: division by zero');
    });

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.rem(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint128.rem(1n, M), OUT_OF_RANGE);
    });
  });

  describe('isMultiple', () => {
    for (const [a, b, expected] of MULTIPLES) {
      it(`should return ${expected} for ${a} and ${b}`, async () => {
        expect(await uint128.isMultiple(a, b)).toBe(expected);
      });
    }

    for (const a of [0n, 7n]) {
      it(`should fail on a zero divisor for ${a}`, async () => {
        await expectRejection(
          uint128.isMultiple(a, 0n),
          'Uint128: division by zero',
        );
      });
    }

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.isMultiple(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint128.isMultiple(1n, M), OUT_OF_RANGE);
    });
  });

  describe('sqrt', () => {
    for (const [n, root] of ROOTS) {
      it(`should return ${root} for ${n}`, async () => {
        expect(await uint128.sqrt(n)).toBe(root);
      });
    }

    it('should reject 2^128 as the radicand', async () => {
      await expectRejection(uint128.sqrt(M), OUT_OF_RANGE);
    });
  });

  describe('min', () => {
    for (const [a, b, min] of EXTREMES) {
      it(`should return ${min} for ${a} and ${b}`, async () => {
        expect(await uint128.min(a, b)).toBe(min);
      });
    }

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.min(M, 0n), OUT_OF_RANGE);
      await expectRejection(uint128.min(0n, M), OUT_OF_RANGE);
    });
  });

  describe('max', () => {
    for (const [a, b, , max] of EXTREMES) {
      it(`should return ${max} for ${a} and ${b}`, async () => {
        expect(await uint128.max(a, b)).toBe(max);
      });
    }

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(uint128.max(M, 0n), OUT_OF_RANGE);
      await expectRejection(uint128.max(0n, M), OUT_OF_RANGE);
    });
  });

  describe('pure re-exports', () => {
    for (const [a, b, min, max] of EXTREMES) {
      it(`should return ${min} and ${max} for ${a} and ${b}`, async () => {
        expect(await uint128.circuits.pure.Uint128_min(a, b)).toBe(min);
        expect(await uint128.circuits.pure.Uint128_max(a, b)).toBe(max);
      });
    }

    it('should reject 2^128 as an operand', async () => {
      await expectRejection(
        uint128.circuits.pure.Uint128_min(M, 0n),
        OUT_OF_RANGE,
      );
      await expectRejection(
        uint128.circuits.pure.Uint128_max(0n, M),
        OUT_OF_RANGE,
      );
    });
  });

  describe('surface', () => {
    const structOf = (circuit: string): StructTypeInfo | undefined =>
      readContractInfo(ARTIFACT).circuits.find(
        ({ name }) => name === circuit,
      )?.['result-type'] as StructTypeInfo | undefined;

    it('should expose halves(x): Halves { lo, hi }', () => {
      const halves = structOf('halves');

      expect(halves?.['type-name']).toBe('Struct');
      expect(halves?.name).toBe('Halves');
      expect(halves?.elements.map(({ name }) => name)).toStrictEqual([
        'lo',
        'hi',
      ]);
    });

    it('should expose divRem(a, b): DivRem { quotient, remainder }', () => {
      const divRem = structOf('divRem');

      expect(divRem?.['type-name']).toBe('Struct');
      expect(divRem?.name).toBe('DivRem');
      expect(divRem?.elements.map(({ name }) => name)).toStrictEqual([
        'quotient',
        'remainder',
      ]);
    });

    it('should keep the witness-backed wrappers impure and provable', () => {
      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual([
        { name: 'Uint128_max', pure: true, proof: true },
        { name: 'Uint128_min', pure: true, proof: true },
        { name: 'div', pure: false, proof: true },
        { name: 'divRem', pure: false, proof: true },
        { name: 'halves', pure: false, proof: true },
        { name: 'isMultiple', pure: false, proof: true },
        { name: 'max', pure: false, proof: true },
        { name: 'min', pure: false, proof: true },
        { name: 'mulChecked', pure: false, proof: true },
        { name: 'rem', pure: false, proof: true },
        { name: 'sqrt', pure: false, proof: true },
      ]);
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await uint128.divRem(7n, 3n);

      expect(await uint128.getPublicState()).toStrictEqual({});
    });
  });
});

// ---------------------------------------------------------------------------
// A wrong witness answer fails the call, and no answer other than the right
// one passes. The simulator's private state forces the answer, so every lie
// below is one a DApp could tell.
// ---------------------------------------------------------------------------

/** `[x, lie]`: halves the witness returns for `x`. */
type HalvesLie = readonly [bigint, Halves];

/** Pairs below `2^64` that do not recombine to `x`. */
const HALVES_LIES: readonly HalvesLie[] = [
  [0n, { lo: 1n, hi: 0n }],
  [0n, { lo: 0n, hi: 1n }],
  [M64 + 5n, { lo: 6n, hi: 1n }],
  [M64 + 5n, { lo: 5n, hi: 2n }],
  [M64 + 5n, { lo: 5n, hi: 0n }],
  [M64 + 5n, { lo: 1n, hi: 5n }],
  [M64 + 5n, { lo: 0n, hi: 0n }],
  [MAX, { lo: MAX64 - 1n, hi: MAX64 }],
  [MAX, { lo: MAX64, hi: MAX64 - 1n }],
];

describe('Uint128 witness: halves', () => {
  afterEach(async () => {
    await uint128.beHonest();
  });

  it('should accept the one pair that is right', async () => {
    await uint128.lieHalves({ lo: 5n, hi: 1n });

    expect(await uint128.halves(M64 + 5n)).toStrictEqual({ lo: 5n, hi: 1n });
  });

  for (const [x, lie] of HALVES_LIES) {
    it(`should reject ${lie.lo} and ${lie.hi} for ${x}`, async () => {
      await uint128.lieHalves(lie);

      await expectRejection(uint128.halves(x), 'Uint128: invalid halves');
    });
  }

  // `lo = x, hi = 0` recombines to `x` but does not fit a `Uint<64>`.
  it('should reject a low half outside Uint<64>', async () => {
    await uint128.lieHalves({ lo: M64 + 5n, hi: 0n });

    const error = await expectRejection(
      uint128.halves(M64 + 5n),
      'type error: wit_Uint128Halves return value',
    );
    expect(rejectionIncludes(error, `${M64 + 5n}n`)).toBe(true);
  });

  it('should reject a high half outside Uint<64>', async () => {
    await uint128.lieHalves({ lo: 5n, hi: M64 });

    const error = await expectRejection(
      uint128.halves(M64 + 5n),
      'type error: wit_Uint128Halves return value',
    );
    expect(rejectionIncludes(error, `${M64}n`)).toBe(true);
  });

  it('should fail mulChecked and divRem on a wrong split', async () => {
    await uint128.lieHalves({ lo: 6n, hi: 1n });

    await expectRejection(
      uint128.mulChecked(3n, M64 + 5n),
      'Uint128: invalid halves',
    );
    await expectRejection(
      uint128.divRem(MAX, M64 + 5n),
      'Uint128: invalid halves',
    );
  });
});

/** `[a, b, lie]`: a pair the witness returns for `a / b`. */
type DivRemLie = readonly [bigint, bigint, DivRem];

/** Pairs whose remainder is not below the divisor. */
const REMAINDER_LIES: readonly DivRemLie[] = [
  [7n, 3n, { quotient: 2n, remainder: 3n }],
  [7n, 3n, { quotient: 2n, remainder: 4n }],
  [7n, 3n, { quotient: 0n, remainder: 7n }],
  [7n, 3n, { quotient: 2n, remainder: MAX }],
  [0n, 5n, { quotient: 0n, remainder: 5n }],
  [MAX, 1n, { quotient: MAX - 1n, remainder: 1n }],
  [MAX, MAX, { quotient: 0n, remainder: MAX }],
  [MAX, M64, { quotient: MAX64, remainder: M64 }],
];

/** Pairs whose remainder is below the divisor but do not recombine to `a`. */
const QUOTIENT_LIES: readonly DivRemLie[] = [
  [7n, 3n, { quotient: 1n, remainder: 1n }],
  [7n, 3n, { quotient: 1n, remainder: 2n }],
  [7n, 3n, { quotient: 2n, remainder: 0n }],
  [7n, 3n, { quotient: 2n, remainder: 2n }],
  [7n, 3n, { quotient: 3n, remainder: 1n }],
  [7n, 3n, { quotient: MAX, remainder: 1n }],
  [0n, 5n, { quotient: 1n, remainder: 0n }],
  [MAX, 1n, { quotient: MAX - 1n, remainder: 0n }],
  [MAX, 2n, { quotient: 1n << 127n, remainder: 0n }],
  [MAX, M64, { quotient: MAX64 - 1n, remainder: MAX64 }],
  [MAX, M64, { quotient: M64, remainder: 0n }],
  [MAX, 1n << 127n, { quotient: 2n, remainder: 0n }],
  [MAX, MAX, { quotient: 2n, remainder: 0n }],
];

/**
 * The pair `(q, r)` with `r < b` whose `Field` sum `q * b + r` wraps to
 * `a`: `q * b + r == a + p`. It exists whenever `(a + p) / b` fits a
 * `Uint<128>`: for every divisor from about `0.9 * 2^127` upwards.
 */
const wrappedPair = (a: bigint, b: bigint): DivRem => {
  const remainder = (a + P) % b;
  return { quotient: (a + P - remainder) / b, remainder };
};

/** `[a, b]` with a wrapped pair that fits the witness type. */
const WRAPPED: readonly (readonly [bigint, bigint])[] = [
  [0n, MAX],
  [7n, MAX],
  [MAX, MAX],
  [0n, 1n << 127n],
  [MAX, (1n << 127n) + 1n],
  [1n << 100n, MAX - (1n << 60n)],
];

describe('Uint128 witness: divRem', () => {
  afterEach(async () => {
    await uint128.beHonest();
  });

  it('should accept the one pair that is right', async () => {
    await uint128.lieDivRem({ quotient: 2n, remainder: 1n });

    expect(await uint128.divRem(7n, 3n)).toStrictEqual({
      quotient: 2n,
      remainder: 1n,
    });
  });

  for (const [a, b, lie] of REMAINDER_LIES) {
    it(`should reject ${lie.quotient} remainder ${lie.remainder} for ${a} / ${b}`, async () => {
      await uint128.lieDivRem(lie);

      await expectRejection(uint128.divRem(a, b), 'Uint128: invalid remainder');
    });
  }

  for (const [a, b, lie] of QUOTIENT_LIES) {
    it(`should reject ${lie.quotient} remainder ${lie.remainder} for ${a} / ${b}`, async () => {
      await uint128.lieDivRem(lie);

      await expectRejection(uint128.divRem(a, b), 'Uint128: invalid quotient');
    });
  }

  for (const [a, b] of WRAPPED) {
    const lie = wrappedPair(a, b);

    it(`should reject the pair whose Field sum wraps to ${a} for divisor ${b}`, async () => {
      // The pair passes the witness type and the remainder check, and its
      // sum equals `a` modulo the field. Only the bound on `q * b_hi` rejects it.
      expect(lie.quotient < M).toBe(true);
      expect(lie.remainder < b).toBe(true);
      expect((lie.quotient * b + lie.remainder) % P).toBe(a % P);
      expect(lie).not.toStrictEqual({ quotient: a / b, remainder: a % b });
      await uint128.lieDivRem(lie);

      await expectRejection(uint128.divRem(a, b), 'Uint128: invalid quotient');
    });
  }

  it('should reject a quotient outside Uint<128>', async () => {
    await uint128.lieDivRem({ quotient: M, remainder: 1n });

    const error = await expectRejection(
      uint128.divRem(7n, 3n),
      'type error: wit_Uint128DivRem return value',
    );
    expect(rejectionIncludes(error, `${M}n`)).toBe(true);
  });

  it('should reject a remainder outside Uint<128>', async () => {
    await uint128.lieDivRem({ quotient: 2n, remainder: M });

    const error = await expectRejection(
      uint128.divRem(7n, 3n),
      'type error: wit_Uint128DivRem return value',
    );
    expect(rejectionIncludes(error, `${M}n`)).toBe(true);
  });

  it('should fail div, rem and isMultiple on the same lie', async () => {
    await uint128.lieDivRem({ quotient: 2n, remainder: 0n });

    await expectRejection(uint128.div(7n, 3n), 'Uint128: invalid quotient');
    await expectRejection(uint128.rem(7n, 3n), 'Uint128: invalid quotient');
    await expectRejection(
      uint128.isMultiple(7n, 3n),
      'Uint128: invalid quotient',
    );
  });

  it('should recover once the witness is honest again', async () => {
    await uint128.lieDivRem({ quotient: 0n, remainder: 0n });
    await expectRejection(uint128.divRem(7n, 3n), 'Uint128: invalid quotient');
    await uint128.beHonest();

    expect(await uint128.divRem(7n, 3n)).toStrictEqual({
      quotient: 2n,
      remainder: 1n,
    });
  });
});

/** `[n, lie]`: a root the witness returns for `n`. */
type SqrtLie = readonly [bigint, bigint];

/** Roots whose square exceeds the radicand. */
const OVERESTIMATES: readonly SqrtLie[] = [
  [0n, 1n],
  [3n, 2n],
  [10n, 4n],
  [10n, MAX64],
  [MAX64 * MAX64 - 1n, MAX64],
  [(1n << 126n) - 1n, 1n << 63n],
];

/** Roots whose successor's square does not exceed the radicand. */
const UNDERESTIMATES: readonly SqrtLie[] = [
  [1n, 0n],
  [4n, 1n],
  [10n, 0n],
  [10n, 2n],
  [M64, (1n << 32n) - 1n],
  [MAX64 * MAX64, MAX64 - 1n],
  [MAX, MAX64 - 1n],
  [MAX, 0n],
];

describe('Uint128 witness: sqrt', () => {
  afterEach(async () => {
    await uint128.beHonest();
  });

  it('should accept the one root that is right', async () => {
    await uint128.lieSqrt(3n);

    expect(await uint128.sqrt(10n)).toBe(3n);
  });

  for (const [n, lie] of OVERESTIMATES) {
    it(`should reject ${lie} as the root of ${n}`, async () => {
      await uint128.lieSqrt(lie);

      await expectRejection(uint128.sqrt(n), 'Uint128: sqrt overestimate');
    });
  }

  for (const [n, lie] of UNDERESTIMATES) {
    it(`should reject ${lie} as the root of ${n}`, async () => {
      await uint128.lieSqrt(lie);

      await expectRejection(uint128.sqrt(n), 'Uint128: sqrt underestimate');
    });
  }

  it('should reject a root outside Uint<64>', async () => {
    await uint128.lieSqrt(M64);

    const error = await expectRejection(
      uint128.sqrt(MAX),
      'type error: wit_Uint128Sqrt return value',
    );
    expect(rejectionIncludes(error, `received ${M64}n`)).toBe(true);
  });

  it('should recover once the witness is honest again', async () => {
    await uint128.lieSqrt(0n);
    await expectRejection(uint128.sqrt(10n), 'Uint128: sqrt underestimate');
    await uint128.beHonest();

    expect(await uint128.sqrt(10n)).toBe(3n);
  });
});
