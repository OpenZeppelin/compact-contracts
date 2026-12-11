import { secp256k1 } from '@noble/curves/secp256k1.js';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type EcdsaSignature,
  highSTwin,
  SECP256K1_N,
  sign,
  signerFromLabel,
} from '#test-utils/fixtures/ecdsa.js';
import { EcdsaSimulator } from './simulators/EcdsaSimulator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// n is odd, so this floors to (n - 1) / 2.
const HALF_N = SECP256K1_N / 2n;

const bigIntToBytesBE = (value: bigint): Uint8Array => {
  const out = new Uint8Array(32);
  let acc = value;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(acc & 0xffn);
    acc >>= 8n;
  }
  return out;
};

const bytesToBigIntBE = (bytes: Uint8Array): bigint =>
  bytes.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);

const modPow = (base: bigint, exp: bigint, mod: bigint): bigint => {
  let result = 1n;
  let b = base % mod;
  for (let e = exp; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
  }
  return result;
};

// n is prime, so x^(n - 2) is the inverse of x.
const invModN = (x: bigint): bigint => modPow(x, SECP256K1_N - 2n, SECP256K1_N);

/** The 64-byte `r‖s` encoding noble's verifier accepts. */
const compact = (sig: EcdsaSignature): Uint8Array => {
  const out = new Uint8Array(64);
  out.set(bigIntToBytesBE(sig.r), 0);
  out.set(bigIntToBytesBE(sig.s), 32);
  return out;
};

const b32 = (fill: number): Uint8Array => new Uint8Array(32).fill(fill);

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const DIGEST = b32(0x42);
const OTHER_DIGEST = b32(0x43);
const ZERO_DIGEST = b32(0);

const SIGNER = signerFromLabel('ecdsa-low-s');
const OTHER_SIGNER = signerFromLabel('ecdsa-low-s-other');

// 0x04 || X || Y, the form noble's verifier takes.
const SIGNER_PK_BYTES = secp256k1.getPublicKey(SIGNER.secretKey, false);

const LOW_S_SIG = sign(SIGNER, DIGEST);
const HIGH_S_SIG = highSTwin(LOW_S_SIG);

const IDENTITY = { x: 0n, y: 0n, identity: true };
const GENERATOR = { ...secp256k1.Point.BASE.toAffine(), identity: false };

let contract: EcdsaSimulator;

