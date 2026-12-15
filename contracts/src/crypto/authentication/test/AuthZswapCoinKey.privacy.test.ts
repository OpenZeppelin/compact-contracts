/**
 * Privacy claims for `AuthZswapCoinKey`, as executable assertions.
 *
 * The probe drives the mock directly so every call keeps its `proofData`:
 *
 *   publicTranscript          the ledger operations the transaction publishes
 *   output                    the circuit's return value
 *
 * The claims:
 *
 *   1. `authenticate` publishes the mock's counter increment and nothing
 *      else, so two keys publish byte-identical transcripts,
 *   2. no encoding of the secret key or the account appears in the
 *      transcript,
 *   3. the call output carries the account and no encoding of the key.
 *
 * Everything runs dry: the probe reads `proofData`, which the live backend
 * does not return.
 */

import type { AlignedValue, Op } from '@midnight-ntwrk/compact-runtime';
import {
  bigIntToValue,
  dummyContractAddress,
} from '@midnight-ntwrk/compact-runtime';
import {
  CircuitContextManager,
  isLiveBackend,
} from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { bytesToHex } from '#test-utils/fixtures/zswap.js';
import { Contract as MockAuthZswapCoinKey } from '../../../../artifacts/crypto/authentication/test/mocks/MockAuthZswapCoinKey/contract/index.js';
import { walletFrom } from './AuthZswapCoinKeyTestUtils.js';
import type {
  AuthZswapCoinKeyPrivateState,
  Caller,
} from './simulators/AuthZswapCoinKeySimulator.js';

const ALICE = walletFrom('AuthZswapCoinKey unit/alice');
const BOB = walletFrom('AuthZswapCoinKey unit/bob');

type Trace = Op<AlignedValue>[];

/** Runs `authenticate` on a fresh deployment and keeps its proof data. */
const authenticateWithProofData = async (
  secretKey: Uint8Array,
): Promise<{ caller: Caller; publicTranscript: Trace; output: string }> => {
  const contract = new MockAuthZswapCoinKey<AuthZswapCoinKeyPrivateState>({});
  const manager = new CircuitContextManager<AuthZswapCoinKeyPrivateState>(
    contract,
    {},
    '0'.repeat(64),
    dummyContractAddress(),
    0,
  );
  await manager.init();
  const { result, context } = await contract.impureCircuits.authenticate(
    manager.getContext(),
    secretKey,
  );
  // One entry per call in the tree, depth-first, so the root circuit is last.
  const proofData = context.callProofDataTrace.at(-1);
  if (proofData === undefined) {
    throw new Error('authenticate produced no proof data');
  }
  return {
    caller: result,
    publicTranscript: proofData.publicTranscript,
    output: dump(proofData.output),
  };
};

/** Byte strings as hex, so every encoding can be searched as text. */
const dump = (value: unknown): string =>
  JSON.stringify(value, (_key, field) =>
    field instanceof Uint8Array
      ? bytesToHex(field)
      : typeof field === 'bigint'
        ? field.toString()
        : field,
  );

const opKind = (op: Op<AlignedValue>): string =>
  typeof op === 'string' ? op : (Object.keys(op as object)[0] ?? '?');

const bigEndianValue = (bytes: Uint8Array): bigint =>
  bytes.reduce((value, byte) => (value << 8n) | BigInt(byte), 0n);

/** The runtime stores byte values with trailing zeros stripped. */
const stripTrailingZeros = (hex: string): string => hex.replace(/(00)+$/, '');

/** The bytes as a transcript could carry them: raw, reversed, or as a limb. */
const encodingsOf = (bytes: Uint8Array): string[] => {
  const reversed = Uint8Array.from(bytes).reverse();
  const limb = bytes.subarray(1);
  return [
    bytesToHex(bytes),
    stripTrailingZeros(bytesToHex(bytes)),
    bytesToHex(reversed),
    stripTrailingZeros(bytesToHex(reversed)),
    ...[
      bigEndianValue(limb),
      bigEndianValue(Uint8Array.from(limb).reverse()),
    ].flatMap((value) => bigIntToValue(value).map(bytesToHex)),
  ].filter((encoding) => encoding.length >= 16);
};

describe.skipIf(isLiveBackend())(
  'AuthZswapCoinKey privacy: the authenticate transcript',
  () => {
    it('publishes the mock counter increment and nothing else', async () => {
      const { publicTranscript } = await authenticateWithProofData(
        ALICE.secretKey,
      );

      expect(publicTranscript.map(opKind)).toStrictEqual([
        'idx',
        'addi',
        'ins',
      ]);
    });

    it('publishes byte-identical transcripts for two keys', async () => {
      const alice = await authenticateWithProofData(ALICE.secretKey);
      const bob = await authenticateWithProofData(BOB.secretKey);

      expect(alice.caller).not.toStrictEqual(bob.caller);
      expect(alice.publicTranscript).toStrictEqual(bob.publicTranscript);
    });

    it('publishes no encoding of the secret key or the account', async () => {
      const { publicTranscript } = await authenticateWithProofData(
        ALICE.secretKey,
      );
      const published = dump(publicTranscript);

      for (const encoding of [
        ...encodingsOf(ALICE.secretKey),
        ...encodingsOf(ALICE.coinPublicKey),
      ]) {
        expect(published).not.toContain(encoding);
      }
    });

    // The mock discloses the Caller, so the account is the call's output.
    it('returns the account and not the secret key as the call output', async () => {
      const { output } = await authenticateWithProofData(ALICE.secretKey);

      expect(output).toContain(
        stripTrailingZeros(bytesToHex(ALICE.coinPublicKey)),
      );
      for (const encoding of encodingsOf(ALICE.secretKey)) {
        expect(output).not.toContain(encoding);
      }
    });
  },
);
