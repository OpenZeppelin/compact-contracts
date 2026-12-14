/**
 * Compatibility claims for the JubjubSchnorr module.
 *
 * The challenge layout `[domain, R, pk, message, grindNonce]` is wire format:
 * every signature a wallet has made stops verifying if it changes. This suite
 * pins it against a SHA-256 reference written here and recorded vectors.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX, in order of likelihood:
 *
 *   1. Revert. Most failures are accidental.
 *   2. Accept deliberately. Pre-release nothing is deployed to break.
 *      Regenerate in the same commit and say so.
 *   3. Post-release, it is a breaking change needing a migration.
 *
 * Never regenerate a value without deciding which of the three it is.
 * Vectors V2 and V3 were recorded by another implementation and are never regenerated.
 */

import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type AffinePoint,
  concatBytes,
  encodeBoolean,
  encodeEither,
  encodeField,
  encodeMaybe,
  encodeUint,
  JUBJUB_SUBGROUP_ORDER,
  keyPairFromSeed,
  scalarFromSeed,
  sign,
} from '#test-utils/fixtures/jubjubSchnorr.js';
import { bytesToHex } from '#test-utils/fixtures/zswap.js';
import { REASON } from './JubjubSchnorrTestUtils.js';
import {
  Choice,
  type EncodingSample,
  JubjubSchnorrSimulator,
} from './simulators/JubjubSchnorrSimulator.js';

// ---------------------------------------------------------------------------
// Reference
// ---------------------------------------------------------------------------

const fromHex = (value: string): Uint8Array =>
  new Uint8Array(Buffer.from(value, 'hex'));

const ascii = (value: string): Uint8Array =>
  new Uint8Array(Buffer.from(value, 'ascii'));

const pad32 = (label: string): Uint8Array => {
  const out = new Uint8Array(32);
  out.set(ascii(label));
  return out;
};

