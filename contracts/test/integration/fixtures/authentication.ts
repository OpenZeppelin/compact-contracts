import { getRandomValues } from 'node:crypto';
import {
  CompactTypeBytes,
  CompactTypeVector,
  persistentHash,
  type WitnessContext,
} from '@midnight-ntwrk/compact-runtime';
import { padTag } from '#test-utils/fixtures/elgamal.js';
import { ShieldedAccessControlWitnesses } from '../../../src/access/test/witnesses/ShieldedAccessControlWitnesses.js';
import { AuthPrfPseudonymWitnesses } from '../../../src/crypto/authentication/test/witnesses/AuthPrfPseudonymWitnesses.js';

/**
 * Shared by every fixture whose contract authenticates through
 * `AuthPrfPseudonym`: the client-side derivation of an identifier, test users
 * and the salts they are derived under.
 *
 * A user here is a secret key. The spec never passes an identifier as the
 * caller: it sets the key in the private state and the contract derives the
 * rest.
 */

export type Identifier = {
  is_left: boolean;
  left: Uint8Array;
  right: { bytes: Uint8Array };
};

/** The salt a fixture deploys under unless a spec asks for another. */
export const CALLER_SALT = padTag('CALLER_SALT');

/** A second salt, for a spec that needs two instances apart. */
export const OTHER_CALLER_SALT = padTag('OTHER_CALLER_SALT');

/** Mirrors `AuthPrfPseudonym.deriveIdentifier(salt, secretKey)`. */
export const deriveIdentifier = (
  secretKey: Uint8Array,
  salt: Uint8Array = CALLER_SALT,
): Identifier => ({
  is_left: true,
  left: persistentHash(new CompactTypeVector(3, new CompactTypeBytes(32)), [
    padTag('AuthPrfPseudonym:identifier'),
    salt,
    secretKey,
  ]),
  right: { bytes: new Uint8Array(32) },
});

/**
 * @description A test user: a secret key and the identifier a contract
 * deployed under `salt` derives from it.
 */
export const makeUser = (label: string, salt: Uint8Array = CALLER_SALT) => {
  const secretKey = padTag(`${label}_SK`);
  const identifier = deriveIdentifier(secretKey, salt);
  return { secretKey, identifier, accountId: identifier.left };
};

export type TestUser = ReturnType<typeof makeUser>;

// ---------------------------------------------------------------------------
// Callers that also hold a blinding factor (ShieldedAccessControl)
// ---------------------------------------------------------------------------

/** The private state of a caller with a secret key and a blinding factor. */
export type ShieldedCallerPrivateState = {
  secretKey: Uint8Array;
  blinding: Uint8Array;
};

/** A private state with a random secret key and blinding factor. */
export const generateShieldedCallerPrivateState =
  (): ShieldedCallerPrivateState => ({
    secretKey: getRandomValues(new Uint8Array(32)),
    blinding: getRandomValues(new Uint8Array(32)),
  });

/**
 * @description The witnesses of a contract that composes AuthPrfPseudonym and
 * ShieldedAccessControl and declares `wit_Blinding` for the caller's blinding.
 */
export const shieldedCallerWitnesses = <L>() => ({
  ...AuthPrfPseudonymWitnesses<L, ShieldedCallerPrivateState>(),
  ...ShieldedAccessControlWitnesses<L, ShieldedCallerPrivateState>(),
  wit_Blinding(
    context: WitnessContext<L, ShieldedCallerPrivateState>,
  ): [ShieldedCallerPrivateState, Uint8Array] {
    return [
      context.privateState,
      Uint8Array.from(context.privateState.blinding),
    ];
  },
});

/** Mirrors `ShieldedAccessControl.computeAccountCommitment(account, secretBlinding)`. */
export const accountCommitment = (
  account: Uint8Array,
  blinding: Uint8Array,
): Uint8Array =>
  persistentHash(new CompactTypeVector(3, new CompactTypeBytes(32)), [
    blinding,
    padTag('ShieldedAccessControl:account'),
    account,
  ]);

/**
 * @description A test user with a blinding factor: a `makeUser` plus the
 * blinding and the account commitment a role is granted to.
 */
export const makeShieldedUser = (
  label: string,
  salt: Uint8Array = CALLER_SALT,
) => {
  const user = makeUser(label, salt);
  const blinding = padTag(`${label}_BLINDING`);
  return {
    ...user,
    blinding,
    accountCommitment: accountCommitment(user.accountId, blinding),
  };
};

export type ShieldedTestUser = ReturnType<typeof makeShieldedUser>;
