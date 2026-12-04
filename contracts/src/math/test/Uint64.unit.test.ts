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
import { Uint64Simulator } from './simulators/Uint64Simulator.js';
import type { DivRem } from './witnesses/Uint64Witnesses.js';

const M = 1n << 64n;
const MAX = M - 1n;
const ROOT_MAX = (1n << 32n) - 1n;

const ARTIFACT = 'math/test/mocks/MockUint64';

/** The bindings' type error for an argument of `2^64`, one past `Uint<64>`. */
const OUT_OF_RANGE = `expected value of type Uint<0..${M}> but received ${M}n`;

let uint64: Uint64Simulator;

/** `[a, b, quotient, remainder]`. */
const DIVISIONS: readonly (readonly [bigint, bigint, bigint, bigint])[] = [
  [0n, 1n, 0n, 0n],
  [1n, 1n, 1n, 0n],
  [6n, 3n, 2n, 0n],
  [7n, 3n, 2n, 1n],
  [3n, 7n, 0n, 3n],
  [0n, MAX, 0n, 0n],
  [MAX - 1n, MAX, 0n, MAX - 1n],
  [MAX, 1n, MAX, 0n],
  [MAX, 2n, (1n << 63n) - 1n, 1n],
  [MAX, 1n << 32n, ROOT_MAX, ROOT_MAX],
  [MAX, MAX, 1n, 0n],
  [1n << 63n, 1n << 63n, 1n, 0n],
  [1n << 63n, 1n << 31n, 1n << 32n, 0n],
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
  // 2^64 - 1 = 3 * 5 * 17 * 257 * 641 * 65537 * 6700417.
  [MAX, 2n, false],
  [MAX, 3n, true],
  [MAX, 5n, true],
  [MAX, 7n, false],
  [1n << 63n, 1n << 32n, true],
  [(1n << 63n) + 1n, 2n, false],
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
  [(1n << 62n) - 1n, (1n << 31n) - 1n],
  [1n << 62n, 1n << 31n],
  [ROOT_MAX * ROOT_MAX - 1n, ROOT_MAX - 1n],
  [ROOT_MAX * ROOT_MAX, ROOT_MAX],
  [ROOT_MAX * ROOT_MAX + 1n, ROOT_MAX],
  [MAX, ROOT_MAX],
];

/** `[a, b, min, max]`. */
const EXTREMES: readonly (readonly [bigint, bigint, bigint, bigint])[] = [
  [0n, 0n, 0n, 0n],
  [0n, 1n, 0n, 1n],
  [1n, 0n, 0n, 1n],
  [7n, 7n, 7n, 7n],
  [3n, 7n, 3n, 7n],
  [7n, 3n, 3n, 7n],
  [0n, MAX, 0n, MAX],
  [MAX, 0n, 0n, MAX],
  [MAX - 1n, MAX, MAX - 1n, MAX],
  [MAX, MAX, MAX, MAX],
];

beforeAll(async () => {
  uint64 = await Uint64Simulator.create();
});

