import {
  type CompactType,
  CompactTypeBoolean,
  CompactTypeBytes,
  CompactTypeField,
  CompactTypeJubjubPoint,
  CompactTypeUnsignedInteger,
  CompactTypeVector,
  ecMulGenerator,
  type JubjubPoint,
  persistentHash,
} from '@midnightntwrk/compact-runtime-v1';
import { jubjub } from '@noble/curves/misc.js';
import { describe, expect, it } from 'vitest';
import {
  addPoints,
  CHALLENGE_TOP_BYTE_BOUND,
  challengeBytes,
  concatBytes,
  encodeBoolean,
  encodeEither,
  encodeField,
  encodeMaybe,
  encodePoint,
  encodeUint,
  GENERATOR,
  grind,
  groundTamper,
  IDENTITY,
  isGround,
  JUBJUB_FIELD_MODULUS,
  JUBJUB_SUBGROUP_ORDER,
  keyPairFromSeed,
  littleEndianToBigInt,
  mixedOrderPoint,
  mulGenerator,
  mulPoint,
  negatePoint,
  pad,
  response,
  scalarFromSeed,
  sha256,
  sign,
  torsionPoint,
} from '../jubjubSchnorr.js';

/**
 * The signer the `JubjubSchnorr` suites trust. Its value is independence from
 * the runtime, so these cases check it against the runtime once, here.
 */

/** A struct or tuple descriptor: fields concatenated, as the compiler emits them. */
const structType = <T>(
  fields: readonly (readonly [CompactType<never>, (value: T) => unknown])[],
): CompactType<T> => ({
  alignment: () => fields.flatMap(([type]) => type.alignment()),
  toValue: (value) =>
    fields.flatMap(([type, read]) =>
      (type as CompactType<unknown>).toValue(read(value)),
    ),
  fromValue: () => {
    throw new Error('not decoded in these tests');
  },
});

const field = <T>(type: CompactType<unknown>, read: (value: T) => unknown) =>
  [type as CompactType<never>, read] as const;

const BYTES_32 = new CompactTypeBytes(32);
const UINT_64 = new CompactTypeUnsignedInteger(2n ** 64n - 1n, 8);

const DOMAIN = pad(32, 'jubjubSchnorr fixture');
const MESSAGE = pad(32, 'message');
const SIGNER = keyPairFromSeed('jubjubSchnorr fixture/secret key');
const NONCE = scalarFromSeed('jubjubSchnorr fixture/nonce');

const onCurve = (point: JubjubPoint): boolean => {
  try {
    jubjub.Point.fromAffine(point).assertValidity();
    return true;
  } catch {
    return false;
  }
};

