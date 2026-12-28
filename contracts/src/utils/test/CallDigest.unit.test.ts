import { readFileSync } from 'node:fs';
import { sampleContractAddress } from '@midnight-ntwrk/compact-runtime';
import { sha256 } from '@noble/hashes/sha2.js';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  circuitSurface,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import { pureCircuits } from '../../../artifacts/utils/test/mocks/MockCallDigest/contract/index.js';
import {
  type CallArgs,
  CallDigestSimulator,
  type ExpiringNonce,
  type Withdrawal,
} from './simulators/CallDigestSimulator.js';

/** Deterministic 32 bytes from a label; also Compact's `pad(32, label)`. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

/** A `Uint` of `width` bytes, little-endian, as `persistentHash` encodes it. */
const uintLE = (value: bigint, width: number): Uint8Array =>
  Uint8Array.from({ length: width }, (_, i) =>
    Number((value >> BigInt(8 * i)) & 0xffn),
  );

const TAG = bytes32('CallDigest:digest');

/**
 * The digest from SHA-256 and the byte layout alone: tag, operation, salt, a
 * `Uint<64>` nonce, then a `Bytes<32>` and a `Uint<128>` argument.
 */
const reference = (
  operation: Uint8Array,
  salt: Uint8Array,
  nonce: bigint,
  args: CallArgs,
): Uint8Array =>
  sha256(
    Uint8Array.from([
      ...TAG,
      ...operation,
      ...salt,
      ...uintLE(nonce, 8),
      ...args[0],
      ...uintLE(args[1], 16),
    ]),
  );

/**
 * The struct digest from the same layout: each struct adds its fields in
 * order and nothing for its type.
 */
const structReference = (
  operation: Uint8Array,
  salt: Uint8Array,
  nonce: ExpiringNonce,
  args: Withdrawal,
): Uint8Array =>
  sha256(
    Uint8Array.from([
      ...TAG,
      ...operation,
      ...salt,
      ...nonce.value,
      ...uintLE(nonce.deadline, 8),
      ...uintLE(nonce.generation, 8),
      ...args.to,
      ...uintLE(args.amount, 16),
    ]),
  );

const OPERATION = bytes32('MockVault:withdraw');
const OTHER_OPERATION = bytes32('MockVault:rotate');
const SALT = bytes32('salt');
const OTHER_SALT = bytes32('other salt');
const NONCE = 7n;
const ARGS: CallArgs = [bytes32('recipient'), 1_000n];
const STRUCT_NONCE: ExpiringNonce = {
  value: bytes32('single use'),
  deadline: 1_800_000_000n,
  generation: 3n,
};
const STRUCT_ARGS: Withdrawal = { to: ARGS[0], amount: ARGS[1] };

const ARTIFACT = 'utils/test/mocks/MockCallDigest';

const SOURCE = readFileSync(
  new URL('../CallDigest.compact', import.meta.url),
  'utf8',
);

/** Source lines with doc and line comments dropped. */
const codeLines = (source: string): string[] =>
  source
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        !line.startsWith('*') &&
        !line.startsWith('/*') &&
        !line.startsWith('//'),
    );

const selfAddress = (sim: CallDigestSimulator): Uint8Array =>
  Uint8Array.from(Buffer.from(sim.contractAddress, 'hex'));

let contract: CallDigestSimulator;

