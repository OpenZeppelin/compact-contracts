import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  circuitSurface,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import { codeLines } from '#test-utils/compiler/sourceLines.js';
import {
  type AffinePoint,
  CHALLENGE_TOP_BYTE_BOUND,
  challengeBytes,
  concatBytes,
  encodeUint,
  grind,
  groundTamper,
  IDENTITY,
  IDENTITY_ALIASES,
  JUBJUB_FIELD_MODULUS,
  JUBJUB_SUBGROUP_ORDER,
  keyPairFromSeed,
  littleEndianToBigInt,
  mixedOrderPoint,
  mulGenerator,
  negatePoint,
  OFF_CURVE_POINT,
  pad,
  response,
  type Signature,
  scalarFromSeed,
  sign,
  torsionPoint,
} from '#test-utils/fixtures/jubjubSchnorr.js';
import {
  ascii,
  CURVE_GADGET_TRAP,
  encodeSampleWithFixture,
  itDryOnly,
  POINT_DECODE_FAULT,
  REASON,
  SOME_AND_LEFT,
  shiftX,
  TORSION_ORDERS,
} from './JubjubSchnorrTestUtils.js';
import {
  Choice,
  type DigestAndNonce,
  type EncodingSample,
  JubjubSchnorrSimulator,
} from './simulators/JubjubSchnorrSimulator.js';

/**
 * Every rejection here names the exact assert message. Inputs aimed past the
 * challenge bound are ground first, since a tampered digest is at or above
 * `r_J` about 94% of the time.
 *
 * The dry backend shows each assert fires. It does not show a proof rejects
 * the same input: only the honest cases say anything about the circuit.
 */

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const DOMAIN = pad(32, 'JubjubSchnorr:unit');
const MESSAGE = pad(32, 'withdraw 100');
const SIGNER = keyPairFromSeed('JubjubSchnorr unit/signer');
const NONCE = scalarFromSeed('JubjubSchnorr unit/nonce');
const HONEST = sign(DOMAIN, SIGNER.secretKey, MESSAGE, NONCE).signature;

const ADDRESS = { bytes: new Uint8Array(32).fill(0x22) };

const DIGEST_AND_NONCE: DigestAndNonce = {
  digest: pad(32, 'grant'),
  nonce: 2n,
};

const encodeDigestAndNonce = ({ digest, nonce }: DigestAndNonce): Uint8Array =>
  concatBytes(digest, encodeUint(nonce, 8));

const ARTIFACT = 'crypto/signature/test/mocks/MockJubjubSchnorr';
const MODULE_SOURCE = readFileSync(
  new URL('../JubjubSchnorr.compact', import.meta.url),
  'utf8',
);

const challengeOf = (
  r: AffinePoint,
  pk: AffinePoint,
  grindNonce: bigint,
): bigint =>
  littleEndianToBigInt(challengeBytes(DOMAIN, r, pk, MESSAGE, grindNonce));

/** A signature over `r` and `pk` with a digest below `r_J`, and `s = respond(c)`. */
const groundSignature = (
  r: AffinePoint,
  pk: AffinePoint,
  respond: (c: bigint) => bigint,
): Signature => {
  const grindNonce = grind(DOMAIN, r, pk, MESSAGE);
  return { r, s: respond(challengeOf(r, pk, grindNonce)), grindNonce };
};

/**
 * The honest nonce point and key with the first grind nonce whose digest
 * satisfies `accept`, and `s` over that digest reduced modulo `r_J`.
 */
const reducedSignature = (accept: (c: bigint) => boolean): Signature => {
  const r = mulGenerator(NONCE);
  const grindNonce = grind(DOMAIN, r, SIGNER.publicKey, MESSAGE, 0n, (digest) =>
    accept(littleEndianToBigInt(digest)),
  );
  const digest = challengeBytes(
    DOMAIN,
    r,
    SIGNER.publicKey,
    MESSAGE,
    grindNonce,
  );
  return { r, s: response(NONCE, SIGNER.secretKey, digest), grindNonce };
};

/** The signer's response to `c` with the honest nonce. */
const honestResponse = (c: bigint): bigint =>
  (NONCE + c * SIGNER.secretKey) % JUBJUB_SUBGROUP_ORDER;

