import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  circuitSurface,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import { codeLines } from '#test-utils/compiler/sourceLines.js';
import {
  type AffinePoint,
  challengeBytes,
  concatBytes,
  encodeUint,
  grind,
  groundTamper,
  IDENTITY,
  IDENTITY_ALIASES,
  isGround,
  JUBJUB_SUBGROUP_ORDER,
  keyPairFromSeed,
  littleEndianToBigInt,
  mixedOrderPoint,
  mulGenerator,
  OFF_CURVE_POINT,
  pad,
  response,
  type Signature,
  type SignedChallenge,
  scalarFromSeed,
  sha256,
  sign,
  torsionPoint,
} from '#test-utils/fixtures/jubjubSchnorr.js';
import { pureCircuits } from '../../../../artifacts/crypto/authentication/test/mocks/MockAuthJubjubSchnorr/contract/index.js';
import {
  CURVE_GADGET_TRAP,
  itDryOnly,
  POINT_DECODE_FAULT,
  REASON,
  shiftX,
  TORSION_ORDERS,
} from '../../signature/test/JubjubSchnorrTestUtils.js';
import {
  AUTH_ADDRESS,
  accountOf,
  addressOf,
  CHALLENGE_TAG,
  domainFor,
  dryAddress,
  TAG_A,
  TAG_B,
  ZERO,
} from './AuthJubjubSchnorrTestUtils.js';
import { AuthJubjubSchnorrSimulator } from './simulators/AuthJubjubSchnorrSimulator.js';

/**
 * Every rejection is a `JubjubSchnorr` assert, named by its exact message.
 * Inputs aimed past the challenge bound are ground at the contract that checks
 * them, so the failure is the equation's.
 *
 * Signatures are made for the deployed address, so every case but the traps
 * and the same-address replay runs on live. The dry backend shows each assert
 * fires, not that a proof rejects the input.
 */

const SIGNER = keyPairFromSeed('AuthJubjubSchnorr unit/signer');
const NONCE = scalarFromSeed('AuthJubjubSchnorr unit/nonce');
const MESSAGE = pad(32, 'transfer 100');
const SALT = pad(32, 'AuthJubjubSchnorr unit/salt');
const OTHER_SALT = pad(32, 'AuthJubjubSchnorr unit/salt 2');

const OTHER_ADDRESS = 'cd'.repeat(32);

const ARTIFACT = 'crypto/authentication/test/mocks/MockAuthJubjubSchnorr';
const MODULE_SOURCE = readFileSync(
  new URL('../AuthJubjubSchnorr.compact', import.meta.url),
  'utf8',
);

const deploy = (address: string): Promise<AuthJubjubSchnorrSimulator> =>
  AuthJubjubSchnorrSimulator.create(dryAddress(address));

const signFor = (
  address: Uint8Array,
  message = MESSAGE,
  nonce = NONCE,
  firstGrindNonce = 0n,
): SignedChallenge =>
  sign(domainFor(address), SIGNER.secretKey, message, nonce, firstGrindNonce);

/**
 * A signature under `domain` whose digest at `checkedAt` is also below `r_J`,
 * found by moving the nonce.
 */
const signedGroundAt = (
  domain: Uint8Array,
  checkedAt: Uint8Array,
): SignedChallenge =>
  groundTamper(
    (counter) =>
      sign(
        domain,
        SIGNER.secretKey,
        MESSAGE,
        scalarFromSeed(`AuthJubjubSchnorr unit/nonce ${counter}`),
      ),
    ({ signature }) =>
      challengeBytes(
        domainFor(checkedAt),
        signature.r,
        SIGNER.publicKey,
        MESSAGE,
        signature.grindNonce,
      ),
  );

/** A signature by `SIGNER` with `r` as the nonce point and `nonce` as its scalar, ground at `auth`. */
const signedWithNoncePoint = (r: AffinePoint, nonce: bigint): Signature => {
  const grindNonce = grind(domainFor(self), r, SIGNER.publicKey, MESSAGE);
  const digest = challengeBytes(
    domainFor(self),
    r,
    SIGNER.publicKey,
    MESSAGE,
    grindNonce,
  );
  return { r, s: response(nonce, SIGNER.secretKey, digest), grindNonce };
};

