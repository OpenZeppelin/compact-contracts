import { createHash } from 'node:crypto';
import { jubjub } from '@noble/curves/misc.js';

/**
 * An independent signer for `crypto/signature/JubjubSchnorr`. Curve arithmetic
 * is `@noble/curves`, the challenge is `node:crypto` SHA-256 over bytes
 * concatenated by hand. Nothing here comes from the Midnight runtime.
 *
 * Keys and nonces derive from ASCII seeds, so every value is reproducible.
 */

/** A Jubjub point in affine coordinates, the shape of the circuits' `JubjubPoint`. */
export interface AffinePoint {
  readonly x: bigint;
  readonly y: bigint;
}

/** The module's `Signature`. */
export interface Signature {
  readonly r: AffinePoint;
  readonly s: bigint;
  readonly grindNonce: bigint;
}

/** A secret scalar in `[1, r_J)` and its public key. */
export interface KeyPair {
  readonly secretKey: bigint;
  readonly publicKey: AffinePoint;
}

/** A signature and the digest it was ground for. */
export interface SignedChallenge {
  readonly signature: Signature;
  readonly challenge: Uint8Array;
}

/** The base field modulus `p`, BLS12-381's scalar field order. */
export const JUBJUB_FIELD_MODULUS =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n;

/** The prime subgroup order `r_J`. */
export const JUBJUB_SUBGROUP_ORDER =
  6554484396890773809930967563523245729705921265872317281365359162392183254199n;

/** `15 * 2^248`: a digest with top byte below 15 is below it, and below `p`. */
export const CHALLENGE_TOP_BYTE_BOUND = 15n << 248n;

/** `ecMulGenerator(1)`. Not noble's `jubjub.Point.BASE`. */
export const GENERATOR: AffinePoint = {
  x: 28336281903124990867587793011069573392383982287722241916350956173377953689573n,
  y: 39385640392217313770878525135509063452020585410343666726093009378539878503883n,
};

/** The identity point, `default<JubjubPoint>`. */
export const IDENTITY: AffinePoint = { x: 0n, y: 1n };

const Point = jubjub.Point;
const BASE = Point.fromAffine(GENERATOR);

const toAffine = (point: InstanceType<typeof Point>): AffinePoint => {
  const { x, y } = point.toAffine();
  return { x, y };
};

/** `scalar * G`, for any scalar in `[0, r_J)`. */
export const mulGenerator = (scalar: bigint): AffinePoint =>
  toAffine(BASE.multiplyUnsafe(scalar));

/** `scalar * point`. Unchecked: works on torsion and mixed-order points. */
export const mulPoint = (point: AffinePoint, scalar: bigint): AffinePoint =>
  toAffine(Point.fromAffine(point).multiplyUnsafe(scalar));

/** `left + right`. Unchecked: works on torsion and mixed-order points. */
export const addPoints = (left: AffinePoint, right: AffinePoint): AffinePoint =>
  toAffine(Point.fromAffine(left).add(Point.fromAffine(right)));

/** `(p - x, y)`: the negation, a different valid point. */
export const negatePoint = (point: AffinePoint): AffinePoint => ({
  x: (JUBJUB_FIELD_MODULUS - point.x) % JUBJUB_FIELD_MODULUS,
  y: point.y,
});