describe('Ecdsa', () => {
  beforeAll(async () => {
    contract = await EcdsaSimulator.create();
  });

  // -------------------------------------------------------------------------
  // isLowS
  //
  // The half-order split: scalars up to and including n/2 are canonical, the
  // rest are the mauled twins.
  // -------------------------------------------------------------------------
  describe('isLowS', () => {
    it('accepts the zero scalar', async () => {
      expect(await contract.isLowS(0n)).toBe(true);
    });

    it('accepts the smallest non-zero scalar', async () => {
      expect(await contract.isLowS(1n)).toBe(true);
    });

    it('accepts s just below n/2', async () => {
      expect(await contract.isLowS(HALF_N - 1n)).toBe(true);
    });

    it('accepts s = n/2', async () => {
      expect(await contract.isLowS(HALF_N)).toBe(true);
    });

    it('rejects s = n/2 + 1', async () => {
      expect(await contract.isLowS(HALF_N + 1n)).toBe(false);
    });

    it('rejects the largest scalar', async () => {
      expect(await contract.isLowS(SECP256K1_N - 1n)).toBe(false);
    });
  });

  // -------------------------------------------------------------------------
  // assertLowS
  // -------------------------------------------------------------------------
  describe('assertLowS', () => {
    it('accepts a signature at the boundary', async () => {
      await contract.assertLowS({ r: 1n, s: HALF_N });
    });

    it('rejects a signature one past the boundary', async () => {
      await expect(
        contract.assertLowS({ r: 1n, s: HALF_N + 1n }),
      ).rejects.toThrow('Ecdsa: high-s signature');
    });
  });

  describe('assertSecp256k1EcdsaLowS', () => {
    it('accepts a valid low-s signature', async () => {
      expect(
        await contract.assertSecp256k1EcdsaLowS(
          DIGEST,
          LOW_S_SIG,
          SIGNER.publicKey,
        ),
      ).toStrictEqual([]);
    });

    it('rejects the high-s twin of a valid signature', async () => {
      await expect(
        contract.assertSecp256k1EcdsaLowS(DIGEST, HIGH_S_SIG, SIGNER.publicKey),
      ).rejects.toThrow('Ecdsa: high-s signature');
    });

    it('rejects a signature over a different digest', async () => {
      await expect(
        contract.assertSecp256k1EcdsaLowS(
          OTHER_DIGEST,
          LOW_S_SIG,
          SIGNER.publicKey,
        ),
      ).rejects.toThrow('Ecdsa: invalid signature');
    });

    it('rejects a valid signature checked against another key', async () => {
      await expect(
        contract.assertSecp256k1EcdsaLowS(
          DIGEST,
          LOW_S_SIG,
          OTHER_SIGNER.publicKey,
        ),
      ).rejects.toThrow('Ecdsa: invalid signature');
    });

    it('rejects r = 0', async () => {
      await expect(
        contract.assertSecp256k1EcdsaLowS(
          DIGEST,
          { r: 0n, s: LOW_S_SIG.s },
          SIGNER.publicKey,
        ),
      ).rejects.toThrow('Ecdsa: invalid signature');
    });

    it('fails in the standard library on s = 0', async () => {
      await expect(
        contract.assertSecp256k1EcdsaLowS(
          DIGEST,
          { r: 1n, s: 0n },
          SIGNER.publicKey,
        ),
      ).rejects.toThrow('secp256k1 scalar field has no inverse for 0');
    });

    // u1*G + u2*pk = (n - 1)G + G.
    it('fails in the standard library on a verification point at the identity', async () => {
      await expect(
        contract.assertSecp256k1EcdsaLowS(
          bigIntToBytesBE(SECP256K1_N - 1n),
          { r: 1n, s: 1n },
          GENERATOR,
        ),
      ).rejects.toThrow(
        'cannot extract the x-coordinate of the secp256k1 identity point',
      );
    });

    it('fails in the standard library on the identity point as the public key', async () => {
      await expect(
        contract.assertSecp256k1EcdsaLowS(DIGEST, LOW_S_SIG, IDENTITY),
      ).rejects.toThrow(
        'Secp256k1Point identity is not a permitted secp256k1EcdsaVerify verification key',
      );
    });
  });

  // -------------------------------------------------------------------------
  // secp256k1EcdsaVerifyLowS
  //
  // The low-s gate never asserts here. Only an identity `pk` fails the circuit.
  // -------------------------------------------------------------------------
  describe('secp256k1EcdsaVerifyLowS', () => {
    it('accepts a valid low-s signature', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          DIGEST,
          LOW_S_SIG,
          SIGNER.publicKey,
        ),
      ).toBe(true);
    });

    // Precondition for the case below: the twin is a valid plain-ECDSA
    // signature, so a `false` there isolates the low-s gate.
    it('the high-s twin still verifies under plain ECDSA', () => {
      expect(
        secp256k1.verify(compact(HIGH_S_SIG), DIGEST, SIGNER_PK_BYTES, {
          lowS: false,
          prehash: false,
        }),
      ).toBe(true);
    });

    it('rejects the high-s twin of a valid signature', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          DIGEST,
          HIGH_S_SIG,
          SIGNER.publicKey,
        ),
      ).toBe(false);
    });

    it('rejects a signature over a different digest', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          OTHER_DIGEST,
          LOW_S_SIG,
          SIGNER.publicKey,
        ),
      ).toBe(false);
    });

    it('rejects a valid signature checked against another key', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          DIGEST,
          LOW_S_SIG,
          OTHER_SIGNER.publicKey,
        ),
      ).toBe(false);
    });

    // Since toolchain 0.35.0 the standard library's `secp256k1EcdsaVerify`
    // asserts on an identity key instead of returning false.
    it('rejects the identity point as the public key', async () => {
      await expect(
        contract.secp256k1EcdsaVerifyLowS(DIGEST, LOW_S_SIG, IDENTITY),
      ).rejects.toThrow(
        'Secp256k1Point identity is not a permitted secp256k1EcdsaVerify verification key',
      );
    });

    it('rejects s = 0', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          DIGEST,
          { r: 1n, s: 0n },
          SIGNER.publicKey,
        ),
      ).toBe(false);
    });

    it('rejects r = 0', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          DIGEST,
          { r: 0n, s: LOW_S_SIG.s },
          SIGNER.publicKey,
        ),
      ).toBe(false);
    });

    it('rejects r = 0 over the zero digest', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          ZERO_DIGEST,
          { r: 0n, s: LOW_S_SIG.s },
          SIGNER.publicKey,
        ),
      ).toBe(false);
    });

    it('rejects r = 0 and s = 0 over the zero digest', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          ZERO_DIGEST,
          { r: 0n, s: 0n },
          SIGNER.publicKey,
        ),
      ).toBe(false);
    });

    // u1*G + u2*pk = (n - 1)G + G.
    it('rejects a signature whose verification point is the identity', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          bigIntToBytesBE(SECP256K1_N - 1n),
          { r: 1n, s: 1n },
          GENERATOR,
        ),
      ).toBe(false);
    });

    it('rejects r = -z/d, which puts the verification point at the identity', async () => {
      const d = bytesToBigIntBE(SIGNER.secretKey);
      const z = bytesToBigIntBE(DIGEST) % SECP256K1_N;
      const r = ((SECP256K1_N - z) * invModN(d)) % SECP256K1_N;
      const pkPoint = secp256k1.Point.fromAffine(SIGNER.publicKey);
      expect(
        secp256k1.Point.BASE.multiply(z).add(pkPoint.multiply(r)).is0(),
      ).toBe(true);
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          DIGEST,
          { r, s: LOW_S_SIG.s },
          SIGNER.publicKey,
        ),
      ).toBe(false);
    });

    // z = (n + 5) mod n = 5, so 5G + (n - 5)G is the identity.
    it('reduces a digest at or above n before the identity check', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          bigIntToBytesBE(SECP256K1_N + 5n),
          { r: SECP256K1_N - 5n, s: 1n },
          GENERATOR,
        ),
      ).toBe(false);
    });

    it('rejects s = 0 when z*G + r*pk is the identity', async () => {
      expect(
        await contract.secp256k1EcdsaVerifyLowS(
          bigIntToBytesBE(SECP256K1_N - 1n),
          { r: 1n, s: 0n },
          GENERATOR,
        ),
      ).toBe(false);
    });

    it('fails on the identity point as the public key when s = 0', async () => {
      await expect(
        contract.secp256k1EcdsaVerifyLowS(
          DIGEST,
          { r: LOW_S_SIG.r, s: 0n },
          IDENTITY,
        ),
      ).rejects.toThrow(
        'Secp256k1Point identity is not a permitted secp256k1EcdsaVerify verification key',
      );
    });

    it('accepts low-s and rejects high-s signatures from several signers', async () => {
      for (const label of ['vector-a', 'vector-b', 'vector-c']) {
        const signer = signerFromLabel(label);
        for (const digest of [b32(0x01), b32(0x7f), b32(0xff)]) {
          const sig = sign(signer, digest);
          expect(
            await contract.secp256k1EcdsaVerifyLowS(
              digest,
              sig,
              signer.publicKey,
            ),
          ).toBe(true);
          expect(
            await contract.secp256k1EcdsaVerifyLowS(
              digest,
              highSTwin(sig),
              signer.publicKey,
            ),
          ).toBe(false);
        }
      }
    });
  });
});