/** The secret-free forgery `R = s * G`, ground at `auth`: verifies if `pk` acts as the identity. */
const identityKeyForgery = (pk: AffinePoint): Signature => {
  const s = scalarFromSeed('AuthJubjubSchnorr unit/forged response');
  const r = mulGenerator(s);
  return { r, s, grindNonce: grind(domainFor(self), r, pk, MESSAGE) };
};

let auth: AuthJubjubSchnorrSimulator;
let other: AuthJubjubSchnorrSimulator;
let self: Uint8Array;
let honest: SignedChallenge;
/** Another message whose digest under `honest.signature` is below `r_J`. */
let otherMessage: Uint8Array;

describe('AuthJubjubSchnorr', () => {
  beforeAll(async () => {
    auth = await deploy(AUTH_ADDRESS);
    other = await deploy(OTHER_ADDRESS);
    self = addressOf(auth);
    honest = signFor(self);
    otherMessage = groundTamper(
      (counter) => pad(32, `transfer ${101n + counter}`),
      (candidate) =>
        challengeBytes(
          domainFor(self),
          honest.signature.r,
          SIGNER.publicKey,
          candidate,
          honest.signature.grindNonce,
        ),
    );
  });

  describe('deriveIdentifier', () => {
    it('matches the SHA-256 derivation', async () => {
      for (const seed of ['alice', 'bob', 'carol']) {
        const { publicKey } = keyPairFromSeed(`AuthJubjubSchnorr unit/${seed}`);

        expect(await auth.deriveIdentifier(SALT, publicKey)).toStrictEqual(
          accountOf(SALT, publicKey),
        );
      }
    });

    it('returns a left account with a zero right arm', async () => {
      const account = await auth.deriveIdentifier(SALT, SIGNER.publicKey);

      expect(account.is_left).toBe(true);
      expect(account.right).toStrictEqual({ bytes: ZERO });
    });

    it('is deterministic for the same key and salt', async () => {
      expect(await auth.deriveIdentifier(SALT, SIGNER.publicKey)).toStrictEqual(
        await auth.deriveIdentifier(SALT, SIGNER.publicKey),
      );
    });

    it('produces distinct accounts for distinct keys', async () => {
      const accounts = await Promise.all(
        ['alice', 'bob', 'carol'].map(
          async (seed) =>
            (
              await auth.deriveIdentifier(
                SALT,
                keyPairFromSeed(`AuthJubjubSchnorr unit/${seed}`).publicKey,
              )
            ).left,
        ),
      );

      expect(
        new Set(accounts.map((left) => Buffer.from(left).toString('hex'))).size,
      ).toBe(accounts.length);
    });

    it('produces a different account with a different salt', async () => {
      expect(
        await auth.deriveIdentifier(OTHER_SALT, SIGNER.publicKey),
      ).not.toStrictEqual(await auth.deriveIdentifier(SALT, SIGNER.publicKey));
    });

    it('rejects the identity key', async () => {
      await expect(auth.deriveIdentifier(SALT, IDENTITY)).rejects.toThrow(
        REASON.identityKey,
      );
    });

    it('rejects the identity key under a zero salt', async () => {
      await expect(auth.deriveIdentifier(ZERO, IDENTITY)).rejects.toThrow(
        REASON.identityKey,
      );
    });

    it('rejects an identity alias key', async () => {
      for (const alias of IDENTITY_ALIASES) {
        await expect(auth.deriveIdentifier(SALT, alias)).rejects.toThrow(
          REASON.smallOrderKey,
        );
      }
    });

    it('rejects an alias encoding of a key', async () => {
      for (const shift of [1n, 2n]) {
        await expect(
          auth.deriveIdentifier(SALT, shiftX(SIGNER.publicKey, shift)),
        ).rejects.toThrow(REASON.nonCanonicalKey);
      }
    });

    itDryOnly('traps on a key of order 2, 4 or 8', async () => {
      for (const order of TORSION_ORDERS) {
        await expect(
          auth.deriveIdentifier(SALT, torsionPoint(order)),
        ).rejects.toThrow(CURVE_GADGET_TRAP);
      }
    });

    itDryOnly('traps on a mixed-order key', async () => {
      for (const order of TORSION_ORDERS) {
        await expect(
          auth.deriveIdentifier(SALT, mixedOrderPoint(SIGNER.publicKey, order)),
        ).rejects.toThrow(CURVE_GADGET_TRAP);
      }
    });

    itDryOnly('traps on a point the runtime cannot decode', async () => {
      await expect(
        auth.deriveIdentifier(SALT, OFF_CURVE_POINT),
      ).rejects.toThrow(POINT_DECODE_FAULT);
    });
  });

  describe('authenticate', () => {
    it("returns a Caller holding the key's account", async () => {
      expect(
        await auth.authenticate(
          SALT,
          SIGNER.publicKey,
          honest.signature,
          MESSAGE,
        ),
      ).toStrictEqual({ identifier: accountOf(SALT, SIGNER.publicKey) });
    });

    it('equals deriveIdentifier over the key', async () => {
      expect(
        (
          await auth.authenticate(
            SALT,
            SIGNER.publicKey,
            honest.signature,
            MESSAGE,
          )
        ).identifier,
      ).toStrictEqual(await auth.deriveIdentifier(SALT, SIGNER.publicKey));
    });

    it('returns the same account for another message and nonce', async () => {
      const message = pad(32, 'transfer 200');
      const { signature } = signFor(
        self,
        message,
        scalarFromSeed('AuthJubjubSchnorr unit/second nonce'),
        honest.signature.grindNonce + 1n,
      );

      expect(signature.r).not.toStrictEqual(honest.signature.r);
      expect(
        await auth.authenticate(SALT, SIGNER.publicKey, signature, message),
      ).toStrictEqual(
        await auth.authenticate(
          SALT,
          SIGNER.publicKey,
          honest.signature,
          MESSAGE,
        ),
      );
    });

    it('authenticates the same signature twice', async () => {
      await auth.authenticate(
        SALT,
        SIGNER.publicKey,
        honest.signature,
        MESSAGE,
      );

      expect(
        await auth.authenticate(
          SALT,
          SIGNER.publicKey,
          honest.signature,
          MESSAGE,
        ),
      ).toStrictEqual({ identifier: accountOf(SALT, SIGNER.publicKey) });
    });

    // Live deploys at an address nobody chooses.
    it.skipIf(isLiveBackend())(
      'authenticates one signature at two deployments with the same address',
      async () => {
        const twin = await deploy(AUTH_ADDRESS);

        expect(addressOf(twin)).toStrictEqual(self);
        expect(
          await twin.authenticate(
            SALT,
            SIGNER.publicKey,
            honest.signature,
            MESSAGE,
          ),
        ).toStrictEqual(
          await auth.authenticate(
            SALT,
            SIGNER.publicKey,
            honest.signature,
            MESSAGE,
          ),
        );
      },
    );

    it('authenticates one signature under two salts to two accounts', async () => {
      const underSalt = await auth.authenticate(
        SALT,
        SIGNER.publicKey,
        honest.signature,
        MESSAGE,
      );
      const underOtherSalt = await auth.authenticate(
        OTHER_SALT,
        SIGNER.publicKey,
        honest.signature,
        MESSAGE,
      );

      expect(underOtherSalt).toStrictEqual({
        identifier: accountOf(OTHER_SALT, SIGNER.publicKey),
      });
      expect(underOtherSalt).not.toStrictEqual(underSalt);
    });

    it('rejects a signature made for another contract address', async () => {
      const otherSelf = addressOf(other);
      const { signature } = signedGroundAt(domainFor(otherSelf), self);

      expect(otherSelf).not.toStrictEqual(self);
      expect(
        isGround(
          challengeBytes(
            domainFor(self),
            signature.r,
            SIGNER.publicKey,
            MESSAGE,
            signature.grindNonce,
          ),
        ),
      ).toBe(true);
      expect(
        await other.authenticate(SALT, SIGNER.publicKey, signature, MESSAGE),
      ).toStrictEqual({ identifier: accountOf(SALT, SIGNER.publicKey) });
      await expect(
        auth.authenticate(SALT, SIGNER.publicKey, signature, MESSAGE),
      ).rejects.toThrow(REASON.invalid);
    });

    it('rejects a signature whose domain omits the contract address', async () => {
      const { signature } = signedGroundAt(CHALLENGE_TAG, self);

      await expect(
        auth.authenticate(SALT, SIGNER.publicKey, signature, MESSAGE),
      ).rejects.toThrow(REASON.invalid);
    });

    it('rejects a signature over another message', async () => {
      await expect(
        auth.authenticate(
          SALT,
          SIGNER.publicKey,
          honest.signature,
          otherMessage,
        ),
      ).rejects.toThrow(REASON.invalid);
    });

    it('rejects a signature under another key', async () => {
      const otherKey = groundTamper(
        (counter) =>
          keyPairFromSeed(`AuthJubjubSchnorr unit/other signer ${counter}`)
            .publicKey,
        (candidate) =>
          challengeBytes(
            domainFor(self),
            honest.signature.r,
            candidate,
            MESSAGE,
            honest.signature.grindNonce,
          ),
      );

      await expect(
        auth.authenticate(SALT, otherKey, honest.signature, MESSAGE),
      ).rejects.toThrow(REASON.invalid);
    });

    it('rejects the identity key', async () => {
      const forged = identityKeyForgery(IDENTITY);

      await expect(
        auth.authenticate(SALT, IDENTITY, forged, MESSAGE),
      ).rejects.toThrow(REASON.identityKey);
    });

    it('rejects an identity alias key', async () => {
      for (const alias of IDENTITY_ALIASES) {
        await expect(
          auth.authenticate(SALT, alias, identityKeyForgery(alias), MESSAGE),
        ).rejects.toThrow(REASON.smallOrderKey);
      }
    });

    it('rejects an alias encoding of a key', async () => {
      await expect(
        auth.authenticate(
          SALT,
          shiftX(SIGNER.publicKey, 2n),
          honest.signature,
          MESSAGE,
        ),
      ).rejects.toThrow(REASON.nonCanonicalKey);
    });

    it('rejects the identity nonce point', async () => {
      await expect(
        auth.authenticate(
          SALT,
          SIGNER.publicKey,
          signedWithNoncePoint(IDENTITY, 0n),
          MESSAGE,
        ),
      ).rejects.toThrow(REASON.identityNonce);
    });

    it('rejects an alias encoding of the nonce point', async () => {
      await expect(
        auth.authenticate(
          SALT,
          SIGNER.publicKey,
          signedWithNoncePoint(shiftX(mulGenerator(NONCE), 2n), NONCE),
          MESSAGE,
        ),
      ).rejects.toThrow(REASON.nonCanonicalNonce);
    });

    it('rejects s plus the subgroup order', async () => {
      await expect(
        auth.authenticate(
          SALT,
          SIGNER.publicKey,
          {
            ...honest.signature,
            s: honest.signature.s + JUBJUB_SUBGROUP_ORDER,
          },
          MESSAGE,
        ),
      ).rejects.toThrow(REASON.nonCanonicalS);
    });

    it('rejects a digest not below the subgroup order', async () => {
      const r = mulGenerator(NONCE);
      const grindNonce = grind(
        domainFor(self),
        r,
        SIGNER.publicKey,
        MESSAGE,
        0n,
        (digest) => !isGround(digest),
      );
      const digest = challengeBytes(
        domainFor(self),
        r,
        SIGNER.publicKey,
        MESSAGE,
        grindNonce,
      );

      await expect(
        auth.authenticate(
          SALT,
          SIGNER.publicKey,
          { r, s: response(NONCE, SIGNER.secretKey, digest), grindNonce },
          MESSAGE,
        ),
      ).rejects.toThrow(REASON.challenge);
    });
  });

  describe('authenticateForThisContract', () => {
    it("equals authenticate under the contract's own address", async () => {
      const forThisContract = await auth.authenticateForThisContract(
        SIGNER.publicKey,
        honest.signature,
        MESSAGE,
      );

      expect(self).not.toStrictEqual(ZERO);
      expect(forThisContract).toStrictEqual(
        await auth.authenticate(
          self,
          SIGNER.publicKey,
          honest.signature,
          MESSAGE,
        ),
      );
      expect(forThisContract).toStrictEqual({
        identifier: accountOf(self, SIGNER.publicKey),
      });
    });

    it('produces a different account on another deployment', async () => {
      const otherSelf = addressOf(other);
      const { signature } = signFor(otherSelf);
      const onOther = await other.authenticateForThisContract(
        SIGNER.publicKey,
        signature,
        MESSAGE,
      );

      expect(onOther).toStrictEqual({
        identifier: accountOf(otherSelf, SIGNER.publicKey),
      });
      expect(onOther).not.toStrictEqual(
        await auth.authenticateForThisContract(
          SIGNER.publicKey,
          honest.signature,
          MESSAGE,
        ),
      );
    });

    it('rejects a signature made for another deployment', async () => {
      const otherSelf = addressOf(other);
      const { signature } = signedGroundAt(domainFor(self), otherSelf);

      expect(
        await auth.authenticateForThisContract(
          SIGNER.publicKey,
          signature,
          MESSAGE,
        ),
      ).toStrictEqual({ identifier: accountOf(self, SIGNER.publicKey) });
      await expect(
        other.authenticateForThisContract(SIGNER.publicKey, signature, MESSAGE),
      ).rejects.toThrow(REASON.invalid);
    });

    it('rejects a signature over another message', async () => {
      await expect(
        auth.authenticateForThisContract(
          SIGNER.publicKey,
          honest.signature,
          otherMessage,
        ),
      ).rejects.toThrow(REASON.invalid);
    });

    it('rejects the identity key', async () => {
      await expect(
        auth.authenticateForThisContract(
          IDENTITY,
          identityKeyForgery(IDENTITY),
          MESSAGE,
        ),
      ).rejects.toThrow(REASON.identityKey);
    });
  });

  describe('message bytes', () => {
    // Non-zero and asymmetric in its last 16 bytes, so the amount's byte order
    // decides the outcome.
    const message = sha256(pad(32, 'AuthJubjubSchnorr unit/split'));
    const half = message.slice(0, 16);
    const amount = littleEndianToBigInt(message.slice(16));
    let split: SignedChallenge;

    beforeAll(() => {
      split = signFor(
        self,
        message,
        scalarFromSeed('AuthJubjubSchnorr unit/split nonce'),
      );
    });

    it('accepts a Bytes<32> signature through a struct message of equal bytes', async () => {
      expect(concatBytes(half, encodeUint(amount, 16))).toStrictEqual(message);
      expect(
        await auth.authenticateOfSplit(
          SALT,
          SIGNER.publicKey,
          split.signature,
          half,
          amount,
        ),
      ).toStrictEqual({ identifier: accountOf(SALT, SIGNER.publicKey) });
    });

    it('rejects the struct message with another amount', async () => {
      const otherAmount = groundTamper(
        (counter) => amount + 1n + counter,
        (candidate) =>
          challengeBytes(
            domainFor(self),
            split.signature.r,
            SIGNER.publicKey,
            concatBytes(half, encodeUint(candidate, 16)),
            split.signature.grindNonce,
          ),
      );

      await expect(
        auth.authenticateOfSplit(
          SALT,
          SIGNER.publicKey,
          split.signature,
          half,
          otherAmount,
        ),
      ).rejects.toThrow(REASON.invalid);
    });

    it("rejects one circuit's signature at a circuit with another tag and the same body", async () => {
      const { signature } = groundTamper(
        (counter) =>
          sign(
            domainFor(self),
            SIGNER.secretKey,
            concatBytes(TAG_A, MESSAGE),
            scalarFromSeed(`AuthJubjubSchnorr unit/tagged nonce ${counter}`),
          ),
        ({ signature: candidate }) =>
          challengeBytes(
            domainFor(self),
            candidate.r,
            SIGNER.publicKey,
            concatBytes(TAG_B, MESSAGE),
            candidate.grindNonce,
          ),
      );

      expect(
        await auth.authenticateOfTaggedA(
          SALT,
          SIGNER.publicKey,
          signature,
          MESSAGE,
        ),
      ).toStrictEqual({ identifier: accountOf(SALT, SIGNER.publicKey) });
      await expect(
        auth.authenticateOfTaggedB(SALT, SIGNER.publicKey, signature, MESSAGE),
      ).rejects.toThrow(REASON.invalid);
    });
  });

  describe('challenge', () => {
    it('returns the digest an accepted signature was ground for', async () => {
      await expect(
        auth.challenge(
          { bytes: self },
          honest.signature.r,
          SIGNER.publicKey,
          MESSAGE,
          honest.signature.grindNonce,
        ),
      ).resolves.toStrictEqual(honest.challenge);
    });

    it('hashes the tag and the given address as the domain', async () => {
      const address = new Uint8Array(32).fill(0x22);

      await expect(
        auth.challenge(
          { bytes: address },
          honest.signature.r,
          SIGNER.publicKey,
          MESSAGE,
          honest.signature.grindNonce,
        ),
      ).resolves.toStrictEqual(
        challengeBytes(
          domainFor(address),
          honest.signature.r,
          SIGNER.publicKey,
          MESSAGE,
          honest.signature.grindNonce,
        ),
      );
    });
  });

  describe('surface', () => {
    it('exposes authenticate(salt: Bytes<32>, pk: JubjubPoint, signature: Signature, message: Bytes<32>): Caller', () => {
      const authenticate = readContractInfo(ARTIFACT).circuits.find(
        ({ name }) => name === 'authenticate',
      );

      expect(authenticate?.arguments).toStrictEqual([
        { name: 'salt', type: { 'type-name': 'Bytes', length: 32 } },
        { name: 'pk', type: { 'type-name': 'JubjubPoint' } },
        {
          name: 'signature',
          type: {
            'type-name': 'Struct',
            name: 'Signature',
            elements: [
              { name: 'r', type: { 'type-name': 'JubjubPoint' } },
              { name: 's', type: { 'type-name': 'Field' } },
              {
                name: 'grindNonce',
                type: { 'type-name': 'Uint', maxval: Number(2n ** 64n - 1n) },
              },
            ],
          },
        },
        { name: 'message', type: { 'type-name': 'Bytes', length: 32 } },
      ]);
      expect(authenticate?.['result-type']).toStrictEqual({
        'type-name': 'Struct',
        name: 'Caller',
        elements: [
          {
            name: 'identifier',
            type: {
              'type-name': 'Struct',
              name: 'Either',
              elements: [
                { name: 'is_left', type: { 'type-name': 'Boolean' } },
                { name: 'left', type: { 'type-name': 'Bytes', length: 32 } },
                {
                  name: 'right',
                  type: {
                    'type-name': 'Struct',
                    name: 'ContractAddress',
                    elements: [
                      {
                        name: 'bytes',
                        type: { 'type-name': 'Bytes', length: 32 },
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      });
    });

    it('takes no secret key and no nonce scalar', () => {
      const parameters = readContractInfo(ARTIFACT).circuits.flatMap(
        ({ arguments: circuitArguments }) => circuitArguments,
      );

      expect(
        [...new Set(parameters.map(({ name }) => name))].sort(),
      ).toStrictEqual([
        'amount',
        'body',
        'contractAddress',
        'grindNonce',
        'half',
        'message',
        'pk',
        'r',
        'salt',
        'signature',
      ]);
      expect(JSON.stringify(parameters)).not.toContain('JubjubScalar');
    });
  });

  describe('purity', () => {
    const code = codeLines(MODULE_SOURCE);

    it("keeps the module's deriveIdentifier and challenge pure and every impure wrapper provable", () => {
      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual([
        // contract-info flags a re-exported pure circuit `proof: true`.
        { name: 'AuthJubjubSchnorr_deriveIdentifier', pure: true, proof: true },
        { name: 'authenticate', pure: false, proof: true },
        { name: 'authenticateForThisContract', pure: false, proof: true },
        { name: 'authenticateOfSplit', pure: false, proof: true },
        { name: 'authenticateOfTaggedA', pure: false, proof: true },
        { name: 'authenticateOfTaggedB', pure: false, proof: true },
        { name: 'challenge', pure: true, proof: false },
        { name: 'deriveIdentifier', pure: false, proof: true },
      ]);
    });

    it('declares every circuit but the two authenticate circuits pure', () => {
      expect(code.filter((line) => /\bcircuit\b/.test(line))).toStrictEqual([
        'export circuit authenticate<M>(',
        'pure circuit challengeDomain(contractAddress: ContractAddress): ChallengeDomain {',
        'pure circuit identifierOf(salt: Bytes<32>, pk: JubjubPoint): Identifier {',
        'export circuit authenticateForThisContract<M>(',
        'export pure circuit challenge<M>(',
        'export pure circuit deriveIdentifier(salt: Bytes<32>, pk: JubjubPoint): Identifier {',
      ]);
    });

    // Called with no deployment and no contract state.
    it('runs deriveIdentifier off-chain to the same account', async () => {
      expect(
        pureCircuits.AuthJubjubSchnorr_deriveIdentifier(SALT, SIGNER.publicKey),
      ).toStrictEqual(await auth.deriveIdentifier(SALT, SIGNER.publicKey));
    });

    it('declares no witness, holds no ledger, discloses nothing and asserts nothing', () => {
      expect(
        code.filter((line) => /\b(witness|ledger|disclose)\b/.test(line)),
      ).toStrictEqual([]);
      expect(code.filter((line) => /\bassert\(/.test(line))).toStrictEqual([]);
    });
  });
});