/** The parts joined with no framing, as `persistentHash` lays out a tuple. */
export const concatBytes = (...parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

/** Compact's `pad(length, label)`: the ASCII bytes, then zeros. */
export const pad = (length: number, label: string): Uint8Array => {
  const out = new Uint8Array(length);
  out.set(new TextEncoder().encode(label));
  return out;
};

/** `Uint<n>` in `byteWidth = ceil(n / 8)` bytes, `Field` in 32: little-endian. */
export const encodeUint = (value: bigint, byteWidth: number): Uint8Array => {
  if (value < 0n || value >> BigInt(8 * byteWidth) !== 0n) {
    throw new RangeError(`${value} does not fit in ${byteWidth} bytes`);
  }
  const out = new Uint8Array(byteWidth);
  let rest = value;
  for (let index = 0; index < byteWidth; index++) {
    out[index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
};

/** `Field`: 32 bytes little-endian. */
export const encodeField = (value: bigint): Uint8Array => encodeUint(value, 32);

/** `JubjubPoint`: `x` then `y`, each a `Field`. */
export const encodePoint = (point: AffinePoint): Uint8Array =>
  concatBytes(encodeField(point.x), encodeField(point.y));

/** `Boolean`: one byte, 1 or 0. */
export const encodeBoolean = (value: boolean): Uint8Array =>
  Uint8Array.of(value ? 1 : 0);

/** `Maybe<T>`: the flag, then the value, present or not. */
export const encodeMaybe = (isSome: boolean, value: Uint8Array): Uint8Array =>
  concatBytes(encodeBoolean(isSome), value);

/** `Either<A, B>`: the flag (1 for left), then both arms. */
export const encodeEither = (
  isLeft: boolean,
  left: Uint8Array,
  right: Uint8Array,
): Uint8Array => concatBytes(encodeBoolean(isLeft), left, right);

/** The bytes read as a little-endian integer. */
export const littleEndianToBigInt = (bytes: Uint8Array): bigint =>
  bytes.reduceRight((acc, byte) => (acc << 8n) | BigInt(byte), 0n);

/** SHA-256 over the parts concatenated. */
export const sha256 = (...parts: readonly Uint8Array[]): Uint8Array =>
  new Uint8Array(
    createHash('sha256')
      .update(concatBytes(...parts))
      .digest(),
  );

/**
 * `SHA-256(domain | enc(r) | enc(pk) | message | le64(grindNonce))`. `domain`
 * and `message` are already encoded.
 */
export const challengeBytes = (
  domain: Uint8Array,
  r: AffinePoint,
  pk: AffinePoint,
  message: Uint8Array,
  grindNonce: bigint,
): Uint8Array =>
  sha256(
    domain,
    encodePoint(r),
    encodePoint(pk),
    message,
    encodeUint(grindNonce, 8),
  );

/** Whether a digest, read little-endian, is below `r_J`. */
export const isGround = (digest: Uint8Array): boolean =>
  littleEndianToBigInt(digest) < JUBJUB_SUBGROUP_ORDER;

/** A scalar in `[1, r_J)` from 512 bits of SHA-256 over the seed. */
export const scalarFromSeed = (seed: string): bigint => {
  const label = new TextEncoder().encode(seed);
  const wide =
    littleEndianToBigInt(sha256(label, pad(1, '0'))) |
    (littleEndianToBigInt(sha256(label, pad(1, '1'))) << 256n);
  return (wide % (JUBJUB_SUBGROUP_ORDER - 1n)) + 1n;
};

/** The key pair whose secret key is `scalarFromSeed(seed)`. */
export const keyPairFromSeed = (seed: string): KeyPair => {
  const secretKey = scalarFromSeed(seed);
  return { secretKey, publicKey: mulGenerator(secretKey) };
};

/**
 * The first grind nonce at or after `from` whose digest satisfies `accept`.
 * The default accepts a digest below `r_J`, as an honest signer does.
 */
export const grind = (
  domain: Uint8Array,
  r: AffinePoint,
  pk: AffinePoint,
  message: Uint8Array,
  from = 0n,
  accept: (digest: Uint8Array) => boolean = isGround,
): bigint => {
  for (let grindNonce = from; ; grindNonce++) {
    if (accept(challengeBytes(domain, r, pk, message, grindNonce))) {
      return grindNonce;
    }
  }
};

/** `(nonce + c * secretKey) mod r_J`, with `c` the digest reduced modulo `r_J`. */
export const response = (
  nonce: bigint,
  secretKey: bigint,
  challenge: Uint8Array,
): bigint =>
  (nonce +
    (littleEndianToBigInt(challenge) % JUBJUB_SUBGROUP_ORDER) * secretKey) %
  JUBJUB_SUBGROUP_ORDER;

/**
 * Signs `message` under `domain`, both already encoded, grinding from
 * `firstGrindNonce`. Follows the module's `@notice Signer`.
 */
export const sign = (
  domain: Uint8Array,
  secretKey: bigint,
  message: Uint8Array,
  nonce: bigint,
  firstGrindNonce = 0n,
): SignedChallenge => {
  const pk = mulGenerator(secretKey);
  const r = mulGenerator(nonce);
  const grindNonce = grind(domain, r, pk, message, firstGrindNonce);
  const challenge = challengeBytes(domain, r, pk, message, grindNonce);
  return {
    signature: { r, s: response(nonce, secretKey, challenge), grindNonce },
    challenge,
  };
};

/**
 * The first `tamper(counter)` whose `challengeOf` digest is below `r_J`, so a
 * rejection of it reaches the equation rather than the challenge bound.
 */
export const groundTamper = <T>(
  tamper: (counter: bigint) => T,
  challengeOf: (input: T) => Uint8Array,
): T => {
  for (let counter = 0n; ; counter++) {
    const input = tamper(counter);
    if (isGround(challengeOf(input))) {
      return input;
    }
  }
};

/** Off the curve: `-x^2 + y^2 != 1 + d * x^2 * y^2`. */
export const OFF_CURVE_POINT: AffinePoint = { x: 1n, y: 1n };

/**
 * Encodings of the identity that compare unequal to `(0, 1)`: the dry runtime
 * decodes a point from `y` and the parity of `x`.
 */
export const IDENTITY_ALIASES: readonly AffinePoint[] = [
  { x: 2n, y: 1n },
  { x: 4n, y: 1n },
];

/** The curve point with this `y` and the root `x` noble returns, if any. */
const pointFromY = (y: bigint): AffinePoint | undefined => {
  const { Fp } = Point;
  const { d } = Point.CURVE();
  const xSquared = Fp.div(
    Fp.sub(Fp.sqr(y), 1n),
    Fp.add(1n, Fp.mul(d, Fp.sqr(y))),
  );
  try {
    return { x: Fp.sqrt(xSquared), y };
  } catch {
    return undefined;
  }
};

const isIdentity = (point: AffinePoint): boolean =>
  point.x === IDENTITY.x && point.y === IDENTITY.y;

/** A point of order 8: the torsion part, `[r_J]P`, of the first `P` that has one. */
const ORDER_8_POINT: AffinePoint = (() => {
  for (let y = 2n; ; y++) {
    const candidate = pointFromY(y);
    if (candidate === undefined) continue;
    // noble's scalars stop below `r_J`.
    const torsion = addPoints(
      mulPoint(candidate, JUBJUB_SUBGROUP_ORDER - 1n),
      candidate,
    );
    if (!isIdentity(mulPoint(torsion, 4n))) {
      return torsion;
    }
  }
})();

/** A point of order 2, 4 or 8, outside the prime-order subgroup. */
export const torsionPoint = (order: 2 | 4 | 8): AffinePoint =>
  mulPoint(ORDER_8_POINT, BigInt(8 / order));

/** `point` plus a torsion point: on the curve, of order `order * r_J`. */
export const mixedOrderPoint = (
  point: AffinePoint,
  order: 2 | 4 | 8,
): AffinePoint => addPoints(point, torsionPoint(order));
