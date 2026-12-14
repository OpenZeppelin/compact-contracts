/**
 * Properties of the JubjubSchnorr module over generated keys, nonces,
 * domains and messages.
 *
 * The unit and compatibility suites state each claim at fixed points. This
 * states them where nobody chose: the circuit's challenge equals the
 * fixture's SHA-256 layout, every honest signature verifies, and every
 * malleated or tampered one is rejected with the message its digest predicts.
 *
 * Runs on either backend. An accepted `verify` is a transaction on live, so
 * the properties run fewer times there.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type AffinePoint,
  CHALLENGE_TOP_BYTE_BOUND,
  challengeBytes,
  concatBytes,
  grind,
  isGround,
  JUBJUB_FIELD_MODULUS,
  JUBJUB_SUBGROUP_ORDER,
  littleEndianToBigInt,
  mulGenerator,
  response,
  type Signature,
  sign,
} from '#test-utils/fixtures/jubjubSchnorr.js';
import { REASON } from './JubjubSchnorrTestUtils.js';
import { JubjubSchnorrSimulator } from './simulators/JubjubSchnorrSimulator.js';

// ---------------------------------------------------------------------------
// Generators, each pinned to the circuit's own type
// ---------------------------------------------------------------------------

/** A secret key or a nonce scalar: `[1, r_J)`. */
const scalar = () => fc.bigInt({ min: 1n, max: JUBJUB_SUBGROUP_ORDER - 1n });

const bytes = (length: number) =>
  fc.uint8Array({ minLength: length, maxLength: length });

/** `Uint<64>`. */
const grindNonce = () => fc.bigInt({ min: 0n, max: 2n ** 64n - 1n });

/** An x coordinate below `p`. */
const fieldElement = () =>
  fc.bigInt({ min: 0n, max: JUBJUB_FIELD_MODULUS - 1n });

/** A value below `r_J` and a `k` that keeps `value + k * r_J` below `p`. */
const shiftedResponse = () =>
  fc.oneof(
    fc.record({
      canonical: fc.bigInt({ min: 0n, max: JUBJUB_SUBGROUP_ORDER - 1n }),
      multiple: fc.bigInt({ min: 1n, max: 7n }),
    }),
    fc.record({
      canonical: fc.bigInt({
        min: 0n,
        max: JUBJUB_FIELD_MODULUS - 8n * JUBJUB_SUBGROUP_ORDER - 1n,
      }),
      multiple: fc.constant(8n),
    }),
  );

/** Which signed input a strictness property moves. */
const signedInput = () =>
  fc.constantFrom('domain', 'r', 'pk', 'message', 'grindNonce');

/** Which mock instantiation a layout property runs through. */
const instantiation = () =>
  fc.constantFrom('Bytes<32>', 'Bytes<21>', 'tag and address');

const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Grinding in the dry evaluator takes seconds per property. Live keeps its
// project timeout.
const TIMEOUT = isLiveBackend() ? undefined : 60_000;

let contract: JubjubSchnorrSimulator;

beforeAll(async () => {
  contract = await JubjubSchnorrSimulator.create();
});

interface Signed {
  readonly domain: Uint8Array;
  readonly pk: AffinePoint;
  readonly message: Uint8Array;
  readonly signature: Signature;
}

const signedBy = (
  secretKey: bigint,
  nonce: bigint,
  domain: Uint8Array,
  message: Uint8Array,
): Signed => ({
  domain,
  pk: mulGenerator(secretKey),
  message,
  signature: sign(domain, secretKey, message, nonce).signature,
});

const verify = ({ domain, pk, signature, message }: Signed) =>
  contract.verifyOfBytes32(domain, pk, signature, message);

/** The message a rejection carries once the challenge asserts are reached. */
const expectedReason = ({ domain, pk, signature, message }: Signed): string =>
  isGround(
    challengeBytes(domain, signature.r, pk, message, signature.grindNonce),
  )
    ? REASON.invalid
    : REASON.challenge;

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

