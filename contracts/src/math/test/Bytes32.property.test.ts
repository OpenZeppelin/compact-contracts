import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  pureCircuits as bytes32Circuits,
  type Uint256,
} from '../../../artifacts/math/test/mocks/MockBytes32/contract/index.js';
import { pureCircuits as uint256Circuits } from '../../../artifacts/math/test/mocks/MockUint256/contract/index.js';
import { Bytes32Simulator } from './simulators/Bytes32Simulator.js';
import { Uint256Simulator } from './simulators/Uint256Simulator.js';

// Every run is a transaction on the live backend.
const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Pure circuits evaluate locally on either backend.
const PURE_RUNS = 2_000;

const bytes32 = fc.uint8Array({ minLength: 32, maxLength: 32 });

/** Little-endian value of `bytes[from]` to `bytes[from + 15]`. */
const limbOf = (bytes: Uint8Array, from: number): bigint =>
  Array.from(bytes.subarray(from, from + 16)).reduceRight(
    (acc, byte) => (acc << 8n) | BigInt(byte),
    0n,
  );

/** The reference split. */
const referenceUint256 = (bytes: Uint8Array): Uint256 => ({
  low: limbOf(bytes, 0),
  high: limbOf(bytes, 16),
});

describe('Bytes32 property: pure circuits', () => {
  it('should return the bytes from toBytes32(toUint256(bytes))', () => {
    fc.assert(
      fc.property(bytes32, (bytes) => {
        expect(
          uint256Circuits.Uint256_toBytes32(
            bytes32Circuits.Bytes32_toUint256(bytes),
          ),
        ).toStrictEqual(bytes);
      }),
      { numRuns: PURE_RUNS },
    );
  });

  it('should match the reference split', () => {
    fc.assert(
      fc.property(bytes32, (bytes) => {
        expect(bytes32Circuits.Bytes32_toUint256(bytes)).toStrictEqual(
          referenceUint256(bytes),
        );
      }),
      { numRuns: PURE_RUNS },
    );
  });
});

describe('Bytes32 property: impure wrappers', () => {
  let bytes32Simulator: Bytes32Simulator;
  let uint256Simulator: Uint256Simulator;

  beforeAll(async () => {
    bytes32Simulator = await Bytes32Simulator.create();
    uint256Simulator = await Uint256Simulator.create();
  });

  it('should return the bytes from toBytes32(toUint256(bytes))', async () => {
    await fc.assert(
      fc.asyncProperty(bytes32, async (bytes) => {
        expect(
          await uint256Simulator.toBytes32(
            await bytes32Simulator.toUint256(bytes),
          ),
        ).toStrictEqual(bytes);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should match the reference split', async () => {
    await fc.assert(
      fc.asyncProperty(bytes32, async (bytes) => {
        expect(await bytes32Simulator.toUint256(bytes)).toStrictEqual(
          referenceUint256(bytes),
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
