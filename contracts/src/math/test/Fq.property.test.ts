/**
 * Properties of the Fq module over generated values.
 *
 * The unit suite states each claim at fixed points. This states them where
 * nobody chose: `pow` is `base^exponent mod p` for any base and exponent,
 * `TWO_INV` undoes a doubling, and the proven wrapper agrees with the pure
 * circuit.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIELD_MODULUS } from '#test-utils/fixtures/math.js';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockFq/contract/index.js';
import { FqSimulator } from './simulators/FqSimulator.js';

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 2_000;

const field = fc.bigInt({ min: 0n, max: FIELD_MODULUS - 1n });
const exponent = fc.bigInt({ min: 0n, max: 255n });

let fq: FqSimulator;

describe('Fq properties', () => {
  beforeAll(async () => {
    fq = await FqSimulator.create();
  });

  describe('pow', () => {
    it('should equal base^exponent mod p for any Field and exponent', () => {
      fc.assert(
        fc.property(field, exponent, (base, e) => {
          expect(pureCircuits.Fq_pow(base, e)).toBe(base ** e % FIELD_MODULUS);
        }),
        { numRuns: PURE_RUNS },
      );
    }, 60_000);

    it('should agree with the pure circuit when proven', async () => {
      await fc.assert(
        fc.asyncProperty(field, exponent, async (base, e) => {
          expect(await fq.pow(base, e)).toBe(pureCircuits.Fq_pow(base, e));
        }),
        { numRuns: PROPERTY_RUNS },
      );
    });
  });

  describe('TWO_INV', () => {
    it('should halve the double of any Field', () => {
      const inverse = pureCircuits.Fq_TWO_INV();

      fc.assert(
        fc.property(field, (x) => {
          const double = (2n * x) % FIELD_MODULUS;

          expect((double * inverse) % FIELD_MODULUS).toBe(x);
        }),
        { numRuns: PURE_RUNS },
      );
    });

    it('should undo exp2 through pow for any exponent up to 254', () => {
      fc.assert(
        fc.property(fc.bigInt({ min: 0n, max: 254n }), (e) => {
          const inverse = pureCircuits.Fq_pow(pureCircuits.Fq_TWO_INV(), e);

          expect((pureCircuits.Fq_exp2(e) * inverse) % FIELD_MODULUS).toBe(1n);
        }),
        { numRuns: PURE_RUNS },
      );
    });
  });
});
