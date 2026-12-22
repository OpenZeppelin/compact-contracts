import { beforeAll, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import {
  circuitSurface,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import { FIELD_MODULUS } from '#test-utils/fixtures/math.js';
import { BitsSimulator } from './simulators/BitsSimulator.js';

const ARTIFACT = 'math/test/mocks/MockBits';

let bits: BitsSimulator;

/** One specialization `Bits<n>.shr<n - k>(x, k)`, with `k` a literal. */
type Width = {
  n: number;
  k: number;
  shr: (x: bigint) => Promise<bigint>;
};

/** The mock's impure wrappers, the circuits a live run proves. */
const WIDTHS: Width[] = [
  { n: 0, k: 0, shr: (x) => bits.shr0_0(x) },
  { n: 8, k: 8, shr: (x) => bits.shr8_8(x) },
  { n: 8, k: 7, shr: (x) => bits.shr8_7(x) },
  { n: 8, k: 0, shr: (x) => bits.shr8_0(x) },
  { n: 64, k: 61, shr: (x) => bits.shr64_61(x) },
  { n: 128, k: 126, shr: (x) => bits.shr128_126(x) },
  { n: 128, k: 64, shr: (x) => bits.shr128_64(x) },
  { n: 248, k: 240, shr: (x) => bits.shr248_240(x) },
];

/** The mock's pure circuit `name`. */
const pureCall = (name: string, ...args: bigint[]): Promise<bigint> =>
  (
    bits.circuits.pure as unknown as Record<
      string,
      (...args: bigint[]) => Promise<bigint>
    >
  )[name](...args);

/** The mock's pure wrappers (`Bits_shr<n>_<k>`). */
const PURE_WIDTHS: Width[] = WIDTHS.map(({ n, k }) => ({
  n,
  k,
  shr: (x: bigint) => pureCall(`Bits_shr${n}_${k}`, x),
}));

/** `2^e`. */
const pow2 = (e: number): bigint => 1n << BigInt(e);

/** The `n`-bit value `1010...`, every other bit set from the top. */
const alternating = (n: number): bigint =>
  Array.from({ length: n }, (_, i) => BigInt((i + 1) % 2)).reduce(
    (value, bit) => (value << 1n) | bit,
    0n,
  );

/** The bindings' type error for an argument of `M`, one past `Uint<n>`. */
const outOfRange = (M: bigint): string =>
  `expected value of type Uint<0..${M}> but received ${M}n`;

/** The claims every specialization `Bits<n>.shr<n - k>(x, k)` must meet. */
const describeShr = (widths: Width[]): void => {
  for (const { n, k, shr } of widths) {
    const r = n - k;

    describe(`Bits<${n}>.shr<${r}>(x, ${k})`, () => {
      it('should return 0 for 0', async () => {
        expect(await shr(0n)).toBe(0n);
      });

      it(`should return 2^${r} - 1 for 2^${n} - 1`, async () => {
        expect(await shr(pow2(n) - 1n)).toBe(pow2(r) - 1n);
      });

      it(`should return x >> ${k} for the alternating bits 1010...`, async () => {
        expect(await shr(alternating(n))).toBe(alternating(n) >> BigInt(k));
      });

      if (r > 0) {
        it(`should return 2^${r - 1} for the top bit alone, 2^${n - 1}`, async () => {
          expect(await shr(pow2(n - 1))).toBe(pow2(r - 1));
        });

        it(`should return 0 for 2^${k} - 1 and 1 for 2^${k}`, async () => {
          expect(await shr(pow2(k) - 1n)).toBe(0n);
          expect(await shr(pow2(k))).toBe(1n);
        });
      }

      it(`should reject 2^${n}, one past Uint<${n}>`, async () => {
        await expectRejection(shr(pow2(n)), outOfRange(pow2(n)));
      });
    });
  }
};

const SHR_GUARD = 'Bits: R must be at least N - k';
const EXP2_GUARD = 'Bits: k must be at most 254';

/** The circuits that take `k` at run time. */
type RunTime = {
  shr8To8: (x: bigint, k: bigint) => Promise<bigint>;
  shr8To3: (x: bigint, k: bigint) => Promise<bigint>;
  shr128To128: (x: bigint, k: bigint) => Promise<bigint>;
};

/** The mock's impure wrappers, the circuits a live run proves. */
const RUN_TIME: RunTime = {
  shr8To8: (x, k) => bits.shr8To8(x, k),
  shr8To3: (x, k) => bits.shr8To3(x, k),
  shr128To128: (x, k) => bits.shr128To128(x, k),
};

const PURE_RUN_TIME: RunTime = {
  shr8To8: (x, k) => pureCall('Bits_shr8To8', x, k),
  shr8To3: (x, k) => pureCall('Bits_shr8To3', x, k),
  shr128To128: (x, k) => pureCall('Bits_shr128To128', x, k),
};

/** The claims `shr` must meet when `k` is an argument. */
const describeRunTimeShr = ({
  shr8To8,
  shr8To3,
  shr128To128,
}: RunTime): void => {
  describe('Bits<8>.shr<8>(x, k), k at run time', () => {
    for (const k of [0n, 1n, 4n, 7n]) {
      it(`should return x >> ${k} for the alternating bits 1010...`, async () => {
        expect(await shr8To8(0xaan, k)).toBe(0xaan >> k);
      });
    }

    for (const k of [8n, 9n, 255n]) {
      it(`should return 0 for k = ${k}, at or above N`, async () => {
        expect(await shr8To8(0xffn, k)).toBe(0n);
      });
    }

    it('should reject 256 as k', async () => {
      await expectRejection(shr8To8(1n, 256n), outOfRange(256n));
    });
  });

  describe('Bits<8>.shr<3>(x, k), k at run time', () => {
    for (const k of [0n, 4n]) {
      it(`should fail for k = ${k}, which keeps more than 3 bits`, async () => {
        await expectRejection(shr8To3(0n, k), SHR_GUARD);
      });
    }

    for (const k of [5n, 6n, 8n, 255n]) {
      it(`should return x >> ${k} for 0xff`, async () => {
        expect(await shr8To3(0xffn, k)).toBe(0xffn >> k);
      });
    }
  });

  describe('Bits<128>.shr<128>(x, k), k at run time', () => {
    for (const k of [0n, 1n, 64n, 127n, 128n, 255n]) {
      it(`should return x >> ${k} for the alternating bits 1010...`, async () => {
        expect(await shr128To128(alternating(128), k)).toBe(
          alternating(128) >> k,
        );
      });
    }
  });
};

/** The literal `k` the mock wraps `exp2` at, all in range. */
const EXP2_KS = [0, 1, 64, 248, 254] as const;

/** The widths the mock instantiates `Bits` at. */
const NS = [0, 8, 64, 128, 248] as const;

describe('Bits', () => {
  beforeAll(async () => {
    bits = await BitsSimulator.create();
  });

  describe('shr', () => {
    describeShr(WIDTHS);

    describeRunTimeShr(RUN_TIME);

    // The specialization `UintN.verifyWideningMul` bounds its product with.
    describe('Bits<128>.shr<2>(x, 126) at the quarter boundaries', () => {
      for (const q of [1n, 2n, 3n]) {
        it(`should return ${q - 1n} for ${q} * 2^126 - 1 and ${q} for ${q} * 2^126`, async () => {
          const boundary = q << 126n;

          expect(await bits.shr128_126(boundary - 1n)).toBe(q - 1n);
          expect(await bits.shr128_126(boundary)).toBe(q);
        });
      }
    });

    describe('Bits<128>.shr<2>(x, 120), with R below N - k', () => {
      for (const x of [0n, 1n << 126n, pow2(128) - 1n]) {
        it(`should fail for ${x}`, async () => {
          await expectRejection(bits.shrMismatch(x), SHR_GUARD);
        });
      }
    });
  });

  describe('HALF', () => {
    it('should return the inverse of 2 in Field', async () => {
      const half = await bits.HALF();

      expect(half).toBe((FIELD_MODULUS + 1n) / 2n);
      expect((half * 2n) % FIELD_MODULUS).toBe(1n);
    });
  });

  describe('exp2', () => {
    for (const k of EXP2_KS) {
      it(`should return 2^${k}, with k a literal and at run time`, async () => {
        expect(await bits[`exp2_${k}`]()).toBe(pow2(k));
        expect(await bits.exp2(BigInt(k))).toBe(pow2(k));
      });
    }

    it('should fail for k = 255, with k a literal and at run time', async () => {
      await expectRejection(bits.exp2_255(), EXP2_GUARD);
      await expectRejection(bits.exp2(255n), EXP2_GUARD);
    });

    it('should reject 256 as k', async () => {
      await expectRejection(bits.exp2(256n), outOfRange(256n));
    });
  });

  describe('surface', () => {
    it('should wrap HALF, shr and exp2 pure and provably', () => {
      const reExport = (name: string) => ({ name, pure: true, proof: true });
      const pure = (name: string) => ({ name, pure: true, proof: false });
      const proven = (name: string) => ({ name, pure: false, proof: true });

      const shrs = [
        ...WIDTHS.map(({ n, k }) => `shr${n}_${k}`),
        ...Object.keys(RUN_TIME),
        'shrMismatch',
      ];

      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual(
        [
          ...NS.flatMap((n) => [
            reExport(`Bits${n}_HALF`),
            reExport(`Bits${n}_exp2`),
          ]),
          ...shrs.map((name) => pure(`Bits_${name}`)),
          ...shrs.map((name) => proven(name)),
          proven('HALF'),
          proven('exp2'),
          ...[...EXP2_KS, 255].map((k) => proven(`exp2_${k}`)),
        ].sort((left, right) => (left.name < right.name ? -1 : 1)),
      );
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await bits.shr8_7(0x80n);

      expect(await bits.getPublicState()).toStrictEqual({});
    });
  });
});

describe('Bits: pure circuits', () => {
  beforeAll(async () => {
    bits = await BitsSimulator.create();
  });

  describe('shr', () => {
    describeShr(PURE_WIDTHS);

    describeRunTimeShr(PURE_RUN_TIME);

    it('should fail when R is below N - k', async () => {
      await expectRejection(pureCall('Bits_shrMismatch', 5n), SHR_GUARD);
    });
  });

  for (const n of NS) {
    describe(`Bits<${n}>`, () => {
      it('should return the inverse of 2 from HALF', async () => {
        expect(await pureCall(`Bits${n}_HALF`)).toBe((FIELD_MODULUS + 1n) / 2n);
      });

      it('should return 2^k from exp2 for every k up to 254', async () => {
        const ks = Array.from({ length: 255 }, (_, k) => k);
        const powers = await Promise.all(
          ks.map((k) => pureCall(`Bits${n}_exp2`, BigInt(k))),
        );

        expect(powers).toStrictEqual(ks.map(pow2));
      });

      it('should fail from exp2 for k = 255', async () => {
        await expectRejection(pureCall(`Bits${n}_exp2`, 255n), EXP2_GUARD);
      });
    });
  }
});