/** The secret-free forgery `R = s * G`, which verifies under any key acting as the identity. */
const identityKeyForgery = (pk: AffinePoint): Signature => {
  const s = scalarFromSeed('JubjubSchnorr unit/forged response');
  return groundSignature(mulGenerator(s), pk, () => s);
};

/** A zero nonce: `R` acts as the identity, so `s = c * sk` publishes `sk`. */
const zeroNonceSignature = (r: AffinePoint): Signature =>
  groundSignature(
    r,
    SIGNER.publicKey,
    (c) => (c * SIGNER.secretKey) % JUBJUB_SUBGROUP_ORDER,
  );

/**
 * The signer's signature over `signed`, ground so the digest over `presented`
 * is also below `r_J` and verifying `presented` reaches the equation.
 */
const signedForSwap = (
  domain: Uint8Array,
  signed: Uint8Array,
  presented: Uint8Array,
): Signature => {
  const r = mulGenerator(NONCE);
  const grindNonce = groundTamper(
    (counter) => grind(domain, r, SIGNER.publicKey, signed, counter),
    (candidate) =>
      challengeBytes(domain, r, SIGNER.publicKey, presented, candidate),
  );
  return sign(domain, SIGNER.secretKey, signed, NONCE, grindNonce).signature;
};

let contract: JubjubSchnorrSimulator;

const verify = (
  pk: AffinePoint,
  signature: Signature,
  message = MESSAGE,
  domain = DOMAIN,
) => contract.verifyOfBytes32(domain, pk, signature, message);

