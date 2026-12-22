/**
 * Properties of the UintNCompute module over generated operands.
 *
 * The unit suite states each claim at fixed points. This states them where
 * nobody chose: `divRem` and `sqrt` match `bigint` arithmetic, for every
 * operand of the two narrow widths and for generated ones at the rest.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { isqrt } from '#test-utils/fixtures/math.js';
import { pureCircuits } from '../../../../artifacts/math/utils/test/mocks/MockUintNCompute/contract/index.js';
import { UintNComputeSimulator } from './simulators/UintNComputeSimulator.js';

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 50;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 1_000;

/** Every `Uint<n>`, ascending. */
const domain = (n: bigint): bigint[] =>
  Array.from({ length: 2 ** Number(n) }, (_, i) => BigInt(i));

/** A `Uint<n>` of any bit length, so half the divisors are below `2^(n/2)`. */
const operand = (n: bigint): fc.Arbitrary<bigint> =>
  fc
    .tuple(
      fc.bigInt({ min: 0n, max: (1n << n) - 1n }),
      fc.bigInt({ min: 0n, max: n - 1n }),
    )
    .map(([value, drop]) => value >> drop);

describe('UintNCompute property: Uint<2> and Uint<8>, exhaustively', () => {
  const NARROW = [
    { n: 2n, divRem: pureCircuits.C2_divRem, sqrt: pureCircuits.C2_sqrt },
    { n: 8n, divRem: pureCircuits.C8_divRem, sqrt: pureCircuits.C8_sqrt },
  ];

  for (const { n, divRem, sqrt } of NARROW) {
    const values = domain(n);

    describe(`Uint<${n}>`, () => {
      it('should return the bigint quotient and remainder for every pair', () => {
        const wrong = values.flatMap((a) =>
          values
            .slice(1)
            .filter((b) => {
              const { quotient, remainder } = divRem(a, b);
              return quotient !== a / b || remainder !== a % b;
            })
            .map((b) => `${a} / ${b}`),
        );

        expect(wrong).toStrictEqual([]);
      }, 60_000);

      it('should return the integer square root for every radicand', () => {
        expect(values.map((value) => sqrt(value))).toStrictEqual(
          values.map(isqrt),
        );
      });
    });
  }
});

describe('UintNCompute property: Uint<64>, Uint<128> and Uint<164>', () => {
  const WIDE = [
    { n: 64n, divRem: pureCircuits.C64_divRem, sqrt: pureCircuits.C64_sqrt },
    {
      n: 128n,
      divRem: pureCircuits.C128_divRem,
      sqrt: pureCircuits.C128_sqrt,
    },
    {
      n: 164n,
      divRem: pureCircuits.C164_divRem,
      sqrt: pureCircuits.C164_sqrt,
    },
  ];

  for (const { n, divRem, sqrt } of WIDE) {
    describe(`Uint<${n}>`, () => {
      it('should return the bigint quotient and remainder', () => {
        fc.assert(
          fc.property(operand(n), operand(n), (a, b) => {
            fc.pre(b !== 0n);
            expect(divRem(a, b)).toStrictEqual({
              quotient: a / b,
              remainder: a % b,
            });
          }),
          { numRuns: PURE_RUNS },
        );
      });

      it('should return the integer square root, on both sides of every square', () => {
        const root = fc.bigInt({ min: 1n, max: (1n << (n / 2n)) - 1n });

        fc.assert(
          fc.property(operand(n), root, (value, r) => {
            expect(sqrt(value)).toBe(isqrt(value));
            expect(sqrt(r * r)).toBe(r);
            expect(sqrt(r * r - 1n)).toBe(r - 1n);
          }),
          { numRuns: PURE_RUNS },
        );
      });
    });
  }
});

describe('UintNCompute property: impure wrappers', () => {
  let compute: UintNComputeSimulator;

  beforeAll(async () => {
    compute = await UintNComputeSimulator.create();
  });

  it('should divide and root through the wrappers a live run proves', async () => {
    await fc.assert(
      fc.asyncProperty(operand(164n), operand(164n), async (a, b) => {
        fc.pre(b !== 0n);
        expect(await compute.divRem164(a, b)).toStrictEqual({
          quotient: a / b,
          remainder: a % b,
        });
        expect(await compute.sqrt164(a)).toBe(isqrt(a));
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
