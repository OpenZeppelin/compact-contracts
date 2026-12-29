import { beforeAll, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import {
  circuitSurface,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import { UintNShiftSimulator } from './simulators/UintNShiftSimulator.js';

type Call = (...args: bigint[]) => Promise<bigint>;

let shift: Awaited<ReturnType<typeof UintNShiftSimulator.create>>;

const CIRCUITS = ['shr', 'unboundedShr'] as const;

/** `[n, k]`: the shifts of a `Uint<n>` by a `k` that a caller fixes. */
const LITERALS = {
  shr: [
    [8, 7],
    [8, 0],
    [64, 61],
    [128, 126],
    [128, 64],
    [128, 1],
    [248, 240],
  ],
  unboundedShr: [
    [0, 0],
    [8, 8],
    [8, 7],
    [8, 0],
    [64, 61],
    [128, 126],
    [128, 64],
    [128, 1],
    [248, 240],
  ],
} as const;

/** The literal shifts a live run proves, a transaction for each call. */
const PROVEN: Record<(typeof CIRCUITS)[number], string[]> = {
  shr: ['8_8', '8_7', '8_0', '64_61', '128_126', '128_1', '248_240'],
  unboundedShr: ['0_0', '8_8', '8_7', '128_126', '128_64', '248_240'],
};

/** The widths whose proven wrappers take `k` at run time. */
const RUN_TIME = [8, 128] as const;

const TOO_FAR = 'UintN: k must be below N';

/** `UintN<n>`'s own `circuit`, evaluated off-chain. */
const pure =
  (n: number, circuit: string): Call =>
  (...args) =>
    (shift.circuits.pure as unknown as Record<string, Call>)[
      `U${n}_${circuit}`
    ](...args);

/** The mock's impure wrapper `name`, the circuit a live run proves. */
const proven =
  (name: string): Call =>
  (...args) =>
    (shift.circuits.impure as unknown as Record<string, Call>)[name](...args);

/** `2^e`. */
const pow2 = (e: number): bigint => 1n << BigInt(e);

/** The `n`-bit value `1010...`, every other bit set from the top. */
const alternating = (n: number): bigint =>
  Array.from({ length: n }, (_, i) => BigInt((i + 1) % 2)).reduce(
    (value, bit) => (value << 1n) | bit,
    0n,
  );

/** The bindings' type error for an argument of `M`, one past its `Uint`. */
const outOfRange = (M: bigint): string =>
  `expected value of type Uint<0..${M}> but received ${M}n`;

/** The claims a shift of a `Uint<n>` by a literal `k` must meet. */
const describeLiteral = (n: number, k: number, shr: Call): void => {
  const r = n - k;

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
};

/** The claims both shifts must meet for a run-time `k` below `N`. */
const describeRunTime = (call: (n: number) => Call): void => {
  for (const k of [0n, 1n, 4n, 7n]) {
    it(`should return x >> ${k} for the alternating Uint<8>`, async () => {
      expect(await call(8)(0xaan, k)).toBe(0xaan >> k);
    });
  }

  for (const k of [0n, 1n, 64n, 127n]) {
    it(`should return x >> ${k} for the alternating Uint<128>`, async () => {
      expect(await call(128)(alternating(128), k)).toBe(alternating(128) >> k);
    });
  }

  it('should reject 256 as k', async () => {
    await expectRejection(call(8)(1n, 256n), outOfRange(256n));
  });
};

/** A run-time `k` of `N` or more: `[n, x, k]`. */
const BEYOND = [
  [8, 0xffn, 8n],
  [8, 0xffn, 9n],
  [8, 0xffn, 255n],
  [128, alternating(128), 128n],
  [128, alternating(128), 255n],
] as const;

describe('UintN shifts', () => {
  beforeAll(async () => {
    shift = await UintNShiftSimulator.create();
  });

  for (const circuit of CIRCUITS) {
    for (const [n, k] of LITERALS[circuit]) {
      describe(`UintN<${n}>.${circuit}(x, ${k})`, () => {
        describeLiteral(n, k, (x) => pure(n, circuit)(x, BigInt(k)));
      });

      if (PROVEN[circuit].includes(`${n}_${k}`)) {
        describe(`UintN<${n}>.${circuit}(x, ${k}), proven`, () => {
          describeLiteral(n, k, proven(`${circuit}${n}_${k}`));
        });
      }
    }

    describe(`${circuit}, k at run time`, () => {
      describeRunTime((n) => pure(n, circuit));
    });

    describe(`${circuit}, k at run time, proven`, () => {
      describeRunTime((n) => proven(`${circuit}${n}`));
    });

    // The top two bits, both sides of each boundary.
    for (const q of [1n, 2n, 3n]) {
      it(`should return ${q - 1n} from ${circuit} for ${q} * 2^126 - 1 and ${q} for ${q} * 2^126`, async () => {
        const top = proven(`${circuit}128_126`);

        expect(await top((q << 126n) - 1n)).toBe(q - 1n);
        expect(await top(q << 126n)).toBe(q);
      });
    }
  }

  describe('a k of N or more', () => {
    for (const x of [0n, 0xffn]) {
      it(`should fail from UintN<8>.shr(${x}, 8), with k a literal`, async () => {
        await expectRejection(pure(8, 'shr')(x, 8n), TOO_FAR);
        await expectRejection(proven('shr8_8')(x), TOO_FAR);
      });
    }

    for (const [n, x, k] of BEYOND) {
      it(`should fail from UintN<${n}>.shr and return 0 from unboundedShr for k = ${k}`, async () => {
        await expectRejection(pure(n, 'shr')(x, k), TOO_FAR);
        await expectRejection(proven(`shr${n}`)(x, k), TOO_FAR);
        expect(await pure(n, 'unboundedShr')(x, k)).toBe(0n);
        expect(await proven(`unboundedShr${n}`)(x, k)).toBe(0n);
      });
    }
  });

  describe('surface', () => {
    it('should export shr and unboundedShr pure and wrap them provably', () => {
      const pureNames = [
        'U0_unboundedShr',
        ...[8, 64, 128, 248].flatMap((n) =>
          CIRCUITS.map((circuit) => `U${n}_${circuit}`),
        ),
      ];
      const provenNames = CIRCUITS.flatMap((circuit) =>
        [...PROVEN[circuit], ...RUN_TIME].map((size) => `${circuit}${size}`),
      );

      expect(
        circuitSurface(readContractInfo('math/test/mocks/MockUintNShift')),
      ).toStrictEqual(
        [
          ...pureNames.map((name) => ({ name, pure: true, proof: false })),
          ...provenNames.map((name) => ({ name, pure: false, proof: true })),
        ].sort((left, right) => (left.name < right.name ? -1 : 1)),
      );
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await proven('shr8_7')(0x80n);

      expect(await shift.getPublicState()).toStrictEqual({});
    });
  });
});