describe('Uint64', () => {
  describe('divRem', () => {
    for (const [a, b, quotient, remainder] of DIVISIONS) {
      it(`should return ${quotient} remainder ${remainder} for ${a} / ${b}`, async () => {
        expect(await uint64.divRem(a, b)).toStrictEqual({
          quotient,
          remainder,
        });
      });
    }

    for (const a of [0n, 1n, MAX]) {
      it(`should fail on a zero divisor for ${a}`, async () => {
        await expectRejection(uint64.divRem(a, 0n), 'Uint64: division by zero');
      });
    }

    it('should reject 2^64 as the dividend', async () => {
      await expectRejection(uint64.divRem(M, 1n), OUT_OF_RANGE);
    });

    it('should reject 2^64 as the divisor', async () => {
      await expectRejection(uint64.divRem(1n, M), OUT_OF_RANGE);
    });
  });

  describe('div', () => {
    for (const [a, b, quotient] of DIVISIONS) {
      it(`should return ${quotient} for ${a} / ${b}`, async () => {
        expect(await uint64.div(a, b)).toBe(quotient);
      });
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(uint64.div(7n, 0n), 'Uint64: division by zero');
    });

    it('should reject 2^64 as an operand', async () => {
      await expectRejection(uint64.div(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint64.div(1n, M), OUT_OF_RANGE);
    });
  });

  describe('rem', () => {
    for (const [a, b, , remainder] of DIVISIONS) {
      it(`should return ${remainder} for ${a} mod ${b}`, async () => {
        expect(await uint64.rem(a, b)).toBe(remainder);
      });
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(uint64.rem(7n, 0n), 'Uint64: division by zero');
    });

    it('should reject 2^64 as an operand', async () => {
      await expectRejection(uint64.rem(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint64.rem(1n, M), OUT_OF_RANGE);
    });
  });

  describe('isMultiple', () => {
    for (const [a, b, expected] of MULTIPLES) {
      it(`should return ${expected} for ${a} and ${b}`, async () => {
        expect(await uint64.isMultiple(a, b)).toBe(expected);
      });
    }

    for (const a of [0n, 7n]) {
      it(`should fail on a zero divisor for ${a}`, async () => {
        await expectRejection(
          uint64.isMultiple(a, 0n),
          'Uint64: division by zero',
        );
      });
    }

    it('should reject 2^64 as an operand', async () => {
      await expectRejection(uint64.isMultiple(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint64.isMultiple(1n, M), OUT_OF_RANGE);
    });
  });

  describe('sqrt', () => {
    for (const [n, root] of ROOTS) {
      it(`should return ${root} for ${n}`, async () => {
        expect(await uint64.sqrt(n)).toBe(root);
      });
    }

    it('should reject 2^64 as the radicand', async () => {
      await expectRejection(uint64.sqrt(M), OUT_OF_RANGE);
    });
  });

  describe('min', () => {
    for (const [a, b, min] of EXTREMES) {
      it(`should return ${min} for ${a} and ${b}`, async () => {
        expect(await uint64.min(a, b)).toBe(min);
      });
    }

    it('should reject 2^64 as an operand', async () => {
      await expectRejection(uint64.min(M, 0n), OUT_OF_RANGE);
      await expectRejection(uint64.min(0n, M), OUT_OF_RANGE);
    });
  });

  describe('max', () => {
    for (const [a, b, , max] of EXTREMES) {
      it(`should return ${max} for ${a} and ${b}`, async () => {
        expect(await uint64.max(a, b)).toBe(max);
      });
    }

    it('should reject 2^64 as an operand', async () => {
      await expectRejection(uint64.max(M, 0n), OUT_OF_RANGE);
      await expectRejection(uint64.max(0n, M), OUT_OF_RANGE);
    });
  });

  describe('pure re-exports', () => {
    for (const [a, b, min, max] of EXTREMES) {
      it(`should return ${min} and ${max} for ${a} and ${b}`, async () => {
        expect(await uint64.circuits.pure.Uint64_min(a, b)).toBe(min);
        expect(await uint64.circuits.pure.Uint64_max(a, b)).toBe(max);
      });
    }

    it('should reject 2^64 as an operand', async () => {
      await expectRejection(
        uint64.circuits.pure.Uint64_min(M, 0n),
        OUT_OF_RANGE,
      );
      await expectRejection(
        uint64.circuits.pure.Uint64_max(0n, M),
        OUT_OF_RANGE,
      );
    });
  });

  describe('surface', () => {
    it('should expose divRem(a, b): DivRem { quotient, remainder }', () => {
      const divRem = readContractInfo(ARTIFACT).circuits.find(
        ({ name }) => name === 'divRem',
      );

      expect(divRem?.arguments.map(({ name }) => name)).toStrictEqual([
        'a',
        'b',
      ]);
      const resultType = divRem?.['result-type'] as StructTypeInfo | undefined;
      expect(resultType?.['type-name']).toBe('Struct');
      expect(resultType?.name).toBe('DivRem');
      expect(resultType?.elements.map(({ name }) => name)).toStrictEqual([
        'quotient',
        'remainder',
      ]);
    });

    it('should keep the witness-backed wrappers impure and provable', () => {
      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual([
        { name: 'Uint64_max', pure: true, proof: true },
        { name: 'Uint64_min', pure: true, proof: true },
        { name: 'div', pure: false, proof: true },
        { name: 'divRem', pure: false, proof: true },
        { name: 'isMultiple', pure: false, proof: true },
        { name: 'max', pure: false, proof: true },
        { name: 'min', pure: false, proof: true },
        { name: 'rem', pure: false, proof: true },
        { name: 'sqrt', pure: false, proof: true },
      ]);
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await uint64.divRem(7n, 3n);

      expect(await uint64.getPublicState()).toStrictEqual({});
    });
  });
});

// ---------------------------------------------------------------------------
// A wrong witness answer fails the call, and no answer other than the right
// one passes. The simulator's private state forces the answer, so every lie
// below is one a DApp could tell.
// ---------------------------------------------------------------------------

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
];

/** Pairs whose remainder is below the divisor but do not recombine to `a`. */
const QUOTIENT_LIES: readonly DivRemLie[] = [
  [7n, 3n, { quotient: 1n, remainder: 1n }],
  [7n, 3n, { quotient: 1n, remainder: 2n }],
  [7n, 3n, { quotient: 2n, remainder: 0n }],
  [7n, 3n, { quotient: 2n, remainder: 2n }],
  [7n, 3n, { quotient: 3n, remainder: 1n }],
  [7n, 3n, { quotient: MAX, remainder: 1n }],
  [6n, 3n, { quotient: 1n, remainder: 2n }],
  [0n, 5n, { quotient: 1n, remainder: 0n }],
  [MAX, 1n, { quotient: MAX - 1n, remainder: 0n }],
  [MAX, 2n, { quotient: 1n << 63n, remainder: 0n }],
];