const littleEndian = (value: bigint, width: number): Uint8Array => {
  const out = new Uint8Array(width);
  let rest = value;
  for (let index = 0; index < width; index++) {
    out[index] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
};

const fromLittleEndian = (bytes: Uint8Array): bigint =>
  bytes.reduceRight((acc, byte) => (acc << 8n) | BigInt(byte), 0n);

/** A point as 32-byte little-endian `x`, then `y`. */
const point = (value: AffinePoint): Uint8Array[] => [
  littleEndian(value.x, 32),
  littleEndian(value.y, 32),
];

/** `SHA-256(domain | R | pk | message | le64(grindNonce))`, laid out by hand. */
const reference = (
  domain: readonly Uint8Array[],
  r: AffinePoint,
  pk: AffinePoint,
  message: readonly Uint8Array[],
  grindNonce: bigint,
): Uint8Array => {
  const hash = createHash('sha256');
  for (const part of [
    ...domain,
    ...point(r),
    ...point(pk),
    ...message,
    littleEndian(grindNonce, 8),
  ]) {
    hash.update(part);
  }
  return new Uint8Array(hash.digest());
};

/** `Uint<bits>`: `ceil(bits / 8)` bytes little-endian. */
const uint = (value: bigint, bits: number): Uint8Array =>
  littleEndian(value, Math.ceil(bits / 8));

const flag = (value: boolean): Uint8Array => Uint8Array.of(value ? 1 : 0);

/** The mock's `EncodingSample`, laid out from the module's encoding table. */
const encodeSample = (sample: EncodingSample): Uint8Array[] => [
  flag(sample.flag),
  uint(sample.bit, 1),
  uint(sample.tenBits, 10),
  uint(sample.wide, 200),
  littleEndian(sample.field, 32),
  Uint8Array.of(sample.choice),
  flag(sample.maybe.is_some),
  uint(sample.maybe.value, 64),
  flag(sample.either.is_left),
  sample.either.left,
  sample.either.right.bytes,
  ...sample.vector.map((element) => uint(element, 16)),
  sample.pair[0],
  uint(sample.pair[1], 8),
];

const SOME_AND_LEFT: EncodingSample = {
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

const NONE_AND_RIGHT: EncodingSample = {
  ...SOME_AND_LEFT,
  flag: false,
  bit: 0n,
  choice: Choice.second,
  maybe: { is_some: false, value: 9n },
  either: { ...SOME_AND_LEFT.either, is_left: false },
};

/** The same layout from the signing fixture's encoders. */
const encodeSampleWithFixture = (sample: EncodingSample): Uint8Array =>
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

// ---------------------------------------------------------------------------
// V1: this library's signer, recorded
// ---------------------------------------------------------------------------

const V1 = {
  domain: pad32('JubjubSchnorr:vector'),
  message: fromHex(
    'c0d64b85a500563fd5027c1595fbb975895dc053f5de71baaf5a5c00c8beb505',
  ),
  secretKeySeed: 'JubjubSchnorr/v1/secret-key',
  nonceSeed: 'JubjubSchnorr/v1/nonce/c',
  pk: {
    x: 46342806649261009681644790316945267060117213247721466548413366584589879725782n,
    y: 3985876642614681801037826635129716281177049185542576412167217299520579298267n,
  },
  r: {
    x: 703613713189165956144486587226227953699288932251466610824620349266997379395n,
    y: 44729021772224074448776346440143594720496542833946376391575339557675809017142n,
  },
  s: 649164659106053255019223747547423651788400846695214650979205996311625236179n,
  grindNonce: 3n,
  challenge: '25a8218087b43ba482f0fd1a89b4748e155a5a13eed7375658cda5ee4d594803',
} as const;

const V1_SIGNATURE = { r: V1.r, s: V1.s, grindNonce: V1.grindNonce };

// ---------------------------------------------------------------------------
// V2: recorded signature. midnightntwrk/passport at
// 6ac9ba766807bed17d1d1205b7f3152d6dfac8df,
// contract/evidence/signed-bootstrap/independent-vectors.json (Apache-2.0),
// `inputs.Q`, `outputs.intent`, `outputs.canonicalSignature`,
// `outputs.noncanonicalResponseAlias`, `outputs.challengeAt11`. Values only.
// ---------------------------------------------------------------------------

const V2 = {
  tag: ascii('mip-0013:boot:sig[v1]'),
  intent: fromHex(
    '7a90b9e5c61e0ec341d24a5a46b0d21412ed198c2590f135f7910b5fb16df66d',
  ),
  pk: {
    x: 46037580203438066765405229507649644425780970512522822336637661968249826130047n,
    y: 26189429486186784039799689203850934078756791903368248146476421754146336352630n,
  },
  r: {
    x: 47805549206756120863994733988949966563868680443409072344285414365387721651928n,
    y: 10883866336127360287053583923937114185802477515052223349661086820822299756070n,
  },
  s: 5828568084517561881516187476239241154365198933395029518171991536593230401697n,
  grindNonce: 7n,
  challenge:
    1165713616903512376303237495247848230873039786679005903634398307318646080338n,
  noncanonicalResponseAlias:
    12383052481408335691447155039762486884071120199267346799537350698985413655896n,
  challengeAt11:
    '72041d47906f45bc8cd1967f2976ea886973360ebbfe52343a0a96e537c06a5b',
} as const;

const V2_SIGNATURE = { r: V2.r, s: V2.s, grindNonce: V2.grindNonce };

// ---------------------------------------------------------------------------
// V3: recorded grant-arm challenge. midnightntwrk/passport at
// 6ac9ba766807bed17d1d1205b7f3152d6dfac8df,
// contract/src/tests/vectors/grants-v3.json, the `pinned` vector of
// `challenge_revoke_grant_with_jubjub` (Apache-2.0). Values only.
// ---------------------------------------------------------------------------

const V3 = {
  dst: fromHex(
    'c0acdfc5a8367218acf0ba2bbdf9a75aea8cdec1c010711342313086e6bb83d5',
  ),
  self: fromHex(
    '1111111111111111111111111111111111111111111111111111111111111111',
  ),
  sigR: {
    x: fromLittleEndian(
      fromHex(
        'dd1c0d6935aecc606473e78a773750b2c4adfdcab649fbc3042cee7d61dbf13e',
      ),
    ),
    y: fromLittleEndian(
      fromHex(
        '719af0e6e0c6d0aa680f3b7e97dee9c3cbc3a7815979f08e33a640fab8ca9a31',
      ),
    ),
  },
  pk: {
    x: fromLittleEndian(
      fromHex(
        'e56fd518a3fe2d515f37be7f655c3104eef572b1e37ed35ea31c123a67c4a53e',
      ),
    ),
    y: fromLittleEndian(
      fromHex(
        'cb550cd538ea0cc1138480408e6eaab9b36c613f0dd3f7784fdb6eea837b1357',
      ),
    ),
  },
  grantId: fromHex(
    '4ae08ed6716164139ef6b92475c5be989222f9abfa156e5fbd46dfba8dc91a55',
  ),
  authNonce: 2n,
  grindNonce: 0n,
  digest: '39ada728de82c98a398cc59ca2f48a8d7c837eea527018dd72cfe52b974a283c',
} as const;

let contract: JubjubSchnorrSimulator;

beforeAll(async () => {
  contract = await JubjubSchnorrSimulator.create();
});

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

describe('JubjubSchnorr compatibility: layout', () => {
  it('matches SHA-256 over the domain, nonce point, key, message and grind nonce', async () => {
    expect(
      await contract.challengeOfBytes32(
        V1.domain,
        V1.r,
        V1.pk,
        V1.message,
        V1.grindNonce,
      ),
    ).toStrictEqual(
      reference([V1.domain], V1.r, V1.pk, [V1.message], V1.grindNonce),
    );
  });

  it('hashes an unpadded domain at its own width', async () => {
    expect(
      await contract.challengeWithBytes21Domain(
        V2.tag,
        V2.r,
        V2.pk,
        V2.intent,
        V2.grindNonce,
      ),
    ).toStrictEqual(
      reference([V2.tag], V2.r, V2.pk, [V2.intent], V2.grindNonce),
    );
  });

  it('hashes a tag and contract address domain as the tag then the address', async () => {
    const address = { bytes: V3.self };

    expect(
      await contract.challengeWithAddressDomain(
        V1.domain,
        address,
        V1.r,
        V1.pk,
        V1.message,
        V1.grindNonce,
      ),
    ).toStrictEqual(
      reference([V1.domain, V3.self], V1.r, V1.pk, [V1.message], V1.grindNonce),
    );
  });

  it('hashes a struct message as its fields in order', async () => {
    expect(
      await contract.challengeOfDigestAndNonceWithAddressDomain(
        V3.dst,
        { bytes: V3.self },
        V3.sigR,
        V3.pk,
        { digest: V3.grantId, nonce: V3.authNonce },
        V3.grindNonce,
      ),
    ).toStrictEqual(
      reference(
        [V3.dst, V3.self],
        V3.sigR,
        V3.pk,
        [V3.grantId, littleEndian(V3.authNonce, 8)],
        V3.grindNonce,
      ),
    );
  });

  it('hashes a zero-width domain as no bytes', async () => {
    expect(
      await contract.challengeWithNoDomain(
        V1.r,
        V1.pk,
        V1.message,
        V1.grindNonce,
      ),
    ).toStrictEqual(reference([], V1.r, V1.pk, [V1.message], V1.grindNonce));
  });

  it('hashes every type of the encoding table as the module documents it', async () => {
    for (const sample of [SOME_AND_LEFT, NONE_AND_RIGHT]) {
      expect(concatBytes(...encodeSample(sample))).toStrictEqual(
        encodeSampleWithFixture(sample),
      );
      expect(
        await contract.challengeOfEncodingSample(
          V1.domain,
          V1.r,
          V1.pk,
          sample,
          V1.grindNonce,
        ),
      ).toStrictEqual(
        reference(
          [V1.domain],
          V1.r,
          V1.pk,
          encodeSample(sample),
          V1.grindNonce,
        ),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// V1
// ---------------------------------------------------------------------------

describe('JubjubSchnorr compatibility: pinned vector', () => {
  it('reproduces the pinned signature from its seeds', () => {
    const { secretKey, publicKey } = keyPairFromSeed(V1.secretKeySeed);
    const signed = sign(
      V1.domain,
      secretKey,
      V1.message,
      scalarFromSeed(V1.nonceSeed),
    );

    expect(publicKey).toStrictEqual(V1.pk);
    expect(signed.signature).toStrictEqual(V1_SIGNATURE);
    expect(bytesToHex(signed.challenge)).toBe(V1.challenge);
  });

  it('reproduces the pinned challenge', async () => {
    expect(
      bytesToHex(
        await contract.challengeOfBytes32(
          V1.domain,
          V1.r,
          V1.pk,
          V1.message,
          V1.grindNonce,
        ),
      ),
    ).toBe(V1.challenge);
  });

  it('accepts the pinned signature', async () => {
    await expect(
      contract.verifyOfBytes32(V1.domain, V1.pk, V1_SIGNATURE, V1.message),
    ).resolves.toStrictEqual([]);
  });
});

// ---------------------------------------------------------------------------
// V2
// ---------------------------------------------------------------------------

describe('JubjubSchnorr compatibility: recorded bootstrap signature', () => {
  it('reproduces the recorded challenge', async () => {
    expect(
      fromLittleEndian(
        await contract.challengeWithBytes21Domain(
          V2.tag,
          V2.r,
          V2.pk,
          V2.intent,
          V2.grindNonce,
        ),
      ),
    ).toBe(V2.challenge);
  });

  it('accepts the recorded bootstrap signature', async () => {
    await expect(
      contract.verifyWithBytes21Domain(V2.tag, V2.pk, V2_SIGNATURE, V2.intent),
    ).resolves.toStrictEqual([]);
  });

  it('rejects the recorded response plus the subgroup order', async () => {
    expect(V2.noncanonicalResponseAlias).toBe(V2.s + JUBJUB_SUBGROUP_ORDER);
    await expect(
      contract.verifyWithBytes21Domain(
        V2.tag,
        V2.pk,
        { ...V2_SIGNATURE, s: V2.noncanonicalResponseAlias },
        V2.intent,
      ),
    ).rejects.toThrow(REASON.nonCanonicalS);
  });

  it('rejects the recorded grind nonce whose digest is not below the subgroup order', async () => {
    const digest = await contract.challengeWithBytes21Domain(
      V2.tag,
      V2.r,
      V2.pk,
      V2.intent,
      11n,
    );

    expect(bytesToHex(digest)).toBe(V2.challengeAt11);
    expect(fromLittleEndian(digest)).toBeGreaterThanOrEqual(
      JUBJUB_SUBGROUP_ORDER,
    );
    await expect(
      contract.verifyWithBytes21Domain(
        V2.tag,
        V2.pk,
        { ...V2_SIGNATURE, grindNonce: 11n },
        V2.intent,
      ),
    ).rejects.toThrow(REASON.challenge);
  });
});

// ---------------------------------------------------------------------------
// V3
// ---------------------------------------------------------------------------

describe('JubjubSchnorr compatibility: recorded grant challenge', () => {
  it('reproduces the recorded grant challenge over a struct message', async () => {
    expect(
      bytesToHex(
        await contract.challengeOfDigestAndNonceWithAddressDomain(
          V3.dst,
          { bytes: V3.self },
          V3.sigR,
          V3.pk,
          { digest: V3.grantId, nonce: V3.authNonce },
          V3.grindNonce,
        ),
      ),
    ).toBe(V3.digest);
  });
});
