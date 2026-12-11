/**
 * The coin nonce and the signatures behind it stay off the public transcript.
 *
 * Scans the dry `publicTranscript` of one `mint` or `mintToSelf` call, not the
 * Zswap offer or the serialized transaction.
 */

import type {
  AlignedValue,
  CircuitContext,
  CircuitResults,
  Op,
} from '@midnight-ntwrk/compact-runtime';
import {
  CompactTypeSecp256k1Scalar,
  copyCircuitContext,
  emptyZswapLocalState,
} from '@midnight-ntwrk/compact-runtime';
import {
  CircuitContextManager,
  isLiveBackend,
} from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { toHexPadded } from '#test-utils/fixtures/address.js';
import {
  type EcdsaSignature,
  sign,
  signerFromLabel,
} from '#test-utils/fixtures/ecdsa.js';
import {
  Contract as MockIssuer,
  type ShieldedCoinInfo,
  type ZswapCoinPublicKey,
} from '../../../../artifacts/multisig/presets/test/mocks/MockNativeShieldedTokenIssuer2To3/contract/index.js';
import { mintMsgHash, mintToSelfMsgHash } from '../../test/EcdsaTestUtils.js';
import {
  EmptyPrivateState,
  emptyWitnesses,
} from '../../test/EmptyWitnesses.js';
import { calculateSignerId } from './simulators/NativeShieldedTokenIssuer2To3Simulator.js';

const INSTANCE_SALT = new Uint8Array(32).fill(0xaa);
const TOKEN_DOMAIN = new Uint8Array(32);
Buffer.from('smt:token:').copy(TOKEN_DOMAIN);

const S1 = signerFromLabel('v3-signer-1');
const S2 = signerFromLabel('v3-signer-2');
const S3 = signerFromLabel('v3-signer-3');
const SIGNERS = [S1, S2];

const CALLER = toHexPadded('OPERATOR');
// Non-zero: `mintToSelf` rejects the zero address as a recipient.
const ISSUER_ADDRESS = '3e'.repeat(32);
const RECIPIENT: ZswapCoinPublicKey = {
  bytes: new Uint8Array(32).fill(0x5c),
};
const AMOUNT = 1_000n;

type Trace = {
  transcript: Op<AlignedValue>[];
  input: AlignedValue;
  output: AlignedValue;
};

/** Runs one call on a fresh issuer and keeps its proof data. */
async function traced(
  call: (
    issuer: MockIssuer<EmptyPrivateState>,
    context: CircuitContext<EmptyPrivateState>,
    signatures: EcdsaSignature[],
  ) => Promise<CircuitResults<EmptyPrivateState, ShieldedCoinInfo>>,
  digest: Uint8Array,
): Promise<[ShieldedCoinInfo, EcdsaSignature[], Trace]> {
  const issuer = new MockIssuer<EmptyPrivateState>(emptyWitnesses());
  const manager = new CircuitContextManager<EmptyPrivateState>(
    issuer,
    EmptyPrivateState,
    CALLER,
    ISSUER_ADDRESS,
    0,
    INSTANCE_SALT,
    TOKEN_DOMAIN,
    'MultiSig Token',
    'MST',
    6n,
    [S1, S2, S3].map((s) => calculateSignerId(s.publicKey, INSTANCE_SALT)),
    true,
  );
  await manager.init();
  const context = copyCircuitContext(manager.getContext());
  context.callContext.currentZswapLocalState = emptyZswapLocalState(CALLER);

  const signatures = SIGNERS.map((s) => sign(s, digest));
  const { result, context: after } = await call(issuer, context, signatures);
  const proofData = after.callProofDataTrace.at(-1);
  if (proofData === undefined) {
    throw new Error('probe: circuit produced no proof data');
  }
  return [
    result,
    signatures,
    {
      transcript: proofData.publicTranscript,
      input: proofData.input,
      output: proofData.output,
    },
  ];
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** The runtime publishes byte values with trailing zeros stripped. */
const trimmed = (bytes: Uint8Array): string => {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return hex(bytes.subarray(0, end));
};

const encodingsOfBytes = (bytes: Uint8Array): string[] => [
  ...new Set([hex(bytes), trimmed(bytes)]),
];

/** A signature's `r` and `s`, aligned as the runtime encodes a scalar. */
const encodingsOfSignature = (signature: EcdsaSignature): string[] =>
  [signature.r, signature.s].flatMap((scalar) =>
    CompactTypeSecp256k1Scalar.toValue(scalar).flatMap(encodingsOfBytes),
  );

/** Every byte string anywhere in a transcript or aligned value. */
const bytesIn = (node: unknown, found: string[] = []): string[] => {
  if (node instanceof Uint8Array) {
    found.push(hex(node));
  } else if (Array.isArray(node)) {
    for (const child of node) bytesIn(child, found);
  } else if (node !== null && typeof node === 'object') {
    for (const child of Object.values(node)) bytesIn(child, found);
  }
  return found;
};

const contains = (published: string[], needle: string): boolean =>
  published.some((value) => value.includes(needle));

const mint = () =>
  traced(
    (issuer, context, signatures) =>
      issuer.impureCircuits.mint(
        context,
        AMOUNT,
        RECIPIENT,
        SIGNERS.map((s) => s.publicKey),
        signatures,
      ),
    mintMsgHash({
      contractAddress: Buffer.from(ISSUER_ADDRESS, 'hex'),
      instanceSalt: INSTANCE_SALT,
      recipient: RECIPIENT.bytes,
      opNonce: 0n,
      amount: AMOUNT,
    }),
  );

const mintToSelf = () =>
  traced(
    (issuer, context, signatures) =>
      issuer.impureCircuits.mintToSelf(
        context,
        AMOUNT,
        SIGNERS.map((s) => s.publicKey),
        signatures,
      ),
    mintToSelfMsgHash({
      contractAddress: Buffer.from(ISSUER_ADDRESS, 'hex'),
      instanceSalt: INSTANCE_SALT,
      opNonce: 0n,
      amount: AMOUNT,
    }),
  );

describe.skipIf(isLiveBackend())(
  'NativeShieldedTokenIssuer privacy: the public transcript',
  () => {
    describe.each([
      ['mint', mint],
      ['mintToSelf', mintToSelf],
    ])('%s', (_name, run) => {
      it('publishes no byte of the coin nonce', async () => {
        const [coin, , trace] = await run();
        const published = bytesIn(trace.transcript);

        expect(published.length).toBeGreaterThan(0);
        for (const needle of encodingsOfBytes(coin.nonce)) {
          expect(contains(published, needle)).toStrictEqual(false);
          // The nonce does leave the circuit, as the private return value.
          expect(contains(bytesIn(trace.output), needle)).toStrictEqual(true);
        }
      });

      it('publishes no byte of any signature', async () => {
        const [, signatures, trace] = await run();
        const published = bytesIn(trace.transcript);

        expect(published.length).toBeGreaterThan(0);
        for (const needle of signatures.flatMap(encodingsOfSignature)) {
          expect(contains(published, needle)).toStrictEqual(false);
          // The signatures reach the circuit, as private inputs.
          expect(contains(bytesIn(trace.input), needle)).toStrictEqual(true);
        }
      });
    });
  },
);
