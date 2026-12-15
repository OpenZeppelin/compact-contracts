/**
 * Compatibility claims for the AuthJubjubSchnorr module.
 *
 * These layouts are wire format:
 *
 *   - The account hash `[identifierTag, salt, pk]`. Every stored account
 *     moves if it changes, and its holder no longer passes a check against it.
 *   - The challenge domain `[challengeTag, contractAddress]`. Every signature
 *     a wallet has made stops verifying if it changes.
 *
 * This suite pins them against the by-hand SHA-256 reference of
 * `JubjubSchnorrTestUtils` and a recorded vector.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX, in order of likelihood:
 *
 *   1. Revert. Most failures are accidental.
 *   2. Accept deliberately. Pre-release nothing is deployed to break.
 *      Regenerate in the same commit and say so.
 *   3. Post-release, it is a breaking change needing a migration.
 *
 * Never regenerate a value without deciding which of the three it is.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type AffinePoint,
  addPoints,
  JUBJUB_SUBGROUP_ORDER,
  keyPairFromSeed,
  mulGenerator,
  mulPoint,
  scalarFromSeed,
  sign,
} from '#test-utils/fixtures/jubjubSchnorr.js';
import { bytesToHex } from '#test-utils/fixtures/zswap.js';
import {
  challengeReference,
  fromHex,
  fromLittleEndian,
  pad32,
  pointBytes,
  sha256,
} from '../../signature/test/JubjubSchnorrTestUtils.js';
import {
  CHALLENGE_TAG,
  domainFor,
  dryAddress,
  IDENTIFIER_TAG,
  ZERO,
} from './AuthJubjubSchnorrTestUtils.js';
import { AuthJubjubSchnorrSimulator } from './simulators/AuthJubjubSchnorrSimulator.js';

/** `SHA-256(identifierTag | salt | pk)`. */
const accountReference = (salt: Uint8Array, pk: AffinePoint): Uint8Array =>
  sha256([IDENTIFIER_TAG, salt, ...pointBytes(pk)]);

const PINNED = {
  address: fromHex(
    '421380441862ce276cc0ce580eae3e2c6f44433e73c6747b945e9c493e96c42f',
  ),
  salt: pad32('AuthJubjubSchnorr:pinned salt'),
  message: fromHex(
    '71a1f8876792972dd5dc037c9828475ef9218ec5e070788bd3eda8e74e0c58ca',
  ),
  secretKeySeed: 'AuthJubjubSchnorr/pinned/secret-key',
  nonceSeed: 'AuthJubjubSchnorr/pinned/nonce',
  pk: {
    x: 7155503848538676873200577269516720723290420717843876569705149600472083213452n,
    y: 41735055695328819653174963808030012169287334409900532204171099214429799284489n,
  },
  r: {
    x: 35841658482643099929004293064993284186196982277452597236763853168821404076675n,
    y: 24654720072258453074189854167754450473211502221575428403660754006433522347601n,
  },
  s: 3040564760625101664133382303164575205042615928206929169415894770636974618768n,
  grindNonce: 18n,
  challenge: 'ca667498a38f96e4a0ac1251a1ce80f2f8c367e78bd87cd13a07e5482c7e300d',
  account: 'ae2745c25f2d43abefd135986aec90505ee3752d0852a23f86077b6448e2658a',
} as const;

/** `SHA-256(challengeTag | address | R | pk | message | le64(grindNonce))`. */
const pinnedChallengeReference = (): Uint8Array =>
  challengeReference(
    [CHALLENGE_TAG, PINNED.address],
    PINNED.r,
    PINNED.pk,
    [PINNED.message],
    PINNED.grindNonce,
  );

const PINNED_SIGNATURE = {
  r: PINNED.r,
  s: PINNED.s,
  grindNonce: PINNED.grindNonce,
};

const pinnedAccount = () => ({
  is_left: true,
  left: fromHex(PINNED.account),
  right: { bytes: ZERO },
});

let auth: AuthJubjubSchnorrSimulator;

beforeAll(async () => {
  // `challenge` and `deriveIdentifier` take the address and the salt as
  // arguments, so only `authenticate` needs the pinned address.
  auth = await AuthJubjubSchnorrSimulator.create(
    dryAddress(bytesToHex(PINNED.address)),
  );
});

describe('AuthJubjubSchnorr compatibility: challenge', () => {
  it('matches SHA-256 over the tag, address, nonce point, key, message and grind nonce', async () => {
    expect(
      await auth.challenge(
        { bytes: PINNED.address },
        PINNED.r,
        PINNED.pk,
        PINNED.message,
        PINNED.grindNonce,
      ),
    ).toStrictEqual(pinnedChallengeReference());
  });

  it('reproduces the pinned challenge', async () => {
    expect(
      bytesToHex(
        await auth.challenge(
          { bytes: PINNED.address },
          PINNED.r,
          PINNED.pk,
          PINNED.message,
          PINNED.grindNonce,
        ),
      ),
    ).toBe(PINNED.challenge);
  });
});

describe('AuthJubjubSchnorr compatibility: identifier', () => {
  it('matches SHA-256 over the tag, salt and key', async () => {
    expect(
      (await auth.deriveIdentifier(PINNED.salt, PINNED.pk)).left,
    ).toStrictEqual(accountReference(PINNED.salt, PINNED.pk));
  });

  it('reproduces the pinned account', async () => {
    expect(await auth.deriveIdentifier(PINNED.salt, PINNED.pk)).toStrictEqual(
      pinnedAccount(),
    );
  });

  // Live deploys at an address nobody chooses.
  it.skipIf(isLiveBackend())(
    'authenticates to the pinned account',
    async () => {
      expect(
        await auth.authenticate(
          PINNED.salt,
          PINNED.pk,
          PINNED_SIGNATURE,
          PINNED.message,
        ),
      ).toStrictEqual({ identifier: pinnedAccount() });
    },
  );
});

describe('AuthJubjubSchnorr compatibility: pinned signature', () => {
  it('reproduces the pinned signature from its seeds', () => {
    const { secretKey, publicKey } = keyPairFromSeed(PINNED.secretKeySeed);
    const signed = sign(
      domainFor(PINNED.address),
      secretKey,
      PINNED.message,
      scalarFromSeed(PINNED.nonceSeed),
    );

    expect(publicKey).toStrictEqual(PINNED.pk);
    expect(signed.signature).toStrictEqual(PINNED_SIGNATURE);
    expect(bytesToHex(signed.challenge)).toBe(PINNED.challenge);
  });

  it('satisfies s * G = R + c * pk over the pinned challenge', () => {
    const c = fromLittleEndian(pinnedChallengeReference());

    expect(c).toBeLessThan(JUBJUB_SUBGROUP_ORDER);
    expect(mulGenerator(PINNED.s)).toStrictEqual(
      addPoints(PINNED.r, mulPoint(PINNED.pk, c)),
    );
  });
});