describe('CallDigest', () => {
  beforeAll(async () => {
    contract = await CallDigestSimulator.create();
  });

  describe('digest', () => {
    it('should be SHA-256 over the tag, operation, salt, nonce and arguments', async () => {
      expect(await contract.digest(OPERATION, SALT, NONCE, ARGS)).toEqual(
        reference(OPERATION, SALT, NONCE, ARGS),
      );
    });

    it.each([
      ['operation', [OTHER_OPERATION, SALT, NONCE, ARGS]],
      ['salt', [OPERATION, OTHER_SALT, NONCE, ARGS]],
      ['nonce', [OPERATION, SALT, NONCE + 1n, ARGS]],
      ['first argument', [OPERATION, SALT, NONCE, [bytes32('thief'), ARGS[1]]]],
      ['second argument', [OPERATION, SALT, NONCE, [ARGS[0], ARGS[1] + 1n]]],
    ] as [string, Parameters<CallDigestSimulator['digest']>][])(
      'should change with the %s',
      async (_part, changed) => {
        expect(await contract.digest(...changed)).not.toEqual(
          await contract.digest(OPERATION, SALT, NONCE, ARGS),
        );
      },
    );

    // Same bytes in another slot: the operation and the salt are both
    // `Bytes<32>`, so only their order tells them apart.
    it('should change when the operation and the salt swap', async () => {
      expect(await contract.digest(SALT, OPERATION, NONCE, ARGS)).not.toEqual(
        await contract.digest(OPERATION, SALT, NONCE, ARGS),
      );
    });
  });

  describe('digestForThisContract', () => {
    it("should equal digest with the contract's own address as the salt", async () => {
      const address = selfAddress(contract);

      expect(
        await contract.digestForThisContract(OPERATION, NONCE, ARGS),
      ).toEqual(await contract.digest(OPERATION, address, NONCE, ARGS));
      expect(
        await contract.digestForThisContract(OPERATION, NONCE, ARGS),
      ).toEqual(reference(OPERATION, address, NONCE, ARGS));
    });

    // Dry deploys every instance at one dummy address unless given another.
    it('should produce a different digest on another deployment', async () => {
      const other = await CallDigestSimulator.create(
        isLiveBackend() ? {} : { contractAddress: sampleContractAddress() },
      );

      expect(selfAddress(other)).not.toEqual(selfAddress(contract));
      expect(await other.digestForThisContract(OPERATION, NONCE, ARGS)).toEqual(
        reference(OPERATION, selfAddress(other), NONCE, ARGS),
      );
      expect(
        await other.digestForThisContract(OPERATION, NONCE, ARGS),
      ).not.toEqual(
        await contract.digestForThisContract(OPERATION, NONCE, ARGS),
      );
    });
  });

  describe('digestOfStructs', () => {
    it('should be SHA-256 over the fields of a struct nonce and struct arguments, in order', async () => {
      expect(
        await contract.digestOfStructs(
          OPERATION,
          SALT,
          STRUCT_NONCE,
          STRUCT_ARGS,
        ),
      ).toEqual(structReference(OPERATION, SALT, STRUCT_NONCE, STRUCT_ARGS));
    });

    it.each([
      [
        'nonce value',
        { ...STRUCT_NONCE, value: bytes32('reused') },
        STRUCT_ARGS,
      ],
      ['deadline', { ...STRUCT_NONCE, deadline: 1_800_000_001n }, STRUCT_ARGS],
      ['generation', { ...STRUCT_NONCE, generation: 4n }, STRUCT_ARGS],
      ['recipient', STRUCT_NONCE, { ...STRUCT_ARGS, to: bytes32('thief') }],
      ['amount', STRUCT_NONCE, { ...STRUCT_ARGS, amount: 1_001n }],
    ] as [string, ExpiringNonce, Withdrawal][])(
      'should change with the %s',
      async (_field, nonce, args) => {
        expect(
          await contract.digestOfStructs(OPERATION, SALT, nonce, args),
        ).not.toEqual(
          await contract.digestOfStructs(
            OPERATION,
            SALT,
            STRUCT_NONCE,
            STRUCT_ARGS,
          ),
        );
      },
    );
  });

  describe('purity', () => {
    it('should keep both digest wrappers pure and digestForThisContract provable', () => {
      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual([
        { name: 'digest', pure: true, proof: false },
        { name: 'digestForThisContract', pure: false, proof: true },
        { name: 'digestOfStructs', pure: true, proof: false },
      ]);
    });

    // Called with no deployment and no contract state.
    it('should run digest off-chain to the same value', async () => {
      expect(pureCircuits.digest(OPERATION, SALT, NONCE, ARGS)).toEqual(
        await contract.digest(OPERATION, SALT, NONCE, ARGS),
      );
    });

    it('should declare no witness, hold no ledger and assert nothing', () => {
      const code = codeLines(SOURCE);

      expect(code.filter((line) => /\bwitness\b/.test(line))).toStrictEqual([]);
      expect(code.filter((line) => /\bledger\b/.test(line))).toStrictEqual([]);
      expect(code.filter((line) => /\bassert\(/.test(line))).toStrictEqual([]);
    });

    it('should leave the mock with no exported ledger state', async () => {
      await contract.digestForThisContract(OPERATION, NONCE, ARGS);

      expect(await contract.getPublicState()).toStrictEqual({});
    });
  });
});
