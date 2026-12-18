import { beforeAll, describe, expect, it } from 'vitest';
import {
  expectRejection,
  rejectionIncludes,
} from '#test-utils/assertions/rejection.js';
import {
  circuitSurface,
  readContractInfo,
  type StructTypeInfo,
} from '#test-utils/compiler/contractInfo.js';
import { type DivRem, Uint64Simulator } from './simulators/Uint64Simulator.js';

const M = 1n << 64n;
const MAX = M - 1n;
const M32 = 1n << 32n;
const ROOT_MAX = M32 - 1n;

const ARTIFACT = 'math/test/mocks/MockUint64';

/** The bindings' type error for an argument of `2^64`, one past `Uint<64>`. */
const OUT_OF_RANGE = `expected value of type Uint<0..${M}> but received ${M}n`;

/** The runtime's error for a cast of a value that a `Uint` cannot hold. */
const CAST_FAILED =
  'cast from Field or Uint value to smaller Uint value failed';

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
  [MAX, 3n, MAX / 3n, 0n],
  [MAX, M32, ROOT_MAX, ROOT_MAX],
  [MAX, MAX, 1n, 0n],
  [1n << 63n, 1n << 63n, 1n, 0n],
  [1n << 63n, 1n << 31n, M32, 0n],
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

/** `[a, b, result]`: pairs whose remainder is not below the divisor. */
const REMAINDER_LIES: readonly (readonly [bigint, bigint, DivRem])[] = [
  [7n, 3n, { quotient: 2n, remainder: 3n }],
  [7n, 3n, { quotient: 2n, remainder: 4n }],
  [7n, 3n, { quotient: 0n, remainder: 7n }],
  [7n, 3n, { quotient: 2n, remainder: MAX }],
  [0n, 5n, { quotient: 0n, remainder: 5n }],
  [MAX, 1n, { quotient: MAX - 1n, remainder: 1n }],
  [MAX, MAX, { quotient: 0n, remainder: MAX }],
];

/** `[a, b, result]`: pairs with a remainder below the divisor that do not recombine to `a`. */
const QUOTIENT_LIES: readonly (readonly [bigint, bigint, DivRem])[] = [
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
  [MAX, MAX, { quotient: 2n, remainder: 0n }],
];

/** `[n, root]`: roots whose square exceeds the radicand. */
const OVERESTIMATES: readonly (readonly [bigint, bigint])[] = [
  [0n, 1n],
  [3n, 2n],
  [10n, 4n],
  [10n, ROOT_MAX],
  [ROOT_MAX * ROOT_MAX - 1n, ROOT_MAX],
];