describe('jubjubSchnorr fixtures', () => {
  describe('constants', () => {
    it('uses the generator of ecMulGenerator', () => {
      expect(GENERATOR).toStrictEqual(ecMulGenerator(1n));
      expect(mulGenerator(1n)).toStrictEqual(ecMulGenerator(1n));
    });

    it('differs from the base point of noble', () => {
      const { x, y } = jubjub.Point.BASE.toAffine();

      expect({ x, y }).not.toStrictEqual(GENERATOR);
    });

    it('has the Jubjub subgroup order', () => {
      expect(JUBJUB_SUBGROUP_ORDER).toBe(jubjub.Point.Fn.ORDER);
      expect(JUBJUB_FIELD_MODULUS).toBe(jubjub.Point.Fp.ORDER);
    });

    it('places the subgroup order under the top-byte bound, and the bound under the field modulus', () => {
      expect(JUBJUB_SUBGROUP_ORDER >> 248n).toBe(14n);
      expect(CHALLENGE_TOP_BYTE_BOUND).toBe(15n * 2n ** 248n);
      expect(CHALLENGE_TOP_BYTE_BOUND).toBeLessThan(JUBJUB_FIELD_MODULUS);
    });

    it('uses (0, 1) as the identity', () => {
      expect(IDENTITY).toStrictEqual(ecMulGenerator(0n));
    });
  });

  describe('curve arithmetic', () => {
    it('matches ecMulGenerator for small and boundary scalars', () => {
      for (const scalar of [0n, 2n, 5n, JUBJUB_SUBGROUP_ORDER - 1n]) {
        expect(mulGenerator(scalar)).toStrictEqual(ecMulGenerator(scalar));
      }
    });

    it('negates a point by its x coordinate', () => {
      expect(
        addPoints(SIGNER.publicKey, negatePoint(SIGNER.publicKey)),
      ).toStrictEqual(IDENTITY);
    });
  });

  describe('encoding', () => {
    const point = mulGenerator(7n);

    it('encodes each Compact type as persistentHash does', () => {
      const cases: readonly (readonly [string, Uint8Array, Uint8Array])[] = [
        ['Bytes<32>', persistentHash(BYTES_32, MESSAGE), MESSAGE],
        [
          'Bytes<21>',
          persistentHash(new CompactTypeBytes(21), pad(21, 'tag')),
          pad(21, 'tag'),
        ],
        [
          'JubjubPoint',
          persistentHash(CompactTypeJubjubPoint, point),
          encodePoint(point),
        ],
        [
          'Field',
          persistentHash(CompactTypeField, JUBJUB_FIELD_MODULUS - 1n),
          encodeField(JUBJUB_FIELD_MODULUS - 1n),
        ],
        [
          'Uint<8>',
          persistentHash(new CompactTypeUnsignedInteger(255n, 1), 7n),
          encodeUint(7n, 1),
        ],
        [
          'Uint<16>',
          persistentHash(new CompactTypeUnsignedInteger(65535n, 2), 0x0102n),
          encodeUint(0x0102n, 2),
        ],
        [
          'Uint<32>',
          persistentHash(new CompactTypeUnsignedInteger(2n ** 32n - 1n, 4), 5n),
          encodeUint(5n, 4),
        ],
        [
          'Uint<64>',
          persistentHash(UINT_64, 2n ** 64n - 1n),
          encodeUint(2n ** 64n - 1n, 8),
        ],
        [
          'Uint<128>',
          persistentHash(
            new CompactTypeUnsignedInteger(2n ** 128n - 1n, 16),
            2n ** 100n + 3n,
          ),
          encodeUint(2n ** 100n + 3n, 16),
        ],
        [
          'Boolean',
          persistentHash(CompactTypeBoolean, true),
          encodeBoolean(true),
        ],
        [
          'Vector<3, Uint<16>>',
          persistentHash(
            new CompactTypeVector(3, new CompactTypeUnsignedInteger(65535n, 2)),
            [1n, 2n, 3n],
          ),
          concatBytes(encodeUint(1n, 2), encodeUint(2n, 2), encodeUint(3n, 2)),
        ],
      ];

      for (const [typeName, runtimeDigest, encoded] of cases) {
        expect([typeName, runtimeDigest]).toStrictEqual([
          typeName,
          sha256(encoded),
        ]);
      }
    });

    it('encodes Maybe as the flag then the value, present or not', () => {
      const maybeType = structType<{ isSome: boolean; value: bigint }>([
        field(CompactTypeBoolean, (maybe) => maybe.isSome),
        field(UINT_64, (maybe) => maybe.value),
      ]);

      expect(
        persistentHash(maybeType, { isSome: true, value: 9n }),
      ).toStrictEqual(sha256(encodeMaybe(true, encodeUint(9n, 8))));
      expect(
        persistentHash(maybeType, { isSome: false, value: 0n }),
      ).toStrictEqual(sha256(encodeMaybe(false, encodeUint(0n, 8))));
    });

    it('encodes Either as the flag then both arms', () => {
      const eitherType = structType<{
        isLeft: boolean;
        left: Uint8Array;
        right: Uint8Array;
      }>([
        field(CompactTypeBoolean, (either) => either.isLeft),
        field(BYTES_32, (either) => either.left),
        field(BYTES_32, (either) => either.right),
      ]);
      const zero = new Uint8Array(32);

      expect(
        persistentHash(eitherType, {
          isLeft: true,
          left: MESSAGE,
          right: zero,
        }),
      ).toStrictEqual(sha256(encodeEither(true, MESSAGE, zero)));
      expect(
        persistentHash(eitherType, {
          isLeft: false,
          left: zero,
          right: MESSAGE,
        }),
      ).toStrictEqual(sha256(encodeEither(false, zero, MESSAGE)));
    });

    it('lays out the challenge as persistentHash over [domain, r, pk, message, grindNonce]', () => {
      const challengeType = structType<{
        domain: Uint8Array;
        r: JubjubPoint;
        pk: JubjubPoint;
        message: Uint8Array;
        grindNonce: bigint;
      }>([
        field(BYTES_32, (tuple) => tuple.domain),
        field(CompactTypeJubjubPoint, (tuple) => tuple.r),
        field(CompactTypeJubjubPoint, (tuple) => tuple.pk),
        field(BYTES_32, (tuple) => tuple.message),
        field(UINT_64, (tuple) => tuple.grindNonce),
      ]);
      const r = mulGenerator(NONCE);

      expect(
        challengeBytes(DOMAIN, r, SIGNER.publicKey, MESSAGE, 258n),
      ).toStrictEqual(
        persistentHash(challengeType, {
          domain: DOMAIN,
          r,
          pk: SIGNER.publicKey,
          message: MESSAGE,
          grindNonce: 258n,
        }),
      );
    });

    it('refuses a value wider than its type', () => {
      expect(() => encodeUint(256n, 1)).toThrow(RangeError);
    });
  });

  describe('keys', () => {
    it('derives the same key pair for the same seed', () => {
      expect(keyPairFromSeed('jubjubSchnorr fixture/secret key')).toStrictEqual(
        SIGNER,
      );
    });

    it('derives a secret key in [1, r_J) and its public key', () => {
      expect(SIGNER.secretKey).toBeGreaterThanOrEqual(1n);
      expect(SIGNER.secretKey).toBeLessThan(JUBJUB_SUBGROUP_ORDER);
      expect(SIGNER.publicKey).toStrictEqual(ecMulGenerator(SIGNER.secretKey));
    });

    it('derives distinct scalars for distinct seeds', () => {
      expect(scalarFromSeed('a')).not.toBe(scalarFromSeed('b'));
    });
  });

  describe('grind', () => {
    const r = mulGenerator(NONCE);
    const grindNonce = grind(DOMAIN, r, SIGNER.publicKey, MESSAGE);

    it('returns the first grind nonce whose digest is below the subgroup order', () => {
      expect(
        isGround(
          challengeBytes(DOMAIN, r, SIGNER.publicKey, MESSAGE, grindNonce),
        ),
      ).toBe(true);
      for (let earlier = 0n; earlier < grindNonce; earlier++) {
        expect(
          isGround(
            challengeBytes(DOMAIN, r, SIGNER.publicKey, MESSAGE, earlier),
          ),
        ).toBe(false);
      }
    });

    it('starts the search at the given grind nonce', () => {
      const later = grind(
        DOMAIN,
        r,
        SIGNER.publicKey,
        MESSAGE,
        grindNonce + 1n,
      );

      expect(later).toBeGreaterThan(grindNonce);
      expect(
        isGround(challengeBytes(DOMAIN, r, SIGNER.publicKey, MESSAGE, later)),
      ).toBe(true);
    });

    it('returns the first grind nonce the given rule accepts', () => {
      const atOrAboveModulus = (digest: Uint8Array) =>
        littleEndianToBigInt(digest) >= JUBJUB_FIELD_MODULUS;
      const found = grind(
        DOMAIN,
        r,
        SIGNER.publicKey,
        MESSAGE,
        0n,
        atOrAboveModulus,
      );

      expect(
        atOrAboveModulus(
          challengeBytes(DOMAIN, r, SIGNER.publicKey, MESSAGE, found),
        ),
      ).toBe(true);
      for (let earlier = 0n; earlier < found; earlier++) {
        expect(
          atOrAboveModulus(
            challengeBytes(DOMAIN, r, SIGNER.publicKey, MESSAGE, earlier),
          ),
        ).toBe(false);
      }
    });

    it('returns the first tampered input with a digest below the subgroup order', () => {
      const tampered = groundTamper(
        (counter) => pad(32, `tampered ${counter}`),
        (message) =>
          challengeBytes(DOMAIN, r, SIGNER.publicKey, message, grindNonce),
      );

      expect(
        isGround(
          challengeBytes(DOMAIN, r, SIGNER.publicKey, tampered, grindNonce),
        ),
      ).toBe(true);
    });
  });

  describe('sign', () => {
    const signed = sign(DOMAIN, SIGNER.secretKey, MESSAGE, NONCE);

    it('is deterministic for the same inputs', () => {
      expect(sign(DOMAIN, SIGNER.secretKey, MESSAGE, NONCE)).toStrictEqual(
        signed,
      );
    });

    it('returns R = k * G, the first ground grind nonce and its digest', () => {
      expect(signed.signature.r).toStrictEqual(ecMulGenerator(NONCE));
      expect(signed.signature.grindNonce).toBe(
        grind(DOMAIN, signed.signature.r, SIGNER.publicKey, MESSAGE),
      );
      expect(signed.challenge).toStrictEqual(
        challengeBytes(
          DOMAIN,
          signed.signature.r,
          SIGNER.publicKey,
          MESSAGE,
          signed.signature.grindNonce,
        ),
      );
    });

    it('satisfies s * G == R + c * pk', () => {
      const c = littleEndianToBigInt(signed.challenge);

      expect(signed.signature.s).toBeLessThan(JUBJUB_SUBGROUP_ORDER);
      expect(mulGenerator(signed.signature.s)).toStrictEqual(
        addPoints(signed.signature.r, mulPoint(SIGNER.publicKey, c)),
      );
    });

    it('responds over the challenge reduced modulo r_J', () => {
      const digest = encodeField(JUBJUB_SUBGROUP_ORDER + 3n);

      expect(response(NONCE, SIGNER.secretKey, digest)).toBe(
        (NONCE + 3n * SIGNER.secretKey) % JUBJUB_SUBGROUP_ORDER,
      );
    });
  });

  describe('malformed points', () => {
    for (const order of [2, 4, 8] as const) {
      it(`builds a point of order ${order} on the curve`, () => {
        const torsion = torsionPoint(order);

        expect(onCurve(torsion)).toBe(true);
        expect(mulPoint(torsion, BigInt(order))).toStrictEqual(IDENTITY);
        expect(mulPoint(torsion, BigInt(order / 2))).not.toStrictEqual(
          IDENTITY,
        );
      });

      it(`builds a mixed-order point from a key and a point of order ${order}`, () => {
        const mixed = mixedOrderPoint(SIGNER.publicKey, order);

        expect(onCurve(mixed)).toBe(true);
        expect(jubjub.Point.fromAffine(mixed).isTorsionFree()).toBe(false);
        expect(jubjub.Point.fromAffine(mixed).isSmallOrder()).toBe(false);
      });
    }

    it('pins the order-2 point as (0, p - 1)', () => {
      expect(torsionPoint(2)).toStrictEqual({
        x: 0n,
        y: JUBJUB_FIELD_MODULUS - 1n,
      });
    });
  });
});