describe('JubjubSchnorr', () => {
  beforeAll(async () => {
    contract = await JubjubSchnorrSimulator.create();
  });

  // -------------------------------------------------------------------------
  // validatePublicKey
  // -------------------------------------------------------------------------
  describe('validatePublicKey', () => {
    it('accepts a key in the prime-order subgroup', async () => {
      await expect(
        contract.validatePublicKey(SIGNER.publicKey),
      ).resolves.toStrictEqual([]);
    });

    it('rejects the identity point', async () => {
      await expect(contract.validatePublicKey(IDENTITY)).rejects.toThrow(
        REASON.identityKey,
      );
    });

    // The key-gate order is what keeps this message reachable.
    it('rejects an identity alias as a small-order key', async () => {
      for (const alias of IDENTITY_ALIASES) {
        await expect(contract.validatePublicKey(alias)).rejects.toThrow(
          REASON.smallOrderKey,
        );
      }
    });

    it('rejects a key with a non-canonical x coordinate', async () => {
      for (const shift of [1n, 2n, 4n, -2n]) {
        await expect(
          contract.validatePublicKey(shiftX(SIGNER.publicKey, shift)),
        ).rejects.toThrow(REASON.nonCanonicalKey);
      }
    });

    it('accepts the negation of a valid key', async () => {
      const negated = negatePoint(SIGNER.publicKey);

      expect(negated).toStrictEqual(
        mulGenerator(JUBJUB_SUBGROUP_ORDER - SIGNER.secretKey),
      );
      await expect(contract.validatePublicKey(negated)).resolves.toStrictEqual(
        [],
      );
    });

    itDryOnly('traps on a key of order 2, 4 or 8', async () => {
      for (const order of TORSION_ORDERS) {
        await expect(
          contract.validatePublicKey(torsionPoint(order)),
        ).rejects.toThrow(CURVE_GADGET_TRAP);
      }
    });

    itDryOnly('traps on a mixed-order key', async () => {
      for (const order of TORSION_ORDERS) {
        await expect(
          contract.validatePublicKey(mixedOrderPoint(SIGNER.publicKey, order)),
        ).rejects.toThrow(CURVE_GADGET_TRAP);
      }
    });

    itDryOnly('traps on a point the runtime cannot decode', async () => {
      await expect(contract.validatePublicKey(OFF_CURVE_POINT)).rejects.toThrow(
        POINT_DECODE_FAULT,
      );
    });
  });

  // -------------------------------------------------------------------------
  // verify: honest signatures
  // -------------------------------------------------------------------------
  describe('verify', () => {
    it('accepts an honest signature under a 32-byte domain', async () => {
      await expect(verify(SIGNER.publicKey, HONEST)).resolves.toStrictEqual([]);
    });

    it('accepts an honest signature under a 21-byte domain', async () => {
      const domain = pad(21, 'JubjubSchnorr:unit');
      const { signature } = sign(domain, SIGNER.secretKey, MESSAGE, NONCE);

      await expect(
        contract.verifyWithBytes21Domain(
          domain,
          SIGNER.publicKey,
          signature,
          MESSAGE,
        ),
      ).resolves.toStrictEqual([]);
    });

    it('accepts an honest signature under a tag and contract address domain', async () => {
      const { signature } = sign(
        concatBytes(DOMAIN, ADDRESS.bytes),
        SIGNER.secretKey,
        MESSAGE,
        NONCE,
      );

      await expect(
        contract.verifyWithAddressDomain(
          DOMAIN,
          ADDRESS,
          SIGNER.publicKey,
          signature,
          MESSAGE,
        ),
      ).resolves.toStrictEqual([]);
    });

    it('accepts an honest signature under a zero-width domain', async () => {
      const { signature } = sign(
        new Uint8Array(0),
        SIGNER.secretKey,
        MESSAGE,
        NONCE,
      );

      await expect(
        contract.verifyWithNoDomain(SIGNER.publicKey, signature, MESSAGE),
      ).resolves.toStrictEqual([]);
    });

    // Recorded: the honest digest closest to the top-byte bound.
    it('accepts an honest signature whose digest has top byte 14', async () => {
      const nonce = scalarFromSeed('JubjubSchnorr unit/nonce top byte 14/20');
      const signature: Signature = {
        r: mulGenerator(nonce),
        s: 2754575422120139299626279039786527777498684479403231522172705888990809503060n,
        grindNonce: 25n,
      };
      const digest = challengeBytes(
        DOMAIN,
        signature.r,
        SIGNER.publicKey,
        MESSAGE,
        signature.grindNonce,
      );

      expect(digest[31]).toBe(14);
      expect(littleEndianToBigInt(digest)).toBeLessThan(JUBJUB_SUBGROUP_ORDER);
      expect(
        sign(DOMAIN, SIGNER.secretKey, MESSAGE, nonce).signature,
      ).toStrictEqual(signature);
      await expect(verify(SIGNER.publicKey, signature)).resolves.toStrictEqual(
        [],
      );
    });

    it('accepts a later ground grind nonce the signer signed over', async () => {
      const { signature } = sign(
        DOMAIN,
        SIGNER.secretKey,
        MESSAGE,
        NONCE,
        HONEST.grindNonce + 1n,
      );

      expect(signature.grindNonce).toBeGreaterThan(HONEST.grindNonce);
      await expect(verify(SIGNER.publicKey, signature)).resolves.toStrictEqual(
        [],
      );
    });

    it('accepts the same signature twice', async () => {
      await verify(SIGNER.publicKey, HONEST);

      await expect(verify(SIGNER.publicKey, HONEST)).resolves.toStrictEqual([]);
    });

    // -----------------------------------------------------------------------
    // Key
    // -----------------------------------------------------------------------

    it('rejects a signature under the identity key', async () => {
      const forged = identityKeyForgery(IDENTITY);

      expect(mulGenerator(forged.s)).toStrictEqual(forged.r);
      await expect(verify(IDENTITY, forged)).rejects.toThrow(
        REASON.identityKey,
      );
    });

    it('rejects a signature under an identity alias key', async () => {
      for (const alias of IDENTITY_ALIASES) {
        await expect(verify(alias, identityKeyForgery(alias))).rejects.toThrow(
          REASON.smallOrderKey,
        );
      }
    });

    it('rejects a signature made over an alias encoding of the key', async () => {
      const alias = shiftX(SIGNER.publicKey, 2n);
      const signature = groundSignature(
        mulGenerator(NONCE),
        alias,
        honestResponse,
      );

      await expect(verify(alias, signature)).rejects.toThrow(
        REASON.nonCanonicalKey,
      );
    });

    // -----------------------------------------------------------------------
    // Nonce point
    // -----------------------------------------------------------------------

    it('rejects the identity point as the nonce point', async () => {
      const signature = zeroNonceSignature(IDENTITY);

      await expect(verify(SIGNER.publicKey, signature)).rejects.toThrow(
        REASON.identityNonce,
      );
    });

    it('rejects an identity alias as the nonce point', async () => {
      for (const alias of IDENTITY_ALIASES) {
        await expect(
          verify(SIGNER.publicKey, zeroNonceSignature(alias)),
        ).rejects.toThrow(REASON.nonCanonicalNonce);
      }
    });

    it('rejects a nonce point with a non-canonical x coordinate', async () => {
      const alias = shiftX(mulGenerator(NONCE), 2n);
      const signature = groundSignature(
        alias,
        SIGNER.publicKey,
        honestResponse,
      );

      await expect(verify(SIGNER.publicKey, signature)).rejects.toThrow(
        REASON.nonCanonicalNonce,
      );
    });

    itDryOnly('traps on a nonce point of order 2, 4 or 8', async () => {
      for (const order of TORSION_ORDERS) {
        const torsion = torsionPoint(order);

        await expect(
          verify(
            SIGNER.publicKey,
            groundSignature(torsion, SIGNER.publicKey, () => HONEST.s),
          ),
        ).rejects.toThrow(CURVE_GADGET_TRAP);
      }
    });

    itDryOnly('traps on a mixed-order nonce point', async () => {
      for (const order of TORSION_ORDERS) {
        const mixed = mixedOrderPoint(HONEST.r, order);

        await expect(
          verify(
            SIGNER.publicKey,
            groundSignature(mixed, SIGNER.publicKey, () => HONEST.s),
          ),
        ).rejects.toThrow(CURVE_GADGET_TRAP);
      }
    });

    // -----------------------------------------------------------------------
    // Challenge
    // -----------------------------------------------------------------------

    // Recorded: the only digest class a dropped round trip would accept.
    it('rejects a reduced challenge whose digest has top byte 14', async () => {
      const grindNonce = 162n;
      const reduced: Signature = {
        r: mulGenerator(NONCE),
        s: 5848701823829242558808219978129577006837560116456620155878668224101607887858n,
        grindNonce,
      };
      const digest = challengeBytes(
        DOMAIN,
        reduced.r,
        SIGNER.publicKey,
        MESSAGE,
        grindNonce,
      );

      expect(digest[31]).toBe(14);
      expect(littleEndianToBigInt(digest)).toBeGreaterThanOrEqual(
        JUBJUB_SUBGROUP_ORDER,
      );
      expect(reduced.s).toBe(response(NONCE, SIGNER.secretKey, digest));
      await expect(verify(SIGNER.publicKey, reduced)).rejects.toThrow(
        REASON.challenge,
      );
    });

    it('rejects a digest at or above the field modulus', async () => {
      const signature = reducedSignature((c) => c >= JUBJUB_FIELD_MODULUS);

      await expect(verify(SIGNER.publicKey, signature)).rejects.toThrow(
        REASON.challenge,
      );
    });

    it('rejects a digest between the top-byte bound and the field modulus', async () => {
      const signature = reducedSignature(
        (c) => c >= CHALLENGE_TOP_BYTE_BOUND && c < JUBJUB_FIELD_MODULUS,
      );

      await expect(verify(SIGNER.publicKey, signature)).rejects.toThrow(
        REASON.challenge,
      );
    });

    // -----------------------------------------------------------------------
    // Response
    // -----------------------------------------------------------------------

    it('rejects s plus the subgroup order', async () => {
      await expect(
        verify(SIGNER.publicKey, {
          ...HONEST,
          s: HONEST.s + JUBJUB_SUBGROUP_ORDER,
        }),
      ).rejects.toThrow(REASON.nonCanonicalS);
    });

    it('rejects every field element congruent to s', async () => {
      for (
        let alias = HONEST.s + JUBJUB_SUBGROUP_ORDER;
        alias < JUBJUB_FIELD_MODULUS;
        alias += JUBJUB_SUBGROUP_ORDER
      ) {
        await expect(
          verify(SIGNER.publicKey, { ...HONEST, s: alias }),
        ).rejects.toThrow(REASON.nonCanonicalS);
      }
    });

    it('rejects s equal to the subgroup order', async () => {
      await expect(
        verify(SIGNER.publicKey, { ...HONEST, s: JUBJUB_SUBGROUP_ORDER }),
      ).rejects.toThrow(REASON.nonCanonicalS);
    });

    it('rejects a small s shifted by eight subgroup orders', async () => {
      const shifted = 5n + 8n * JUBJUB_SUBGROUP_ORDER;

      expect(shifted).toBeLessThan(JUBJUB_FIELD_MODULUS);
      await expect(
        verify(SIGNER.publicKey, { ...HONEST, s: shifted }),
      ).rejects.toThrow(REASON.nonCanonicalS);
    });

    it('treats s one below the subgroup order as canonical', async () => {
      await expect(
        verify(SIGNER.publicKey, {
          ...HONEST,
          s: JUBJUB_SUBGROUP_ORDER - 1n,
        }),
      ).rejects.toThrow(REASON.invalid);
    });

    // -----------------------------------------------------------------------
    // Equation
    // -----------------------------------------------------------------------

    it('rejects a response off by one', async () => {
      await expect(
        verify(SIGNER.publicKey, {
          ...HONEST,
          s: (HONEST.s + JUBJUB_SUBGROUP_ORDER - 1n) % JUBJUB_SUBGROUP_ORDER,
        }),
      ).rejects.toThrow(REASON.invalid);
    });

    it('rejects a signature over a different message', async () => {
      const message = groundTamper(
        (counter) => pad(32, `withdraw ${101n + counter}`),
        (candidate) =>
          challengeBytes(
            DOMAIN,
            HONEST.r,
            SIGNER.publicKey,
            candidate,
            HONEST.grindNonce,
          ),
      );

      await expect(verify(SIGNER.publicKey, HONEST, message)).rejects.toThrow(
        REASON.invalid,
      );
    });

    it('rejects a valid signature checked against another key', async () => {
      const otherKey = groundTamper(
        (counter) =>
          keyPairFromSeed(`JubjubSchnorr unit/other signer ${counter}`)
            .publicKey,
        (candidate) =>
          challengeBytes(
            DOMAIN,
            HONEST.r,
            candidate,
            MESSAGE,
            HONEST.grindNonce,
          ),
      );

      await expect(verify(otherKey, HONEST)).rejects.toThrow(REASON.invalid);
    });

    it('rejects a grind nonce moved to another ground value', async () => {
      const grindNonce = grind(
        DOMAIN,
        HONEST.r,
        SIGNER.publicKey,
        MESSAGE,
        HONEST.grindNonce + 1n,
      );

      await expect(
        verify(SIGNER.publicKey, { ...HONEST, grindNonce }),
      ).rejects.toThrow(REASON.invalid);
    });

    // -----------------------------------------------------------------------
    // Domain
    // -----------------------------------------------------------------------

    it('rejects a signature under a different domain', async () => {
      const domain = groundTamper(
        (counter) => pad(32, `JubjubSchnorr:other ${counter}`),
        (candidate) =>
          challengeBytes(
            candidate,
            HONEST.r,
            SIGNER.publicKey,
            MESSAGE,
            HONEST.grindNonce,
          ),
      );

      await expect(
        verify(SIGNER.publicKey, HONEST, MESSAGE, domain),
      ).rejects.toThrow(REASON.invalid);
    });

    it('rejects a signature made under the tag alone when an address follows the tag', async () => {
      const address = groundTamper(
        (counter) => ({
          bytes: pad(32, `contract ${counter}`),
        }),
        (candidate) =>
          challengeBytes(
            concatBytes(DOMAIN, candidate.bytes),
            HONEST.r,
            SIGNER.publicKey,
            MESSAGE,
            HONEST.grindNonce,
          ),
      );

      await expect(
        contract.verifyWithAddressDomain(
          DOMAIN,
          address,
          SIGNER.publicKey,
          HONEST,
          MESSAGE,
        ),
      ).rejects.toThrow(REASON.invalid);
    });

    // -----------------------------------------------------------------------
    // Struct message
    // -----------------------------------------------------------------------

    it('accepts an honest signature over a DigestAndNonce message under a tag and contract address domain', async () => {
      const { signature } = sign(
        concatBytes(DOMAIN, ADDRESS.bytes),
        SIGNER.secretKey,
        encodeDigestAndNonce(DIGEST_AND_NONCE),
        NONCE,
      );

      await expect(
        contract.verifyOfDigestAndNonceWithAddressDomain(
          DOMAIN,
          ADDRESS,
          SIGNER.publicKey,
          signature,
          DIGEST_AND_NONCE,
        ),
      ).resolves.toStrictEqual([]);
    });

    it.each<{ field: keyof DigestAndNonce; change: Partial<DigestAndNonce> }>([
      { field: 'digest', change: { digest: pad(32, 'another grant') } },
      { field: 'nonce', change: { nonce: 3n } },
    ])(
      'rejects a DigestAndNonce signature presented with another $field',
      async ({ change }) => {
        const presented = { ...DIGEST_AND_NONCE, ...change };
        const signature = signedForSwap(
          concatBytes(DOMAIN, ADDRESS.bytes),
          encodeDigestAndNonce(DIGEST_AND_NONCE),
          encodeDigestAndNonce(presented),
        );

        await expect(
          contract.verifyOfDigestAndNonceWithAddressDomain(
            DOMAIN,
            ADDRESS,
            SIGNER.publicKey,
            signature,
            presented,
          ),
        ).rejects.toThrow(REASON.invalid);
      },
    );

    it('accepts an honest signature over an EncodingSample message', async () => {
      const { signature } = sign(
        DOMAIN,
        SIGNER.secretKey,
        encodeSampleWithFixture(SOME_AND_LEFT),
        NONCE,
      );

      await expect(
        contract.verifyOfEncodingSample(
          DOMAIN,
          SIGNER.publicKey,
          signature,
          SOME_AND_LEFT,
        ),
      ).resolves.toStrictEqual([]);
    });

    it.each<{ field: keyof EncodingSample; change: Partial<EncodingSample> }>([
      { field: 'flag', change: { flag: false } },
      { field: 'bit', change: { bit: 0n } },
      { field: 'tenBits', change: { tenBits: 0x2a4n } },
      { field: 'wide', change: { wide: (1n << 199n) | 0x1235n } },
      { field: 'field', change: { field: (1n << 250n) + 8n } },
      { field: 'choice', change: { choice: Choice.second } },
      { field: 'maybe', change: { maybe: { is_some: false, value: 9n } } },
      {
        field: 'either',
        change: { either: { ...SOME_AND_LEFT.either, is_left: false } },
      },
      { field: 'vector', change: { vector: [1n, 0x0203n, 0xfffen] } },
      { field: 'pair', change: { pair: [ascii('pair'), 8n] } },
    ])(
      'rejects an EncodingSample signature presented with another $field',
      async ({ change }) => {
        const presented = { ...SOME_AND_LEFT, ...change };
        const signature = signedForSwap(
          DOMAIN,
          encodeSampleWithFixture(SOME_AND_LEFT),
          encodeSampleWithFixture(presented),
        );

        await expect(
          contract.verifyOfEncodingSample(
            DOMAIN,
            SIGNER.publicKey,
            signature,
            presented,
          ),
        ).rejects.toThrow(REASON.invalid);
      },
    );
  });

  // -------------------------------------------------------------------------
  // challenge
  // -------------------------------------------------------------------------
  describe('challenge', () => {
    it('returns the digest an honest signature was ground for', async () => {
      await expect(
        contract.challengeOfBytes32(
          DOMAIN,
          HONEST.r,
          SIGNER.publicKey,
          MESSAGE,
          HONEST.grindNonce,
        ),
      ).resolves.toStrictEqual(
        sign(DOMAIN, SIGNER.secretKey, MESSAGE, NONCE).challenge,
      );
    });

    it('hashes the tag and the contract address as one domain', async () => {
      await expect(
        contract.challengeWithAddressDomain(
          DOMAIN,
          ADDRESS,
          HONEST.r,
          SIGNER.publicKey,
          MESSAGE,
          HONEST.grindNonce,
        ),
      ).resolves.toStrictEqual(
        challengeBytes(
          concatBytes(DOMAIN, ADDRESS.bytes),
          HONEST.r,
          SIGNER.publicKey,
          MESSAGE,
          HONEST.grindNonce,
        ),
      );
    });
  });

  // -------------------------------------------------------------------------
  // surface
  // -------------------------------------------------------------------------
  describe('surface', () => {
    const code = codeLines(MODULE_SOURCE);

    it('exposes Signature { r: JubjubPoint, s: Field, grindNonce: Uint<64> }', () => {
      const raw = readFileSync(
        new URL(
          `../../../../artifacts/${ARTIFACT}/compiler/contract-info.json`,
          import.meta.url,
        ),
        'utf8',
      );
      // `maxval` exceeds double precision, so quote it before parsing.
      const info: {
        circuits: { name: string; arguments: { name: string }[] }[];
      } = JSON.parse(
        raw.replace(/("maxval":\s*)(\d+)/g, '$1"$2"'),
        (key, value) => (key === 'maxval' ? BigInt(value) : value),
      );
      const verifyCircuit = info.circuits.find(
        ({ name }) => name === 'verifyOfBytes32',
      );

      expect(
        verifyCircuit?.arguments.find(({ name }) => name === 'signature'),
      ).toStrictEqual({
        name: 'signature',
        type: {
          'type-name': 'Struct',
          name: 'Signature',
          elements: [
            { name: 'r', type: { 'type-name': 'JubjubPoint' } },
            { name: 's', type: { 'type-name': 'Field' } },
            {
              name: 'grindNonce',
              type: { 'type-name': 'Uint', maxval: 2n ** 64n - 1n },
            },
          ],
        },
      });
    });

    it('exports challenge, validatePublicKey and verify only', () => {
      expect(code.filter((line) => line.startsWith('export '))).toStrictEqual([
        'export struct Signature {',
        'export pure circuit verify<D, M>(',
        'export pure circuit challenge<D, M>(',
        'export pure circuit validatePublicKey(pk: JubjubPoint): [] {',
      ]);
    });

    it('declares every circuit pure', () => {
      expect(code.filter((line) => /\bcircuit\b/.test(line))).toStrictEqual([
        'export pure circuit verify<D, M>(',
        'export pure circuit challenge<D, M>(',
        'pure circuit verifyForChallenge(',
        'export pure circuit validatePublicKey(pk: JubjubPoint): [] {',
      ]);
    });

    it('declares no witness, no ledger and no disclose', () => {
      expect(
        code.filter((line) => /\b(witness|ledger|disclose)\b/.test(line)),
      ).toStrictEqual([]);
    });

    it('takes no secret key and no nonce scalar', () => {
      const parameters = readContractInfo(ARTIFACT).circuits.flatMap(
        ({ arguments: circuitArguments }) => circuitArguments,
      );

      expect(
        [...new Set(parameters.map(({ name }) => name))].sort(),
      ).toStrictEqual([
        'contractAddress',
        'domain',
        'grindNonce',
        'message',
        'pk',
        'r',
        'signature',
        'tag',
      ]);
      expect(JSON.stringify(parameters)).not.toContain('JubjubScalar');
    });

    it('keeps the challenge wrappers pure and the verifying wrappers provable', () => {
      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual([
        { name: 'challengeOfBytes32', pure: true, proof: false },
        {
          name: 'challengeOfDigestAndNonceWithAddressDomain',
          pure: true,
          proof: false,
        },
        { name: 'challengeOfEncodingSample', pure: true, proof: false },
        { name: 'challengeWithAddressDomain', pure: true, proof: false },
        { name: 'challengeWithBytes21Domain', pure: true, proof: false },
        { name: 'challengeWithNoDomain', pure: true, proof: false },
        { name: 'validatePublicKey', pure: false, proof: true },
        { name: 'verifyOfBytes32', pure: false, proof: true },
        {
          name: 'verifyOfDigestAndNonceWithAddressDomain',
          pure: false,
          proof: true,
        },
        { name: 'verifyOfEncodingSample', pure: false, proof: true },
        { name: 'verifyWithAddressDomain', pure: false, proof: true },
        { name: 'verifyWithBytes21Domain', pure: false, proof: true },
        { name: 'verifyWithNoDomain', pure: false, proof: true },
      ]);
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('leaves the mock with no exported ledger state', async () => {
      await contract.validatePublicKey(SIGNER.publicKey);

      expect(await contract.getPublicState()).toStrictEqual({});
    });
  });
});
