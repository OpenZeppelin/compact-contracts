/**
 * Compatibility claims for the AuthZswapCoinKey module.
 *
 * The coin public key derivation is the ledger's wire format: the account
 * must equal the key a wallet shows. This suite pins it against the ledger
 * SDK and the ledger repository's own vectors.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX:
 *
 *   1. The module changed. Revert.
 *   2. A ledger SDK bump changed the derivation. The module must follow the
 *      new ledger version, and every stored account moves: a breaking change.
 *
 * The recorded vectors come from the ledger repository and are never
 * regenerated.
 */

import { beforeAll, describe, expect, it } from 'vitest';
import {
  accountOf,
  EDGE_SEEDS,
  edgeSeed,
  fromHex,
  LEDGER_KEY_VECTORS,
  zswapCoinKeysFromSeed,
} from './AuthZswapCoinKeyTestUtils.js';
import { AuthZswapCoinKeySimulator } from './simulators/AuthZswapCoinKeySimulator.js';

let auth: AuthZswapCoinKeySimulator;

beforeAll(async () => {
  auth = await AuthZswapCoinKeySimulator.create();
});

describe('AuthZswapCoinKey compatibility: ledger vectors', () => {
  it('derives the recorded public key from every recorded secret key', async () => {
    for (const vector of LEDGER_KEY_VECTORS) {
      expect(
        await auth.deriveCoinPublicKey(fromHex(vector.secretKey)),
        `seed ${vector.seed}`,
      ).toStrictEqual({ bytes: fromHex(vector.publicKey) });
    }
  });

  it('derives the recorded account from every recorded secret key', async () => {
    for (const vector of LEDGER_KEY_VECTORS) {
      expect(
        await auth.deriveIdentifier(fromHex(vector.secretKey)),
        `seed ${vector.seed}`,
      ).toStrictEqual(accountOf(fromHex(vector.publicKey)));
    }
  });

  it('reproduces every vector from its seed through the ledger SDK', () => {
    for (const vector of LEDGER_KEY_VECTORS) {
      expect(
        zswapCoinKeysFromSeed(fromHex(vector.seed)),
        `seed ${vector.seed}`,
      ).toStrictEqual({
        secretKey: fromHex(vector.secretKey),
        coinPublicKey: fromHex(vector.publicKey),
      });
    }
  });
});

describe('AuthZswapCoinKey compatibility: edge keys', () => {
  it('reaches each boundary key shape from its seed', () => {
    for (const { index, shape, hasShape } of EDGE_SEEDS) {
      const { secretKey } = zswapCoinKeysFromSeed(edgeSeed(index));

      expect(hasShape(secretKey), `${shape} (seed index ${index})`).toBe(true);
    }
  });

  it("derives the ledger SDK's coin public key for every boundary key", async () => {
    for (const { index, shape } of EDGE_SEEDS) {
      const wallet = zswapCoinKeysFromSeed(edgeSeed(index));

      expect(
        await auth.deriveCoinPublicKey(wallet.secretKey),
        `${shape} (seed index ${index})`,
      ).toStrictEqual({ bytes: wallet.coinPublicKey });
    }
  });
});

describe('AuthZswapCoinKey compatibility: recorded account', () => {
  it('authenticates the first vector to its recorded public key', async () => {
    const [vector] = LEDGER_KEY_VECTORS;

    expect(await auth.authenticate(fromHex(vector.secretKey))).toStrictEqual({
      identifier: accountOf(fromHex(vector.publicKey)),
    });
  });
});
