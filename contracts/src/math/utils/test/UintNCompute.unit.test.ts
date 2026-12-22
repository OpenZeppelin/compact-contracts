import { beforeAll, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import {
  circuitSurface,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import { isqrt } from '#test-utils/fixtures/math.js';
import {
  type DivRem,
  UintNComputeSimulator,
} from './simulators/UintNComputeSimulator.js';

const ARTIFACT = 'math/utils/test/mocks/MockUintNCompute';

const H_GUARD = 'UintNCompute: H must be N / 2';

let compute: UintNComputeSimulator;

/** The circuits of one instantiation `UintNCompute<n, n / 2>`. */
type Width = {
  n: bigint;
  divRem: (a: bigint, b: bigint) => Promise<DivRem>;
  sqrt: (n: bigint) => Promise<bigint>;
};

/** The mock's impure wrappers, the circuits a live run proves. */
const WIDTHS: Width[] = [
  {
    n: 2n,
    divRem: (a, b) => compute.divRem2(a, b),
    sqrt: (n) => compute.sqrt2(n),
  },
  {
    n: 8n,
    divRem: (a, b) => compute.divRem8(a, b),
    sqrt: (n) => compute.sqrt8(n),
  },
  {
    n: 64n,
    divRem: (a, b) => compute.divRem64(a, b),
    sqrt: (n) => compute.sqrt64(n),
  },
  {
    n: 128n,
    divRem: (a, b) => compute.divRem128(a, b),
    sqrt: (n) => compute.sqrt128(n),
  },
  {
    n: 164n,
    divRem: (a, b) => compute.divRem164(a, b),
    sqrt: (n) => compute.sqrt164(n),
  },
];

/** The mock's pure re-exports (`C<n>_*`), called through the contract's circuits. */
const PURE_REEXPORTS: Width[] = [
  {
    n: 2n,
    divRem: async (a, b) => compute.circuits.pure.C2_divRem(a, b),
    sqrt: async (n) => compute.circuits.pure.C2_sqrt(n),
  },
  {
    n: 8n,
    divRem: async (a, b) => compute.circuits.pure.C8_divRem(a, b),
    sqrt: async (n) => compute.circuits.pure.C8_sqrt(n),
  },
  {
    n: 64n,
    divRem: async (a, b) => compute.circuits.pure.C64_divRem(a, b),
    sqrt: async (n) => compute.circuits.pure.C64_sqrt(n),
  },
  {
    n: 128n,
    divRem: async (a, b) => compute.circuits.pure.C128_divRem(a, b),
    sqrt: async (n) => compute.circuits.pure.C128_sqrt(n),
  },
  {
    n: 164n,
    divRem: async (a, b) => compute.circuits.pure.C164_divRem(a, b),
    sqrt: async (n) => compute.circuits.pure.C164_sqrt(n),
  },
];

/** The rows of `rows` whose values fit, without repeats. */
const distinct = <Row extends readonly bigint[]>(
  rows: readonly Row[],
  max: bigint,
): Row[] =>
  rows.filter(
    (row, index) =>
      row.every((value) => value >= 0n && value <= max) &&
      rows.findIndex((other) => other.join() === row.join()) === index,
  );

/**
 * `[a, b]`, dividend and divisor. The divisors sit on both sides of `2^h`,
 * where the top half of the quotient switches off.
 */
const divisions = (n: bigint): (readonly [bigint, bigint])[] => {
  const MAX = (1n << n) - 1n;
  const half = 1n << (n / 2n);
  return distinct(
    [
      [0n, 1n],
      [1n, 1n],
      [7n, 3n],
      [3n, 7n],
      [0n, MAX],
      [MAX, 1n],
      [MAX, 2n],
      [MAX, 3n],
      [MAX, half - 1n],
      [MAX, half],
      [MAX, half + 1n],
      [half - 1n, half],
      [half * (half - 1n), half - 1n],
      [half * (half - 1n) - 1n, half - 1n],
      [MAX, 1n << (n - 1n)],
      [MAX, MAX - 1n],
      [MAX - 1n, MAX],
      [MAX, MAX],
    ] as const,
    MAX,
  );
};

/** Radicands on both sides of small squares and of the largest square. */
const radicands = (n: bigint): bigint[] => {
  const MAX = (1n << n) - 1n;
  const top = (1n << (n / 2n)) - 1n;
  return distinct(
    [
      0n,
      1n,
      2n,
      3n,
      4n,
      8n,
      9n,
      top - 1n,
      top,
      1n << (n - 1n),
      (top - 1n) * (top - 1n),
      top * top - 1n,
      top * top,
      top * top + 1n,
      MAX,
    ].map((radicand) => [radicand] as const),
    MAX,
  ).map(([radicand]) => radicand);
};

/** The bindings' type error for an argument of `M`, one past its `Uint`. */
const outOfRange = (M: bigint): string =>
  `expected value of type Uint<0..${M}> but received ${M}n`;

/** The claims every `UintNCompute<n, n / 2>` must meet. */
const describeWidths = (widths: Width[]): void => {
  for (const { n, divRem, sqrt } of widths) {
    const M = 1n << n;

    describe(`UintNCompute<${n}, ${n / 2n}>`, () => {
      describe('divRem', () => {
        for (const [a, b] of divisions(n)) {
          it(`should return ${a / b} remainder ${a % b} for ${a} / ${b}`, async () => {
            expect(await divRem(a, b)).toStrictEqual({
              quotient: a / b,
              remainder: a % b,
            });
          });
        }

        // Refusing a zero divisor is the caller's duty.
        it(`should return 2^${n} - 1 and the dividend for a zero divisor`, async () => {
          expect(await divRem(3n, 0n)).toStrictEqual({
            quotient: M - 1n,
            remainder: 3n,
          });
        });

        it(`should reject 2^${n} as an operand`, async () => {
          await expectRejection(divRem(M, 1n), outOfRange(M));
          await expectRejection(divRem(1n, M), outOfRange(M));
        });
      });

      describe('sqrt', () => {
        for (const radicand of radicands(n)) {
          it(`should return ${isqrt(radicand)} for ${radicand}`, async () => {
            expect(await sqrt(radicand)).toBe(isqrt(radicand));
          });
        }

        it(`should reject 2^${n} as the radicand`, async () => {
          await expectRejection(sqrt(M), outOfRange(M));
        });
      });
    });
  }
};

describe('UintNCompute', () => {
  beforeAll(async () => {
    compute = await UintNComputeSimulator.create();
  });

  describeWidths(WIDTHS);

  describe('with an H that is not N / 2', () => {
    it('should fail from divRem at UintNCompute<8, 0>', async () => {
      await expectRejection(compute.divRem8H0(7n, 3n), H_GUARD);
    });

    it('should fail from sqrt at UintNCompute<8, 0>', async () => {
      await expectRejection(compute.sqrt8H0(16n), H_GUARD);
    });

    it('should fail from sqrt at UintNCompute<8, 3>', async () => {
      await expectRejection(compute.sqrt8H3(16n), H_GUARD);
    });

    it('should fail from sqrt at UintNCompute<8, 5>', async () => {
      await expectRejection(compute.sqrt8H5(16n), H_GUARD);
    });

    it('should fail from sqrt at an odd N, UintNCompute<9, 4>', async () => {
      await expectRejection(compute.sqrt9H4(16n), H_GUARD);
    });
  });

  describe('surface', () => {
    it('should re-export every circuit pure at each width and wrap each one provably', () => {
      const sizes = ['2', '8', '64', '128', '164'];
      const circuits = [
        ...sizes.flatMap((size) => [
          { size, circuit: 'divRem' },
          { size, circuit: 'sqrt' },
        ]),
        { size: '8H0', circuit: 'divRem' },
        ...['8H0', '8H3', '8H5', '9H4'].map((size) => ({
          size,
          circuit: 'sqrt',
        })),
      ];

      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual(
        [
          ...circuits.map(({ size, circuit }) => ({
            name: `C${size}_${circuit}`,
            pure: true,
            proof: false,
          })),
          ...circuits.map(({ size, circuit }) => ({
            name: `${circuit}${size}`,
            pure: false,
            proof: true,
          })),
        ].sort((left, right) => (left.name < right.name ? -1 : 1)),
      );
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await compute.divRem8(7n, 3n);

      expect(await compute.getPublicState()).toStrictEqual({});
    });
  });
});

describe('UintNCompute: pure re-exports', () => {
  beforeAll(async () => {
    compute = await UintNComputeSimulator.create();
  });

  describeWidths(PURE_REEXPORTS);

  it('should fail when H is not N / 2', async () => {
    const pure = compute.circuits.pure;

    await expectRejection((async () => pure.C8H0_divRem(7n, 3n))(), H_GUARD);
    for (const sqrt of [
      pure.C8H0_sqrt,
      pure.C8H3_sqrt,
      pure.C8H5_sqrt,
      pure.C9H4_sqrt,
    ]) {
      await expectRejection((async () => sqrt(16n))(), H_GUARD);
    }
  });
});
