/**
 * Properties of the AuthZswapCoinKey module over generated seeds and keys.
 *
 * The unit and compatibility suites state each claim at fixed points. This
 * states them where nobody chose: the circuit derives the ledger SDK's coin
 * public key, the account is that key in the `left` arm, and distinct keys
 * give distinct accounts.
 *
 * Every circuit here is pure, so it runs locally on either backend.
 */

import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { bytesToHex } from '#test-utils/fixtures/zswap.js';
import {
  accountOf,
  zswapCoinKeysFromSeed,
} from './AuthZswapCoinKeyTestUtils.js';
import { AuthZswapCoinKeySimulator } from './simulators/AuthZswapCoinKeySimulator.js';

/** `Bytes<32>`: a wallet seed or a coin public key. */
const bytes32 = () => fc.uint8Array({ minLength: 32, maxLength: 32 });

/** A `Bytes<32>` secret key the circuits accept: anything but zero. */
const nonZeroSecretKey = () =>
  bytes32().filter((bytes) => bytes.some((byte) => byte !== 0));

const PROPERTY_RUNS = 100;

let auth: AuthZswapCoinKeySimulator;

beforeAll(async () => {
  auth = await AuthZswapCoinKeySimulator.create();
});

describe('AuthZswapCoinKey property: ledger derivation', () => {
  it("derives the ledger SDK's coin public key for any seed", async () => {
    await fc.assert(
      fc.asyncProperty(bytes32(), async (seed) => {
        const wallet = zswapCoinKeysFromSeed(seed);

        expect(await auth.deriveCoinPublicKey(wallet.secretKey)).toStrictEqual({
          bytes: wallet.coinPublicKey,
        });
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});

describe('AuthZswapCoinKey property: layout', () => {
  it('derives the account through identifierOf for any secret key', async () => {
    await fc.assert(
      fc.asyncProperty(nonZeroSecretKey(), async (secretKey) => {
        const coinPublicKey = await auth.deriveCoinPublicKey(secretKey);
        const account = await auth.deriveIdentifier(secretKey);

        expect(account).toStrictEqual(await auth.identifierOf(coinPublicKey));
        expect(account).toStrictEqual(accountOf(coinPublicKey.bytes));
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('places any key unchanged in the left arm with a zero right arm', async () => {
    await fc.assert(
      fc.asyncProperty(bytes32(), async (bytes) => {
        expect(await auth.identifierOf({ bytes })).toStrictEqual(
          accountOf(bytes),
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});

describe('AuthZswapCoinKey property: separation', () => {
  it('gives distinct accounts for distinct secret keys', async () => {
    await fc.assert(
      fc.asyncProperty(
        nonZeroSecretKey(),
        nonZeroSecretKey(),
        async (secretKey, otherSecretKey) => {
          fc.pre(bytesToHex(secretKey) !== bytesToHex(otherSecretKey));

          expect(await auth.deriveIdentifier(secretKey)).not.toStrictEqual(
            await auth.deriveIdentifier(otherSecretKey),
          );
        },
      ),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
