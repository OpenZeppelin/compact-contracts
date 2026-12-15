import { readFileSync } from 'node:fs';
import { sampleContractAddress } from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  circuitSurface,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import { codeLines } from '#test-utils/compiler/sourceLines.js';
import { bytesToHex } from '#test-utils/fixtures/zswap.js';
import { pureCircuits } from '../../../../artifacts/crypto/authentication/test/mocks/MockAuthZswapCoinKey/contract/index.js';
import {
  accountOf,
  walletFrom,
  ZERO,
  ZERO_SECRET_KEY,
} from './AuthZswapCoinKeyTestUtils.js';
import { AuthZswapCoinKeySimulator } from './simulators/AuthZswapCoinKeySimulator.js';

const ALICE = walletFrom('AuthZswapCoinKey unit/alice');
const BOB = walletFrom('AuthZswapCoinKey unit/bob');
const CHARLIE = walletFrom('AuthZswapCoinKey unit/charlie');

const ARTIFACT = 'crypto/authentication/test/mocks/MockAuthZswapCoinKey';

const MODULE_SOURCE = readFileSync(
  new URL('../AuthZswapCoinKey.compact', import.meta.url),
  'utf8',
);

let auth: AuthZswapCoinKeySimulator;

describe('AuthZswapCoinKey', () => {
  beforeAll(async () => {
    auth = await AuthZswapCoinKeySimulator.create();
  });

  describe('deriveCoinPublicKey', () => {
    it("returns the wallet's coin public key", async () => {
      for (const wallet of [ALICE, BOB, CHARLIE]) {
        expect(await auth.deriveCoinPublicKey(wallet.secretKey)).toStrictEqual({
          bytes: wallet.coinPublicKey,
        });
      }
    });

    it('rejects a zero secret key', async () => {
      await expect(auth.deriveCoinPublicKey(ZERO)).rejects.toThrow(
        ZERO_SECRET_KEY,
      );
    });
  });

  describe('deriveIdentifier', () => {
    it("returns the wallet's coin public key as a left account with a zero right arm", async () => {
      for (const wallet of [ALICE, BOB, CHARLIE]) {
        expect(await auth.deriveIdentifier(wallet.secretKey)).toStrictEqual(
          accountOf(wallet.coinPublicKey),
        );
      }
    });

    it("equals identifierOf over the wallet's coin public key", async () => {
      expect(await auth.deriveIdentifier(ALICE.secretKey)).toStrictEqual(
        await auth.identifierOf({ bytes: ALICE.coinPublicKey }),
      );
    });

    it('produces distinct accounts for distinct keys', async () => {
      const accounts = await Promise.all(
        [ALICE, BOB, CHARLIE].map((wallet) =>
          auth.deriveIdentifier(wallet.secretKey),
        ),
      );

      expect(new Set(accounts.map(({ left }) => bytesToHex(left))).size).toBe(
        3,
      );
    });

    it('rejects a zero secret key', async () => {
      await expect(auth.deriveIdentifier(ZERO)).rejects.toThrow(
        ZERO_SECRET_KEY,
      );
    });
  });

  describe('identifierOf', () => {
    it('places the key bytes unchanged in the left arm with a zero right arm', async () => {
      const coinPublicKey = new Uint8Array(32).map((_, i) => i + 1);

      expect(await auth.identifierOf({ bytes: coinPublicKey })).toStrictEqual(
        accountOf(coinPublicKey),
      );
    });

    it('maps the zero key to the zero account', async () => {
      expect(await auth.identifierOf({ bytes: ZERO })).toStrictEqual({
        is_left: true,
        left: ZERO,
        right: { bytes: ZERO },
      });
    });
  });

  describe('authenticate', () => {
    it("returns a Caller holding the wallet's account", async () => {
      expect(await auth.authenticate(ALICE.secretKey)).toStrictEqual({
        identifier: accountOf(ALICE.coinPublicKey),
      });
    });

    it('equals deriveIdentifier over the key', async () => {
      expect((await auth.authenticate(BOB.secretKey)).identifier).toStrictEqual(
        await auth.deriveIdentifier(BOB.secretKey),
      );
    });

    // Dry deploys every instance at one dummy address unless given another.
    it('returns the same account on another deployment', async () => {
      const other = await AuthZswapCoinKeySimulator.create(
        isLiveBackend() ? {} : { contractAddress: sampleContractAddress() },
      );
      const expected = { identifier: accountOf(ALICE.coinPublicKey) };

      expect(other.contractAddress).not.toStrictEqual(auth.contractAddress);
      expect(await auth.authenticate(ALICE.secretKey)).toStrictEqual(expected);
      expect(await other.authenticate(ALICE.secretKey)).toStrictEqual(expected);
    });

    it('rejects a zero secret key', async () => {
      await expect(auth.authenticate(ZERO)).rejects.toThrow(ZERO_SECRET_KEY);
    });
  });

  describe('signature', () => {
    it('exposes authenticate(secretKey: Bytes<32>): Caller', () => {
      const authenticate = readContractInfo(ARTIFACT).circuits.find(
        ({ name }) => name === 'authenticate',
      );

      expect(authenticate?.arguments).toStrictEqual([
        { name: 'secretKey', type: { 'type-name': 'Bytes', length: 32 } },
      ]);
      expect(authenticate?.['result-type']).toMatchObject({
        'type-name': 'Struct',
        name: 'Caller',
        elements: [{ name: 'identifier' }],
      });
    });

    it('exposes identifierOf(coinPublicKey: ZswapCoinPublicKey)', () => {
      const identifierOf = readContractInfo(ARTIFACT).circuits.find(
        ({ name }) => name === 'identifierOf',
      );

      expect(identifierOf?.arguments).toStrictEqual([
        {
          name: 'coinPublicKey',
          type: {
            'type-name': 'Struct',
            name: 'ZswapCoinPublicKey',
            elements: [
              { name: 'bytes', type: { 'type-name': 'Bytes', length: 32 } },
            ],
          },
        },
      ]);
    });
  });

  describe('purity', () => {
    it('keeps the three derivations pure and authenticate provable through the mock counter', () => {
      expect(circuitSurface(readContractInfo(ARTIFACT))).toStrictEqual([
        { name: 'authenticate', pure: false, proof: true },
        { name: 'deriveCoinPublicKey', pure: true, proof: false },
        { name: 'deriveIdentifier', pure: true, proof: false },
        { name: 'identifierOf', pure: true, proof: false },
      ]);
    });

    it('runs the pure circuits off-chain to the same values', async () => {
      expect(pureCircuits.deriveCoinPublicKey(ALICE.secretKey)).toStrictEqual(
        await auth.deriveCoinPublicKey(ALICE.secretKey),
      );
      expect(pureCircuits.deriveIdentifier(ALICE.secretKey)).toStrictEqual(
        await auth.deriveIdentifier(ALICE.secretKey),
      );
      expect(
        pureCircuits.identifierOf({ bytes: ALICE.coinPublicKey }),
      ).toStrictEqual(await auth.identifierOf({ bytes: ALICE.coinPublicKey }));
    });

    it('declares no witness, holds no ledger, discloses nothing and asserts only a non-zero key', () => {
      const code = codeLines(MODULE_SOURCE);

      expect(code.filter((line) => /\bwitness\b/.test(line))).toStrictEqual([]);
      expect(code.filter((line) => /\bledger\b/.test(line))).toStrictEqual([]);
      expect(code.filter((line) => /\bdisclose\s*\(/.test(line))).toStrictEqual(
        [],
      );
      expect(code.filter((line) => /\bassert\s*\(/.test(line))).toStrictEqual([
        `assert(secretKey != default<Bytes<32>>, "${ZERO_SECRET_KEY}");`,
      ]);
    });

    it('never pads the ledger tag', () => {
      const code = codeLines(MODULE_SOURCE);

      expect(code.filter((line) => /\bpad\s*\(/.test(line))).toStrictEqual([]);
    });

    it('leaves the mock with no exported ledger state', async () => {
      await auth.authenticate(CHARLIE.secretKey);

      expect(await auth.getPublicState()).toStrictEqual({});
    });
  });
});