describe('Uint64 witness: divRem', () => {
  afterEach(async () => {
    await uint64.beHonest();
  });

  it('should accept the one pair that is right', async () => {
    await uint64.lieDivRem({ quotient: 2n, remainder: 1n });

    expect(await uint64.divRem(7n, 3n)).toStrictEqual({
      quotient: 2n,
      remainder: 1n,
    });
  });

  for (const [a, b, lie] of REMAINDER_LIES) {
    it(`should reject ${lie.quotient} remainder ${lie.remainder} for ${a} / ${b}`, async () => {
      await uint64.lieDivRem(lie);

      await expectRejection(uint64.divRem(a, b), 'Uint64: invalid remainder');
    });
  }

  for (const [a, b, lie] of QUOTIENT_LIES) {
    it(`should reject ${lie.quotient} remainder ${lie.remainder} for ${a} / ${b}`, async () => {
      await uint64.lieDivRem(lie);

      await expectRejection(uint64.divRem(a, b), 'Uint64: invalid quotient');
    });
  }

  it('should reject a quotient outside Uint<64>', async () => {
    await uint64.lieDivRem({ quotient: M, remainder: 1n });

    const error = await expectRejection(
      uint64.divRem(7n, 3n),
      'type error: wit_Uint64DivRem return value',
    );
    expect(rejectionIncludes(error, `${M}n`)).toBe(true);
  });

  it('should reject a remainder outside Uint<64>', async () => {
    await uint64.lieDivRem({ quotient: 2n, remainder: M });

    const error = await expectRejection(
      uint64.divRem(7n, 3n),
      'type error: wit_Uint64DivRem return value',
    );
    expect(rejectionIncludes(error, `${M}n`)).toBe(true);
  });

  it('should fail div on a wrong quotient', async () => {
    await uint64.lieDivRem({ quotient: 3n, remainder: 1n });

    await expectRejection(uint64.div(7n, 3n), 'Uint64: invalid quotient');
  });

  it('should fail rem on a wrong remainder', async () => {
    await uint64.lieDivRem({ quotient: 2n, remainder: 4n });

    await expectRejection(uint64.rem(7n, 3n), 'Uint64: invalid remainder');
  });

  it('should fail isMultiple on a pair that would make 7 a multiple of 3', async () => {
    await uint64.lieDivRem({ quotient: 2n, remainder: 0n });

    await expectRejection(
      uint64.isMultiple(7n, 3n),
      'Uint64: invalid quotient',
    );
  });

  it('should recover once the witness is honest again', async () => {
    await uint64.lieDivRem({ quotient: 0n, remainder: 0n });
    await expectRejection(uint64.divRem(7n, 3n), 'Uint64: invalid quotient');
    await uint64.beHonest();

    expect(await uint64.divRem(7n, 3n)).toStrictEqual({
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
  [10n, ROOT_MAX],
  [ROOT_MAX * ROOT_MAX - 1n, ROOT_MAX],
];

/** Roots whose successor's square does not exceed the radicand. */
const UNDERESTIMATES: readonly SqrtLie[] = [
  [1n, 0n],
  [4n, 1n],
  [10n, 0n],
  [10n, 2n],
  [ROOT_MAX * ROOT_MAX, ROOT_MAX - 1n],
  [MAX, ROOT_MAX - 1n],
  [MAX, 0n],
];

describe('Uint64 witness: sqrt', () => {
  afterEach(async () => {
    await uint64.beHonest();
  });

  it('should accept the one root that is right', async () => {
    await uint64.lieSqrt(3n);

    expect(await uint64.sqrt(10n)).toBe(3n);
  });

  for (const [n, lie] of OVERESTIMATES) {
    it(`should reject ${lie} as the root of ${n}`, async () => {
      await uint64.lieSqrt(lie);

      await expectRejection(uint64.sqrt(n), 'Uint64: sqrt overestimate');
    });
  }

  for (const [n, lie] of UNDERESTIMATES) {
    it(`should reject ${lie} as the root of ${n}`, async () => {
      await uint64.lieSqrt(lie);

      await expectRejection(uint64.sqrt(n), 'Uint64: sqrt underestimate');
    });
  }

  it('should reject a root outside Uint<32>', async () => {
    await uint64.lieSqrt(1n << 32n);

    const error = await expectRejection(
      uint64.sqrt(MAX),
      'type error: wit_Uint64Sqrt return value',
    );
    expect(rejectionIncludes(error, `received ${1n << 32n}n`)).toBe(true);
  });

  it('should recover once the witness is honest again', async () => {
    await uint64.lieSqrt(0n);
    await expectRejection(uint64.sqrt(10n), 'Uint64: sqrt underestimate');
    await uint64.beHonest();

    expect(await uint64.sqrt(10n)).toBe(3n);
  });
});
