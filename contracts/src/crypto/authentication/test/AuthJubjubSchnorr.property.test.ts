/**
 * Properties of the AuthJubjubSchnorr module over generated keys, nonces,
 * salts, messages and contract addresses.
 *
 * The unit and compatibility suites state each claim at fixed points. This
 * states them where nobody chose: both hashes equal their SHA-256 reference,
 * an honest signature for this contract authenticates to the key's account,
 * one made for any other address is rejected, and the account moves with the
 * salt and the key only.
 *
 * Runs on either backend. `authenticate` is an impure circuit on its mock, so
 * each call is a transaction on live, and the properties run fewer times
 * there.
 */

import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  challengeBytes,
  groundTamper,
  JUBJUB_SUBGROUP_ORDER,
  mulGenerator,
  sign,
} from '#test-utils/fixtures/jubjubSchnorr.js';
import {
  bytes32,
  grindNonce,
  PROPERTY_RUNS,
  REASON,
  scalar,
  TIMEOUT,
} from '../../signature/test/JubjubSchnorrTestUtils.js';
import {
  AUTH_ADDRESS,
  accountOf,
  addressOf,
  domainFor,
  dryAddress,
  ZERO,
} from './AuthJubjubSchnorrTestUtils.js';
import { AuthJubjubSchnorrSimulator } from './simulators/AuthJubjubSchnorrSimulator.js';

/** Which account input a separation property moves. */
const accountInput = () => fc.constantFrom('pk', 'salt');

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  Buffer.compare(left, right) === 0;

let auth: AuthJubjubSchnorrSimulator;
let self: Uint8Array;

beforeAll(async () => {
  auth = await AuthJubjubSchnorrSimulator.create(dryAddress(AUTH_ADDRESS));
  self = addressOf(auth);
});

describe('AuthJubjubSchnorr property: layout', () => {
  it(
    'matches the challenge reference for any address, key and message',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          bytes32(),
          scalar(),
          scalar(),
          bytes32(),
          grindNonce(),
          async (address, rScalar, pkScalar, message, nonce) => {
            const r = mulGenerator(rScalar);
            const pk = mulGenerator(pkScalar);

            expect(
              await auth.challenge({ bytes: address }, r, pk, message, nonce),
            ).toStrictEqual(
              challengeBytes(domainFor(address), r, pk, message, nonce),
            );
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );

  it(
    'matches the account reference for any key and salt',
    async () => {
      await fc.assert(
        fc.asyncProperty(scalar(), bytes32(), async (secretKey, salt) => {
          const pk = mulGenerator(secretKey);

          expect(await auth.deriveIdentifier(salt, pk)).toStrictEqual(
            accountOf(salt, pk),
          );
        }),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );
});

describe('AuthJubjubSchnorr property: authentication', () => {
  it(
    'authenticates to the account of the key for any key, salt and message',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          scalar(),
          scalar(),
          bytes32(),
          bytes32(),
          async (secretKey, nonce, salt, message) => {
            const pk = mulGenerator(secretKey);
            const { signature } = sign(
              domainFor(self),
              secretKey,
              message,
              nonce,
            );

            expect(
              await auth.authenticate(salt, pk, signature, message),
            ).toStrictEqual({ identifier: accountOf(salt, pk) });
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );

  it(
    'rejects a signature made for any other contract address',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          bytes32(),
          scalar(),
          scalar(),
          bytes32(),
          bytes32(),
          async (address, secretKey, nonce, salt, message) => {
            fc.pre(!sameBytes(address, self));
            const pk = mulGenerator(secretKey);
            // Moves the nonce until the digest here is below `r_J`, so the
            // equation rejects the signature.
            const { signature } = groundTamper(
              (counter) =>
                sign(
                  domainFor(address),
                  secretKey,
                  message,
                  ((nonce - 1n + counter) % (JUBJUB_SUBGROUP_ORDER - 1n)) + 1n,
                ),
              ({ signature: candidate }) =>
                challengeBytes(
                  domainFor(self),
                  candidate.r,
                  pk,
                  message,
                  candidate.grindNonce,
                ),
            );

            await expect(
              auth.authenticate(salt, pk, signature, message),
            ).rejects.toThrow(REASON.invalid);
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );
});

describe('AuthJubjubSchnorr property: separation', () => {
  it(
    'returns a left account with a zero right arm for any key and salt',
    async () => {
      await fc.assert(
        fc.asyncProperty(scalar(), bytes32(), async (secretKey, salt) => {
          const account = await auth.deriveIdentifier(
            salt,
            mulGenerator(secretKey),
          );

          expect(account.is_left).toBe(true);
          expect(account.right).toStrictEqual({ bytes: ZERO });
        }),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );

  /**
   * Each run moves one input and holds the other, so a failure names the
   * input that did not separate.
   */
  it(
    'moves the account when the salt or the key changes',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          accountInput(),
          scalar(),
          bytes32(),
          scalar(),
          bytes32(),
          async (moved, secretKey, salt, otherSecretKey, otherSalt) => {
            fc.pre(
              moved === 'pk'
                ? otherSecretKey !== secretKey
                : !sameBytes(otherSalt, salt),
            );
            const pk = mulGenerator(secretKey);
            const next = {
              pk: moved === 'pk' ? mulGenerator(otherSecretKey) : pk,
              salt: moved === 'salt' ? otherSalt : salt,
            };

            expect(
              await auth.deriveIdentifier(next.salt, next.pk),
            ).not.toStrictEqual(await auth.deriveIdentifier(salt, pk));
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );

  it(
    'keeps the account when the message or the nonce changes',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          scalar(),
          bytes32(),
          fc.tuple(scalar(), bytes32()),
          fc.tuple(scalar(), bytes32()),
          async (
            secretKey,
            salt,
            [nonce, message],
            [otherNonce, otherMessage],
          ) => {
            const pk = mulGenerator(secretKey);
            const callerOf = (signingNonce: bigint, signed: Uint8Array) =>
              auth.authenticate(
                salt,
                pk,
                sign(domainFor(self), secretKey, signed, signingNonce)
                  .signature,
                signed,
              );

            expect(await callerOf(otherNonce, otherMessage)).toStrictEqual(
              await callerOf(nonce, message),
            );
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    },
    TIMEOUT,
  );
});
