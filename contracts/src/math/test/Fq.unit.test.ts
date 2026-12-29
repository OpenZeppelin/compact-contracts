import { beforeAll, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import {
  circuitSurface,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import { FIELD_MODULUS } from '#test-utils/fixtures/math.js';
import { pureCircuits } from '../../../artifacts/math/test/mocks/MockFq/contract/index.js';
import { FqSimulator } from './simulators/FqSimulator.js';

const P = FIELD_MODULUS;
const HALF = (P + 1n) / 2n;

const EXP2_GUARD = 'Fq: exponent must be at most 254';
const OUT_OF_FIELD = 'expected value of type Field';
const OUT_OF_UINT8 = 'expected value of type Uint<0..256> but received 256n';

/** The literal exponents the mock wraps `pow` at. */
const POW_EXPONENTS = [0, 1, 5, 255] as const;

/** The literal exponents the mock wraps `exp2` at, all in range. */
const EXP2_EXPONENTS = [0, 1, 64, 248, 254] as const;

/** The bases the proven wrappers run at, a transaction each on a live run. */
const PROVEN_BASES = [0n, 3n, P - 1n];

/** Both signs of the smallest values, and values whose powers wrap. */
const BASES = [0n, 1n, 2n, 3n, 1n << 64n, HALF, P - 2n, P - 1n];

let fq: FqSimulator;

describe('Fq', () => {
  beforeAll(async () => {
    fq = await FqSimulator.create();
  });

  describe('TWO_INV', () => {
    it('should return (p + 1) / 2, the inverse of 2', async () => {
      const inverse = await fq.TWO_INV();

      expect(inverse).toBe(HALF);
      expect((inverse * 2n) % P).toBe(1n);
      expect(pureCircuits.Fq_TWO_INV()).toBe(HALF);
    });

    it('should halve 6 to 3 and wrap 3 to (3 + p) / 2', async () => {
      const inverse = await fq.TWO_INV();

      expect((6n * inverse) % P).toBe(3n);
      expect((3n * inverse) % P).toBe((3n + P) / 2n);
    });
  });

  describe('pow', () => {
    for (const base of PROVEN_BASES) {
      for (const exponent of POW_EXPONENTS) {
        it(`should return ${base}^${exponent} mod p, with a literal exponent and at run time`, async () => {
          const power = base ** BigInt(exponent) % P;

          expect(await fq[`pow_${exponent}`](base)).toBe(power);
          expect(await fq.pow(base, BigInt(exponent))).toBe(power);
        });
      }
    }

    for (const base of BASES) {
      it(`should return ${base}^e mod p for every e up to 255`, () => {
        const exponents = Array.from({ length: 256 }, (_, e) => BigInt(e));

        expect(
          exponents.map((e) => pureCircuits.Fq_pow(base, e)),
        ).toStrictEqual(exponents.map((e) => base ** e % P));
      });
    }

    it('should wrap 2^255, the first power of two above p', async () => {
      expect(await fq.pow(2n, 254n)).toBe(1n << 254n);
      expect(await fq.pow(2n, 255n)).toBe((1n << 255n) - P);
    });

    it('should reject 256 as the exponent', async () => {
      await expectRejection(fq.pow(2n, 256n), OUT_OF_UINT8);
    });

    it('should reject p as the base', async () => {
      await expectRejection(fq.pow(P, 1n), OUT_OF_FIELD);
    });
  });

  describe('exp2', () => {
    for (const exponent of EXP2_EXPONENTS) {
      it(`should return 2^${exponent}, with a literal exponent and at run time`, async () => {
        const power = 1n << BigInt(exponent);

        expect(await fq[`exp2_${exponent}`]()).toBe(power);
        expect(await fq.exp2(BigInt(exponent))).toBe(power);
      });
    }

    it('should return 2^e for every e up to 254', () => {
      const exponents = Array.from({ length: 255 }, (_, e) => BigInt(e));

      expect(exponents.map((e) => pureCircuits.Fq_exp2(e))).toStrictEqual(
        exponents.map((e) => 1n << e),
      );
    });

    it('should fail for 255, with a literal exponent and at run time', async () => {
      await expectRejection(fq.exp2_255(), EXP2_GUARD);
      await expectRejection(fq.exp2(255n), EXP2_GUARD);
      expect(() => pureCircuits.Fq_exp2(255n)).toThrow(EXP2_GUARD);
    });

    it('should reject 256 as the exponent', async () => {
      await expectRejection(fq.exp2(256n), OUT_OF_UINT8);
    });
  });

  describe('surface', () => {
    it('should wrap TWO_INV, pow and exp2 pure and provably', () => {
      const reExport = (name: string) => ({ name, pure: true, proof: true });
      const proven = (name: string) => ({ name, pure: false, proof: true });

      expect(
        circuitSurface(readContractInfo('math/test/mocks/MockFq')),
      ).toStrictEqual(
        [
          reExport('Fq_TWO_INV'),
          reExport('Fq_pow'),
          reExport('Fq_exp2'),
          proven('TWO_INV'),
          proven('pow'),
          ...POW_EXPONENTS.map((e) => proven(`pow_${e}`)),
          proven('exp2'),
          ...[...EXP2_EXPONENTS, 255].map((e) => proven(`exp2_${e}`)),
        ].sort((left, right) => (left.name < right.name ? -1 : 1)),
      );
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await fq.TWO_INV();

      expect(await fq.getPublicState()).toStrictEqual({});
    });
  });
});
