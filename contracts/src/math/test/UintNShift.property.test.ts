/**
 * Properties of UintN's shifts over generated values.
 *
 * The unit suite states each claim at fixed points. This states them where
 * nobody chose: both shifts are `x >> k` for any `x` and any `k` below `N`,
 * and from `N` up `shr` fails and `unboundedShr` returns 0. The proven wrapper
 * agrees with the pure circuit.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockUintNShift/contract/index.js';
import { UintNShiftSimulator } from './simulators/UintNShiftSimulator.js';

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 2_000;

const TOO_FAR = 'UintN: k must be below N';

let shift: Awaited<ReturnType<typeof UintNShiftSimulator.create>>;

/** Any `Uint<n>`. */
const uint = (n: number) => fc.bigInt({ min: 0n, max: (1n << BigInt(n)) - 1n });

const amount = fc.bigInt({ min: 0n, max: 255n });

/** The result of `call`, or the message it throws. */
const outcome = (call: () => bigint): bigint | string => {
  try {
    return call();
  } catch (error) {
    return String(error);
  }
};

/** Whether `actual` is `expected`, or a message that contains it. */
const matches = (
  actual: bigint | string,
  expected: bigint | string,
): boolean =>
  typeof actual === 'string' && typeof expected === 'string'
    ? actual.includes(expected)
    : actual === expected;

describe('UintN shift properties', () => {
  beforeAll(async () => {
    shift = await UintNShiftSimulator.create();
  });

  it('should shift, fail or return 0 as documented for all 65536 pairs of a Uint<8>', () => {
    const wrong = Array.from({ length: 65_536 }, (_, i) => [
      BigInt(i >> 8),
      BigInt(i & 0xff),
    ]).filter(
      ([x, k]) =>
        !matches(
          outcome(() => pureCircuits.U8_shr(x, k)),
          k < 8n ? x >> k : TOO_FAR,
        ) || pureCircuits.U8_unboundedShr(x, k) !== x >> k,
    );

    expect(wrong).toStrictEqual([]);
  }, 60_000);

  for (const { n, shr, unboundedShr } of [
    {
      n: 64,
      shr: pureCircuits.U64_shr,
      unboundedShr: pureCircuits.U64_unboundedShr,
    },
    {
      n: 128,
      shr: pureCircuits.U128_shr,
      unboundedShr: pureCircuits.U128_unboundedShr,
    },
    {
      n: 248,
      shr: pureCircuits.U248_shr,
      unboundedShr: pureCircuits.U248_unboundedShr,
    },
  ]) {
    it(`should shift, fail or return 0 as documented for any Uint<${n}>`, () => {
      fc.assert(
        fc.property(uint(n), amount, (x, k) => {
          const shifted = outcome(() => shr(x, k));

          expect(
            matches(shifted, k < BigInt(n) ? x >> k : TOO_FAR),
            `${shifted}`,
          ).toBe(true);
          expect(unboundedShr(x, k)).toBe(x >> k);
        }),
        { numRuns: PURE_RUNS },
      );
    });
  }

  it('should agree with the pure circuits when proven', async () => {
    await fc.assert(
      fc.asyncProperty(
        uint(128),
        fc.bigInt({ min: 0n, max: 127n }),
        amount,
        async (x, k, any) => {
          expect(await shift.circuits.impure.shr128(x, k)).toBe(x >> k);
          expect(await shift.circuits.impure.unboundedShr128(x, any)).toBe(
            x >> any,
          );
        },
      ),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