/** `[n, root]`: roots whose successor's square does not exceed the radicand. */
const UNDERESTIMATES: readonly (readonly [bigint, bigint])[] = [
  [1n, 0n],
  [4n, 1n],
  [10n, 0n],
  [10n, 2n],
  [ROOT_MAX * ROOT_MAX, ROOT_MAX - 1n],
  [MAX, ROOT_MAX - 1n],
  [MAX, 0n],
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

    it('should reject 2^64 as an operand', async () => {
      await expectRejection(uint64.divRem(M, 1n), OUT_OF_RANGE);
      await expectRejection(uint64.divRem(1n, M), OUT_OF_RANGE);
    });
  });

  describe('verifyDivRem', () => {
    for (const [a, b, quotient, remainder] of DIVISIONS) {
      it(`should accept ${quotient} remainder ${remainder} for ${a} / ${b}`, async () => {
        expect(
          await uint64.verifyDivRem(a, b, { quotient, remainder }),
        ).toStrictEqual([]);
      });
    }

    for (const [a, b, result] of REMAINDER_LIES) {
      it(`should reject ${result.quotient} remainder ${result.remainder} for ${a} / ${b}`, async () => {
        await expectRejection(
          uint64.verifyDivRem(a, b, result),
          'Uint64: invalid remainder',
        );
      });
    }

    for (const [a, b, result] of QUOTIENT_LIES) {
      it(`should reject ${result.quotient} remainder ${result.remainder} for ${a} / ${b}`, async () => {
        await expectRejection(
          uint64.verifyDivRem(a, b, result),
          'Uint64: invalid quotient',
        );
      });
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(
        uint64.verifyDivRem(7n, 0n, { quotient: 0n, remainder: 0n }),
        'Uint64: division by zero',
      );
    });

    it('should reject a quotient outside Uint<64>', async () => {
      const error = await expectRejection(
        uint64.verifyDivRem(7n, 3n, { quotient: M, remainder: 1n }),
        'expected value of type struct DivRem',
      );
      expect(rejectionIncludes(error, `${M}n`)).toBe(true);
    });

    it('should reject a remainder outside Uint<64>', async () => {
      const error = await expectRejection(
        uint64.verifyDivRem(7n, 3n, { quotient: 2n, remainder: M }),
        'expected value of type struct DivRem',
      );
      expect(rejectionIncludes(error, `${M}n`)).toBe(true);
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
  });

  describe('verifyDiv', () => {
    for (const [a, b, quotient] of DIVISIONS) {
      it(`should accept ${quotient} for ${a} / ${b}`, async () => {
        expect(await uint64.verifyDiv(a, b, quotient)).toStrictEqual([]);
      });
    }

    for (const [a, b, quotient] of DIVISIONS) {
      if (quotient === 0n) {
        continue;
      }

      it(`should reject ${quotient - 1n} for ${a} / ${b}`, async () => {
        await expectRejection(
          uint64.verifyDiv(a, b, quotient - 1n),
          'Uint64: invalid quotient',
        );
      });
    }

    // One past the quotient makes `quotient * b` exceed `a`, so the
    // remainder wraps and fails the cast.
    for (const [a, b, quotient] of DIVISIONS) {
      if (quotient === MAX) {
        continue;
      }

      it(`should reject ${quotient + 1n} for ${a} / ${b}`, async () => {
        await expectRejection(
          uint64.verifyDiv(a, b, quotient + 1n),
          CAST_FAILED,
        );
      });
    }

    it('should fail on a zero divisor', async () => {
      await expectRejection(
        uint64.verifyDiv(7n, 0n, 0n),
        'Uint64: division by zero',
      );
    });

    it('should reject 2^64 as the quotient', async () => {
      await expectRejection(uint64.verifyDiv(7n, 3n, M), OUT_OF_RANGE);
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

  describe('verifySqrt', () => {
    for (const [n, root] of ROOTS) {
      it(`should accept ${root} for ${n}`, async () => {
        expect(await uint64.verifySqrt(n, root)).toStrictEqual([]);
      });
    }

    for (const [n, root] of OVERESTIMATES) {
      it(`should reject ${root} as the root of ${n}`, async () => {
        await expectRejection(
          uint64.verifySqrt(n, root),
          'Uint64: sqrt overestimate',
        );
      });
    }

    for (const [n, root] of UNDERESTIMATES) {
      it(`should reject ${root} as the root of ${n}`, async () => {
        await expectRejection(
          uint64.verifySqrt(n, root),
          'Uint64: sqrt underestimate',
        );
      });
    }

    it('should reject a root outside Uint<32>', async () => {
      await expectRejection(
        uint64.verifySqrt(MAX, M32),
        `expected value of type Uint<0..${M32}> but received ${M32}n`,
      );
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
    it('should compute through the pure circuits', async () => {
      const pure = uint64.circuits.pure;

      expect(await pure.Uint64_divRem(7n, 3n)).toStrictEqual({
        quotient: 2n,
        remainder: 1n,
      });
      expect(await pure.Uint64_div(7n, 3n)).toBe(2n);
      expect(await pure.Uint64_rem(7n, 3n)).toBe(1n);
      expect(await pure.Uint64_sqrt(10n)).toBe(3n);
      expect(await pure.Uint64_min(3n, 7n)).toBe(3n);
      expect(await pure.Uint64_max(3n, 7n)).toBe(7n);
    });

    it('should accept the right answers and reject the wrong ones', async () => {
      const pure = uint64.circuits.pure;

      expect(
        await pure.Uint64_verifyDivRem(7n, 3n, { quotient: 2n, remainder: 1n }),
      ).toStrictEqual([]);
      expect(await pure.Uint64_verifyDiv(7n, 3n, 2n)).toStrictEqual([]);
      expect(await pure.Uint64_verifySqrt(10n, 3n)).toStrictEqual([]);

      await expectRejection(
        pure.Uint64_verifyDivRem(7n, 3n, { quotient: 1n, remainder: 1n }),
        'Uint64: invalid quotient',
      );
      await expectRejection(
        pure.Uint64_verifyDiv(7n, 3n, 1n),
        'Uint64: invalid quotient',
      );
      await expectRejection(
        pure.Uint64_verifySqrt(10n, 4n),
        'Uint64: sqrt overestimate',
      );
    });
  });

  describe('surface', () => {
    it('should expose divRem(a, b): DivRem { quotient, remainder }', () => {
      const divRem = readContractInfo(ARTIFACT).circuits.find(
        ({ name }) => name === 'divRem',
      )?.['result-type'] as StructTypeInfo | undefined;

      expect(divRem?.['type-name']).toBe('Struct');
      expect(divRem?.name).toBe('DivRem');
      expect(divRem?.elements.map(({ name }) => name)).toStrictEqual([
        'quotient',
        'remainder',
      ]);
    });

    // `proof` is pinned from the compiler's metadata, which marks these pure
    // re-exports provable while emitting no ZKIR for them.
    it('should re-export every circuit pure and wrap each one provably', () => {
      const names = [
        'div',
        'divRem',
        'max',
        'min',
        'rem',
        'sqrt',
        'verifyDiv',
        'verifyDivRem',
        'verifySqrt',
      ];

      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual([
        ...names.map((name) => ({
          name: `Uint64_${name}`,
          pure: true,
          proof: true,
        })),
        ...names.map((name) => ({ name, pure: false, proof: true })),
      ]);
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await uint64.divRem(7n, 3n);

      expect(await uint64.getPublicState()).toStrictEqual({});
    });
  });
});