describe('JubjubSchnorr property: layout', () => {
  it(
    'matches the SHA-256 reference for any domain, points, message and grind nonce',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          instantiation(),
          bytes(32),
          bytes(32),
          scalar(),
          scalar(),
          bytes(32),
          grindNonce(),
          async (shape, tag, address, rScalar, pkScalar, message, nonce) => {
            const r = mulGenerator(rScalar);
            const pk = mulGenerator(pkScalar);
            const circuit = {
              'Bytes<32>': () =>
                contract.challengeOfBytes32(tag, r, pk, message, nonce),
              'Bytes<21>': () =>
                contract.challengeWithBytes21Domain(
                  tag.slice(0, 21),
                  r,
                  pk,
                  message,
                  nonce,
                ),
              'tag and address': () =>
                contract.challengeWithAddressDomain(
                  tag,
                  { bytes: address },
                  r,
                  pk,
                  message,
                  nonce,
                ),
            }[shape];
            const domain = {
              'Bytes<32>': tag,
              'Bytes<21>': tag.slice(0, 21),
              'tag and address': concatBytes(tag, address),
            }[shape];

            expect(await circuit()).toStrictEqual(
              challengeBytes(domain, r, pk, message, nonce),
            );
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );
});

// ---------------------------------------------------------------------------
// Completeness
// ---------------------------------------------------------------------------

describe('JubjubSchnorr property: completeness', () => {
  it(
    'accepts every honest signature for any key, nonce, domain and message',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          scalar(),
          scalar(),
          bytes(32),
          bytes(32),
          async (secretKey, nonce, domain, message) => {
            await expect(
              verify(signedBy(secretKey, nonce, domain, message)),
            ).resolves.toStrictEqual([]);
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );
});

// ---------------------------------------------------------------------------
// Strictness
// ---------------------------------------------------------------------------

describe('JubjubSchnorr property: strictness', () => {
  it(
    'rejects any s at or above the subgroup order',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          scalar(),
          scalar(),
          bytes(32),
          bytes(32),
          shiftedResponse(),
          async (
            secretKey,
            nonce,
            domain,
            message,
            { canonical, multiple },
          ) => {
            const signed = signedBy(secretKey, nonce, domain, message);
            const shifted = canonical + multiple * JUBJUB_SUBGROUP_ORDER;

            expect(shifted).toBeLessThan(JUBJUB_FIELD_MODULUS);
            await expect(
              verify({
                ...signed,
                signature: { ...signed.signature, s: shifted },
              }),
            ).rejects.toThrow(REASON.nonCanonicalS);
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );

  /**
   * Each run moves one input and holds the rest, so a failure names the input
   * the challenge does not cover. The digest decides which message is due.
   */
  it(
    'rejects a signature when any one signed input changes',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          signedInput(),
          scalar(),
          scalar(),
          bytes(32),
          bytes(32),
          bytes(32),
          scalar(),
          grindNonce(),
          async (
            moved,
            secretKey,
            nonce,
            domain,
            message,
            otherBytes,
            otherScalar,
            otherGrindNonce,
          ) => {
            const signed = signedBy(secretKey, nonce, domain, message);
            const tampered: Signed = {
              domain: moved === 'domain' ? otherBytes : signed.domain,
              pk: moved === 'pk' ? mulGenerator(otherScalar) : signed.pk,
              message: moved === 'message' ? otherBytes : signed.message,
              signature: {
                ...signed.signature,
                r:
                  moved === 'r'
                    ? mulGenerator(otherScalar)
                    : signed.signature.r,
                grindNonce:
                  moved === 'grindNonce'
                    ? otherGrindNonce
                    : signed.signature.grindNonce,
              },
            };
            fc.pre(
              {
                domain: Buffer.compare(otherBytes, domain) !== 0,
                message: Buffer.compare(otherBytes, message) !== 0,
                pk: otherScalar !== secretKey,
                r: otherScalar !== nonce,
                grindNonce: otherGrindNonce !== signed.signature.grindNonce,
              }[moved],
            );

            await expect(verify(tampered)).rejects.toThrow(
              expectedReason(tampered),
            );
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );

  it(
    'rejects any other x coordinate for the key or the nonce point',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.constantFrom('pk', 'r'),
          scalar(),
          scalar(),
          bytes(32),
          bytes(32),
          fieldElement(),
          async (moved, secretKey, nonce, domain, message, x) => {
            const signed = signedBy(secretKey, nonce, domain, message);
            const original = moved === 'pk' ? signed.pk : signed.signature.r;
            fc.pre(x !== original.x && x !== JUBJUB_FIELD_MODULUS - original.x);
            const alias = { x, y: original.y };

            await expect(
              verify(
                moved === 'pk'
                  ? { ...signed, pk: alias }
                  : { ...signed, signature: { ...signed.signature, r: alias } },
              ),
            ).rejects.toThrow(
              moved === 'pk'
                ? REASON.nonCanonicalKey
                : REASON.nonCanonicalNonce,
            );
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );

  it(
    'rejects a signature made over a reduced challenge',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          scalar(),
          scalar(),
          bytes(32),
          bytes(32),
          async (secretKey, nonce, domain, message) => {
            const pk = mulGenerator(secretKey);
            const r = mulGenerator(nonce);
            const reducedGrindNonce = grind(
              domain,
              r,
              pk,
              message,
              0n,
              (digest) => {
                const c = littleEndianToBigInt(digest);
                return (
                  c >= JUBJUB_SUBGROUP_ORDER && c < CHALLENGE_TOP_BYTE_BOUND
                );
              },
            );
            const digest = challengeBytes(
              domain,
              r,
              pk,
              message,
              reducedGrindNonce,
            );

            await expect(
              contract.verifyOfBytes32(
                domain,
                pk,
                {
                  r,
                  s: response(nonce, secretKey, digest),
                  grindNonce: reducedGrindNonce,
                },
                message,
              ),
            ).rejects.toThrow(REASON.challenge);
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );
});
