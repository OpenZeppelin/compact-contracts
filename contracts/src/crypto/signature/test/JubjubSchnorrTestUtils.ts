import { createHash } from 'node:crypto';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { it } from 'vitest';
import {
  type AffinePoint,
  concatBytes,
  encodeBoolean,
  encodeEither,
  encodeField,
  encodeMaybe,
  encodeUint,
  JUBJUB_FIELD_MODULUS,
  JUBJUB_SUBGROUP_ORDER,
} from '#test-utils/fixtures/jubjubSchnorr.js';
import {
  Choice,
  type EncodingSample,
} from './simulators/JubjubSchnorrSimulator.js';

/** The module's assert messages, by the check that raises each. */
export const REASON = {
  identityKey: 'JubjubSchnorr: identity public key',
  smallOrderKey: 'JubjubSchnorr: small-order public key',
  nonCanonicalKey: 'JubjubSchnorr: non-canonical public key',
  identityNonce: 'JubjubSchnorr: identity nonce point',
  nonCanonicalNonce: 'JubjubSchnorr: non-canonical nonce point',
  challenge: 'JubjubSchnorr: challenge not below subgroup order',
  nonCanonicalS: 'JubjubSchnorr: non-canonical s',
  invalid: 'JubjubSchnorr: invalid signature',
} as const;

/**
 * The dry runtime's trap on a point outside the prime-order subgroup. Dry only:
 * live reports a runtime fault as `Error executing circuit`.
 */
export const CURVE_GADGET_TRAP = /^unreachable$/m;

/** The dry runtime's fault on a point it cannot decode. Dry only, as above. */
export const POINT_DECODE_FAULT =
  /failed to decode for built-in type EmbeddedGroupAffine/;

// ---------------------------------------------------------------------------
// Points
// ---------------------------------------------------------------------------

export const TORSION_ORDERS = [2, 4, 8] as const;

// The trap patterns name dry-runtime faults only.
export const itDryOnly = it.skipIf(isLiveBackend());

/** `(x + shift, y)`: another encoding of the point the dry runtime decodes from `y`. */
export const shiftX = (point: AffinePoint, shift: bigint): AffinePoint => ({
  x:
    (((point.x + shift) % JUBJUB_FIELD_MODULUS) + JUBJUB_FIELD_MODULUS) %
    JUBJUB_FIELD_MODULUS,
  y: point.y,
});

// ---------------------------------------------------------------------------
// Generators, each pinned to the circuit's own type
// ---------------------------------------------------------------------------

/** A secret key or a nonce scalar: `[1, r_J)`. */
export const scalar = () =>
  fc.bigInt({ min: 1n, max: JUBJUB_SUBGROUP_ORDER - 1n });

/** `Bytes<32>`. */
export const bytes32 = () => fc.uint8Array({ minLength: 32, maxLength: 32 });

/** `Uint<64>`. */
export const grindNonce = () => fc.bigInt({ min: 0n, max: 2n ** 64n - 1n });

/** An x coordinate below `p`. */
export const fieldElement = () =>
  fc.bigInt({ min: 0n, max: JUBJUB_FIELD_MODULUS - 1n });

export const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

// Grinding in the dry evaluator takes seconds per property. Live keeps its
// project timeout.
export const TIMEOUT = isLiveBackend() ? undefined : 60_000;

// ---------------------------------------------------------------------------
// SHA-256 reference, laid out by hand and independent of the signing fixture
// ---------------------------------------------------------------------------

export const fromHex = (value: string): Uint8Array =>
  new Uint8Array(Buffer.from(value, 'hex'));

export const ascii = (value: string): Uint8Array =>
  new Uint8Array(Buffer.from(value, 'ascii'));

export const pad32 = (label: string): Uint8Array => {
  const out = new Uint8Array(32);
  out.set(ascii(label));
  return out;
};

export const littleEndian = (value: bigint, width: number): Uint8Array => {
  const out = new Uint8Array(width);
  let rest = value;
  for (let index = 0; index < width; index++) {
    out[index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
};

export const fromLittleEndian = (bytes: Uint8Array): bigint =>
  bytes.reduceRight((acc, byte) => (acc << 8n) | BigInt(byte), 0n);

/** A point as 32-byte little-endian `x`, then `y`. */
export const pointBytes = (value: AffinePoint): Uint8Array[] => [
  littleEndian(value.x, 32),
  littleEndian(value.y, 32),
];

/** `Uint<bits>`: `ceil(bits / 8)` bytes little-endian. */
export const uint = (value: bigint, bits: number): Uint8Array =>
  littleEndian(value, Math.ceil(bits / 8));

export const flag = (value: boolean): Uint8Array =>
  Uint8Array.of(value ? 1 : 0);

/** SHA-256 over `parts`, concatenated with no framing. */
export const sha256 = (parts: readonly Uint8Array[]): Uint8Array => {
  const hash = createHash('sha256');
  for (const part of parts) {
    hash.update(part);
  }
  return new Uint8Array(hash.digest());
};

/** `SHA-256(domain | R | pk | message | le64(grindNonce))`. */
export const challengeReference = (
  domain: readonly Uint8Array[],
  r: AffinePoint,
  pk: AffinePoint,
  message: readonly Uint8Array[],
  grindNonce: bigint,
): Uint8Array =>
  sha256([
    ...domain,
    ...pointBytes(r),
    ...pointBytes(pk),
    ...message,
    littleEndian(grindNonce, 8),
  ]);

// ---------------------------------------------------------------------------
// EncodingSample
// ---------------------------------------------------------------------------

export const SOME_AND_LEFT: EncodingSample = {
  flag: true,
  bit: 1n,
  tenBits: 0x2a5n,
  wide: (1n << 199n) | 0x1234n,
  field: (1n << 250n) + 7n,
  choice: Choice.third,
  maybe: { is_some: true, value: 9n },
  either: {
    is_left: true,
    left: new Uint8Array(32).fill(0x11),
    right: { bytes: new Uint8Array(32).fill(0x22) },
  },
  vector: [1n, 0x0203n, 0xffffn],
  pair: [ascii('pair'), 7n],
};

/** The mock's `EncodingSample` laid out by the signing fixture's encoders. */
export const encodeSampleWithFixture = (sample: EncodingSample): Uint8Array =>
  concatBytes(
    encodeBoolean(sample.flag),
    encodeUint(sample.bit, 1),
    encodeUint(sample.tenBits, 2),
    encodeUint(sample.wide, 25),
    encodeField(sample.field),
    encodeUint(BigInt(sample.choice), 1),
    encodeMaybe(sample.maybe.is_some, encodeUint(sample.maybe.value, 8)),
    encodeEither(
      sample.either.is_left,
      sample.either.left,
      sample.either.right.bytes,
    ),
    ...sample.vector.map((element) => encodeUint(element, 2)),
    sample.pair[0],
    encodeUint(sample.pair[1], 1),
  );
