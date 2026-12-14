import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { pureCircuits as bytes32Circuits } from '../../../artifacts/math/test/mocks/MockBytes32/contract/index.js';
import {
  type Uint256,
  pureCircuits as uint256Circuits,
} from '../../../artifacts/math/test/mocks/MockUint256/contract/index.js';
import { Bytes32Simulator } from './simulators/Bytes32Simulator.js';
import { Uint256Simulator } from './simulators/Uint256Simulator.js';

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 2_000;

const MAX_LIMB = (1n << 128n) - 1n;

const limb = fc.bigInt({ min: 0n, max: MAX_LIMB });
const uint256 = fc
  .tuple(limb, limb)
  .map(([low, high]): Uint256 => ({ low, high }));

/** The reference conversion: `high * 2^128 + low`, little-endian. */
const referenceBytes = ({ low, high }: Uint256): Uint8Array => {
  const value = (high << 128n) | low;
  return Uint8Array.from({ length: 32 }, (_, i) =>
    Number((value >> BigInt(8 * i)) & 0xffn),
  );
};

describe('Uint256 property: pure circuits', () => {
  it('should return the value from toUint256(toBytes32(value))', () => {
    fc.assert(
      fc.property(uint256, (value) => {
        expect(
          bytes32Circuits.Bytes32_toUint256(
            uint256Circuits.Uint256_toBytes32(value),
          ),
        ).toStrictEqual(value);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should match the reference join', () => {
    fc.assert(
      fc.property(uint256, (value) => {
        expect(uint256Circuits.Uint256_toBytes32(value)).toStrictEqual(
          referenceBytes(value),
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Uint256 property: impure wrappers', () => {
  let uint256Simulator: Uint256Simulator;
  let bytes32Simulator: Bytes32Simulator;

  beforeAll(async () => {
    uint256Simulator = await Uint256Simulator.create();
    bytes32Simulator = await Bytes32Simulator.create();
  });

  it('should return the value from toUint256(toBytes32(value))', async () => {
    await fc.assert(
      fc.asyncProperty(uint256, async (value) => {
        expect(
          await bytes32Simulator.toUint256(
            await uint256Simulator.toBytes32(value),
          ),
        ).toStrictEqual(value);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should match the reference join', async () => {
    await fc.assert(
      fc.asyncProperty(uint256, async (value) => {
        expect(await uint256Simulator.toBytes32(value)).toStrictEqual(
          referenceBytes(value),
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
