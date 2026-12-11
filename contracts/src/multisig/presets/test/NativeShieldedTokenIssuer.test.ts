import {
  type CompactType,
  CompactTypeBytes,
  CompactTypeSecp256k1Scalar,
  convertBigintToBytes,
  persistentHash,
} from '@midnight-ntwrk/compact-runtime';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { id, TypedDataEncoder } from 'ethers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as utils from '#test-utils/fixtures/address.js';
import {
  type EcdsaSignature,
  highSTwin,
  type Signer,
  sign,
  signerFromLabel,
} from '#test-utils/fixtures/ecdsa.js';
import { encodeShieldedCoinInfo } from '#test-utils/fixtures/nativeShieldedToken.js';
import { shieldedTestKey } from '#test-utils/fixtures/shieldedKey.js';
import {
  contractOwner,
  getQualifiedShieldedCoinInfo,
} from '#test-utils/harness/NativeShieldedTokenTracker.js';
import type {
  Maybe,
  QualifiedShieldedCoinInfo,
  ShieldedCoinInfo,
  ZswapCoinPublicKey,
} from '../../../../artifacts/multisig/presets/test/mocks/MockNativeShieldedTokenIssuer2To3/contract/index.js';
import {
  burnFromSelfMsgHash,
  burnMsgHash,
  bytesOf,
  executeMsgHash,
  hexOf,
  mintMsgHash,
  mintToSelfMsgHash,
} from '../../test/EcdsaTestUtils.js';
import {
  calculateSignerId,
  NativeShieldedTokenIssuer2To3Simulator,
} from './simulators/NativeShieldedTokenIssuer2To3Simulator.js';

// ─── Fixtures ─────────────────────────────────────────────────────

const INSTANCE_SALT = new Uint8Array(32).fill(0xaa);
const TOKEN_DOMAIN = new Uint8Array(32);
Buffer.from('smt:token:').copy(TOKEN_DOMAIN);
const TOKEN_NAME = 'MultiSig Token';
const TOKEN_SYMBOL = 'MST';
const TOKEN_DECIMALS = 6n;

// Real secp256k1 signers, deterministic from labels. A signer's on-chain
// identity is the commitment `calculateSignerId(pk, salt)`; authorization also
// needs a genuine ECDSA signature over the operation digest. Both are
// caller-agnostic (no `ownPublicKey` identity), so this spec runs unchanged on
// live.
const S1 = signerFromLabel('v3-signer-1');
const S2 = signerFromLabel('v3-signer-2');
const S3 = signerFromLabel('v3-signer-3');
const OUTSIDER = signerFromLabel('v3-outsider');

const COMMITMENT1 = calculateSignerId(S1.publicKey, INSTANCE_SALT);
const COMMITMENT2 = calculateSignerId(S2.publicKey, INSTANCE_SALT);
const COMMITMENT3 = calculateSignerId(S3.publicKey, INSTANCE_SALT);
const SIGNER_COMMITMENTS = [COMMITMENT1, COMMITMENT2, COMMITMENT3];

// The user recipient for `mint`. Assigned in `beforeAll` after `create()`: on
// live it resolves to the deployer's own coin public key (whose encryption key
// the node can resolve), so the minted coin is deliverable; dry → a synthetic
// user.
let USER_RECIPIENT: ZswapCoinPublicKey;

// ─── Signing helpers ──────────────────────────────────────────────

const addrBytes = (m: NativeShieldedTokenIssuer2To3Simulator): Uint8Array =>
  Uint8Array.from(Buffer.from(m.contractAddress, 'hex'));

/** The mint digest the contract computes for these params at its current nonce. */
async function mintDigest(
  m: NativeShieldedTokenIssuer2To3Simulator,
  recipient: ZswapCoinPublicKey,
  amount: bigint,
): Promise<Uint8Array> {
  return mintMsgHash({
    contractAddress: addrBytes(m),
    instanceSalt: INSTANCE_SALT,
    recipient: recipient.bytes,
    opNonce: await m.getNonce(),
    amount,
  });
}

/** The mint-to-self digest the contract computes for `amount` at its current nonce. */
async function mintToSelfDigest(
  m: NativeShieldedTokenIssuer2To3Simulator,
  amount: bigint,
): Promise<Uint8Array> {
  return mintToSelfMsgHash({
    contractAddress: addrBytes(m),
    instanceSalt: INSTANCE_SALT,
    opNonce: await m.getNonce(),
    amount,
  });
}

/** The burn digest the contract computes for these params at its current nonce. */
async function burnDigest(
  m: NativeShieldedTokenIssuer2To3Simulator,
  refundTo: ZswapCoinPublicKey,
  amount: bigint,
): Promise<Uint8Array> {
  return burnMsgHash({
    contractAddress: addrBytes(m),
    instanceSalt: INSTANCE_SALT,
    refundTo: refundTo.bytes,
    opNonce: await m.getNonce(),
    amount,
  });
}

/** The burn-from-self digest the contract computes for these params at its current nonce. */
async function burnFromSelfDigest(
  m: NativeShieldedTokenIssuer2To3Simulator,
  amount: bigint,
  coin: { nonce: Uint8Array; value: bigint },
): Promise<Uint8Array> {
  return burnFromSelfMsgHash({
    contractAddress: addrBytes(m),
    instanceSalt: INSTANCE_SALT,
    opNonce: await m.getNonce(),
    amount,
    coinNonce: coin.nonce,
    coinValue: coin.value,
  });
}

/** Mints, signing the correct digest with each of `signers`. */
async function mint(
  m: NativeShieldedTokenIssuer2To3Simulator,
  amount: bigint,
  recipient: ZswapCoinPublicKey,
  signers: Signer[],
): Promise<ShieldedCoinInfo> {
  const digest = await mintDigest(m, recipient, amount);
  return m.mint(
    amount,
    recipient,
    signers.map((s) => s.publicKey),
    signers.map((s) => sign(s, digest)),
  );
}

/** Mints to the contract itself, signing the correct digest with each of `signers`. */
async function mintToSelf(
  m: NativeShieldedTokenIssuer2To3Simulator,
  amount: bigint,
  signers: Signer[],
): Promise<ShieldedCoinInfo> {
  const digest = await mintToSelfDigest(m, amount);
  return m.mintToSelf(
    amount,
    signers.map((s) => s.publicKey),
    signers.map((s) => sign(s, digest)),
  );
}

/** Asserts `coin` is a well-formed coin of `m`'s token carrying `amount`. */
async function expectMintedCoin(
  m: NativeShieldedTokenIssuer2To3Simulator,
  coin: ShieldedCoinInfo,
  amount: bigint,
): Promise<void> {
  expect(coin.color).toStrictEqual(await m.tokenColor());
  expect(coin.value).toStrictEqual(amount);
  expect(coin.nonce).toBeInstanceOf(Uint8Array);
  expect(coin.nonce.length).toStrictEqual(32);
}

/**
 * The coin nonce rebuilt without `Prf`: `persistentHash` over the flat
 * preimage `{tag, r_1, s_1, ..., r_t, s_t}` in the Compact encoding.
 */
function referenceCoinNonce(signatures: EcdsaSignature[]): Uint8Array {
  const tag = new Uint8Array(32);
  Buffer.from('NativeShieldedTokenIssuer:nonce').copy(tag);
  const bytes32 = new CompactTypeBytes(32);
  const scalar = CompactTypeSecp256k1Scalar;
  const preimage: CompactType<EcdsaSignature[]> = {
    alignment: () =>
      bytes32
        .alignment()
        .concat(
          ...signatures.map(() =>
            scalar.alignment().concat(scalar.alignment()),
          ),
        ),
    toValue: (sigs) =>
      bytes32
        .toValue(tag)
        .concat(
          ...sigs.map((sig) =>
            scalar.toValue(sig.r).concat(scalar.toValue(sig.s)),
          ),
        ),
    fromValue: () => {
      throw new Error('referenceCoinNonce: encode only');
    },
  };
  return persistentHash(preimage, signatures);
}

/** A distinct 32-byte coin nonce, so two test coins are genuinely two UTXOs. */
function nonceOf(label: string): Uint8Array {
  const n = new Uint8Array(32);
  Buffer.from(label).copy(n);
  return n;
}

function makeQualifiedCoin(
  color: Uint8Array,
  value: bigint,
  mtIndex = 0n,
  nonce?: Uint8Array,
): QualifiedShieldedCoinInfo {
  return {
    nonce: nonce ?? new Uint8Array(32).fill(0),
    color,
    value,
    mt_index: mtIndex,
  };
}

// A holder's coin as it reaches `burn`: no `mt_index`, since the holder's tx
// pays it in. The nonce is backend-aware so a live run never replays a spent
// commitment.
function makeCoin(color: Uint8Array, value: bigint): ShieldedCoinInfo {
  return encodeShieldedCoinInfo(color, value);
}

let multisig: NativeShieldedTokenIssuer2To3Simulator;

// A live mint or burn takes up to ~150 s, so specs chaining four or five of them
// outrun the 600 s live test timeout.
const MULTI_TX_TIMEOUT = 1_200_000;

// A fresh multisig-token instance. Mutating groups build one per test
// (`beforeEach`); read-only groups build one per group (`beforeAll`) to save a
// live deploy tx.
// The dry simulator's default address is zero, which `mintToSelf` rejects as
// a zero recipient, so dry pins a non-zero one; live uses the deployed address.
const SELF_ADDRESS = utils.toHexPadded('SELF');
const freshMultisig = () =>
  NativeShieldedTokenIssuer2To3Simulator.create(
    INSTANCE_SALT,
    TOKEN_DOMAIN,
    TOKEN_NAME,
    TOKEN_SYMBOL,
    TOKEN_DECIMALS,
    SIGNER_COMMITMENTS,
    true,
    isLiveBackend() ? {} : { contractAddress: SELF_ADDRESS },
  );

describe('NativeShieldedTokenIssuer', () => {
  describe('constructor', () => {
    // The constructor derives the domain separator from hand-counted string
    // literals (`pad(25, "…")`). A miscount there fails every signature with
    // "invalid signature", which points at the signature rather than at the
    // length. Asserting the deployed separator against ethers localises it.
    it('should derive a domain separator matching ethers', async () => {
      multisig = await freshMultisig();

      expect(
        Buffer.from(
          (await multisig.getPublicState())._domainSeparator,
        ).toString('hex'),
      ).toEqual(
        TypedDataEncoder.hashDomain({
          name: 'NativeShieldedTokenIssuer',
          version: '1',
          salt: `0x${Buffer.from(INSTANCE_SALT).toString('hex')}`,
        }).slice(2),
      );
    });

    it('should initialize', async () => {
      multisig = await freshMultisig();
      expect(await multisig.getSignerCount()).toEqual(3n);
      expect(await multisig.getThreshold()).toEqual(2n);
    });

    it('should register all signer commitments', async () => {
      multisig = await freshMultisig();
      for (const commitment of SIGNER_COMMITMENTS) {
        expect(await multisig.isSigner(commitment)).toEqual(true);
      }
    });

    it('should reject a non-signer commitment', async () => {
      multisig = await freshMultisig();
      const unknown = await multisig._calculateSignerId(
        OUTSIDER.publicKey,
        INSTANCE_SALT,
      );
      expect(await multisig.isSigner(unknown)).toEqual(false);
    });

    it('should fail with duplicate signer commitments', async () => {
      await expect(
        NativeShieldedTokenIssuer2To3Simulator.create(
          INSTANCE_SALT,
          TOKEN_DOMAIN,
          TOKEN_NAME,
          TOKEN_SYMBOL,
          TOKEN_DECIMALS,
          [COMMITMENT1, COMMITMENT1, COMMITMENT2],
          true,
        ),
      ).rejects.toThrow('Signer: signer already active');
    });

    it('should fail when the instance salt is zero', async () => {
      await expect(
        NativeShieldedTokenIssuer2To3Simulator.create(
          new Uint8Array(32),
          TOKEN_DOMAIN,
          TOKEN_NAME,
          TOKEN_SYMBOL,
          TOKEN_DECIMALS,
          SIGNER_COMMITMENTS,
          true,
        ),
      ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid salt');
    });

    it('stores the token metadata', async () => {
      multisig = await freshMultisig();
      expect(await multisig.name()).toStrictEqual(TOKEN_NAME);
      expect(await multisig.symbol()).toStrictEqual(TOKEN_SYMBOL);
      expect(await multisig.decimals()).toStrictEqual(TOKEN_DECIMALS);
    });

    it('surfaces the composed state in ledger()', async () => {
      multisig = await freshMultisig();
      const state = await multisig.getPublicState();
      expect(state._counter).toStrictEqual(0n);
      expect(state._domainSeparator).toStrictEqual(
        bytesOf(
          TypedDataEncoder.hashDomain({
            name: 'NativeShieldedTokenIssuer',
            version: '1',
            salt: hexOf(INSTANCE_SALT),
          }),
        ),
      );
      expect(state._instanceSalt).toStrictEqual(INSTANCE_SALT);
      expect(state._signerCount).toStrictEqual(3n);
      expect(state._threshold).toStrictEqual(2n);
      for (const commitment of SIGNER_COMMITMENTS) {
        expect(state._signers.member(commitment)).toStrictEqual(true);
      }
      expect(state._domain).toStrictEqual(TOKEN_DOMAIN);
      expect(state._name).toStrictEqual(TOKEN_NAME);
      expect(state._symbol).toStrictEqual(TOKEN_SYMBOL);
      expect(state._decimals).toStrictEqual(TOKEN_DECIMALS);
      expect(state._isInitialized).toStrictEqual(true);
    });
  });

  describe('when initialized', () => {
    // USER_RECIPIENT is stable (deployer key on live, synthetic on dry), so
    // resolve it once after the first deploy. The read-only `view` and
    // `_calculateSignerId` groups run first and reuse this shared deploy;
    // mutating groups below build their own fresh instance per test.
    beforeAll(async () => {
      multisig = await freshMultisig();
      USER_RECIPIENT = shieldedTestKey().left;
    });

    describe('view', () => {
      it('getNonce should start at 0', async () => {
        expect(await multisig.getNonce()).toEqual(0n);
      });

      it('getSignerCount should return 3', async () => {
        expect(await multisig.getSignerCount()).toEqual(3n);
      });

      it('getThreshold should return 2', async () => {
        expect(await multisig.getThreshold()).toEqual(2n);
      });

      it('tokenColor is non-zero', async () => {
        expect(await multisig.tokenColor()).not.toEqual(new Uint8Array(32));
      });

      it('tokenColor is deterministic', async () => {
        expect(await multisig.tokenColor()).toEqual(
          await multisig.tokenColor(),
        );
      });
    });

    describe('_calculateSignerId', () => {
      it('should produce deterministic commitments', async () => {
        const c1 = await multisig._calculateSignerId(
          S1.publicKey,
          INSTANCE_SALT,
        );
        const c2 = await multisig._calculateSignerId(
          S1.publicKey,
          INSTANCE_SALT,
        );
        expect(c1).toEqual(c2);
      });

      it('should produce different commitments for different keys', async () => {
        const c1 = await multisig._calculateSignerId(
          S1.publicKey,
          INSTANCE_SALT,
        );
        const c2 = await multisig._calculateSignerId(
          S2.publicKey,
          INSTANCE_SALT,
        );
        expect(c1).not.toEqual(c2);
      });

      it('should produce different commitments for different salts', async () => {
        const salt2 = new Uint8Array(32).fill(0xcc);
        const c1 = await multisig._calculateSignerId(
          S1.publicKey,
          INSTANCE_SALT,
        );
        const c2 = await multisig._calculateSignerId(S1.publicKey, salt2);
        expect(c1).not.toEqual(c2);
      });

      it('should match registered commitments', async () => {
        expect(
          await multisig._calculateSignerId(S1.publicKey, INSTANCE_SALT),
        ).toEqual(COMMITMENT1);
        expect(
          await multisig._calculateSignerId(S2.publicKey, INSTANCE_SALT),
        ).toEqual(COMMITMENT2);
        expect(
          await multisig._calculateSignerId(S3.publicKey, INSTANCE_SALT),
        ).toEqual(COMMITMENT3);
      });
    });

    describe('mint', () => {
      beforeEach(async () => {
        multisig = await freshMultisig();
      });

      it('should mint to a user recipient with signers 0 and 1', async () => {
        const coin = await mint(multisig, 100n, USER_RECIPIENT, [S1, S2]);
        await expectMintedCoin(multisig, coin, 100n);
      });

      it('should mint to a user recipient with signers 0 and 2', async () => {
        const coin = await mint(multisig, 100n, USER_RECIPIENT, [S1, S3]);
        await expectMintedCoin(multisig, coin, 100n);
      });

      it('should mint to a user recipient with signers 1 and 2', async () => {
        const coin = await mint(multisig, 100n, USER_RECIPIENT, [S2, S3]);
        await expectMintedCoin(multisig, coin, 100n);
      });

      it('derives a different nonce on each mint', async () => {
        const first = await mint(multisig, 100n, USER_RECIPIENT, [S1, S2]);
        const second = await mint(multisig, 100n, USER_RECIPIENT, [S1, S2]);
        expect(first.nonce).not.toEqual(second.nonce);
      });

      it('rejects a zero recipient', async () => {
        await expect(
          mint(multisig, 100n, utils.ZERO_KEY.left, [S1, S2]),
        ).rejects.toThrow('NativeShieldedToken: invalid recipient');
      });

      it('should reject duplicate signer', async () => {
        await expect(
          mint(multisig, 100n, USER_RECIPIENT, [S1, S1]),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: duplicate signer');
      });

      it('should reject a non-signer pubkey', async () => {
        await expect(
          mint(multisig, 100n, USER_RECIPIENT, [S1, OUTSIDER]),
        ).rejects.toThrow('Signer: not a signer');
      });

      it('should reject a signature from the wrong key', async () => {
        // S2's pubkey is registered, but S3 produced the signature.
        const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);
        await expect(
          multisig.mint(
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S3, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('should reject a signature over a different digest', async () => {
        const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);
        const wrongDigest = await mintDigest(multisig, USER_RECIPIENT, 999n);
        await expect(
          multisig.mint(
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, wrongDigest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      describe('parameter binding', () => {
        it('should reject a signature bound to a different amount', async () => {
          const digest = await mintDigest(multisig, USER_RECIPIENT, 999n);

          await expect(
            multisig.mint(
              100n,
              USER_RECIPIENT,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
        });

        it('should reject a signature bound to a different recipient', async () => {
          // `shieldedTestKey()` is deterministic, so a second call would return
          // the same key and the digests would match
          const other = utils.encodeToPK('OTHER_RECIPIENT');
          const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);

          await expect(
            multisig.mint(
              100n,
              other,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
        });

        it('should reject a mint signature replayed as a mint-to-self', async () => {
          const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);

          await expect(
            multisig.mintToSelf(
              100n,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
        });

        it('should reject a mint-to-self signature replayed as a mint', async () => {
          const digest = await mintToSelfDigest(multisig, 100n);

          await expect(
            multisig.mint(
              100n,
              USER_RECIPIENT,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
        });

        it('should reject a burn signature replayed as a mint', async () => {
          const digest = await burnDigest(multisig, USER_RECIPIENT, 100n);

          await expect(
            multisig.mint(
              100n,
              USER_RECIPIENT,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
        });

        it('should reject a mint signature replayed as a burn', async () => {
          const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);
          const coin = makeCoin(await multisig.tokenColor(), 100n);

          await expect(
            multisig.burn(
              coin,
              100n,
              USER_RECIPIENT,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
        });

        it('should reject a mint signature replayed as a burn-from-self', async () => {
          const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);
          const coin = makeQualifiedCoin(await multisig.tokenColor(), 100n);

          await expect(
            multisig.burnFromSelf(
              coin,
              100n,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
        });

        it('should reject a burn signature replayed as a burn-from-self', async () => {
          const digest = await burnDigest(multisig, USER_RECIPIENT, 100n);
          const coin = makeQualifiedCoin(await multisig.tokenColor(), 100n);

          await expect(
            multisig.burnFromSelf(
              coin,
              100n,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
        });

        it('should reject a burn-from-self signature replayed as a burn', async () => {
          const coin = makeCoin(await multisig.tokenColor(), 100n);
          const digest = await burnFromSelfDigest(multisig, 100n, {
            nonce: coin.nonce,
            value: coin.value,
          });

          await expect(
            multisig.burn(
              coin,
              100n,
              USER_RECIPIENT,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
        });
      });

      // Each of these signs a digest that differs from the contract's only in
      // the encoding decision named, so a passing mint would mean that
      // decision had silently changed. The wrong digests are built with
      // ethers, not with this repo's encoders.
      describe('encoding scheme', () => {
        const MINT_TYPES = {
          Mint: [
            { name: 'contractAddress', type: 'bytes32' },
            { name: 'recipient', type: 'bytes32' },
            { name: 'nonce', type: 'uint256' },
            { name: 'amount', type: 'uint256' },
          ],
        };
        const MINT_TO_SELF_TYPES = {
          MintToSelf: [
            { name: 'contractAddress', type: 'bytes32' },
            { name: 'nonce', type: 'uint256' },
            { name: 'amount', type: 'uint256' },
          ],
        };

        const mintValue = (
          m: NativeShieldedTokenIssuer2To3Simulator,
          nonce: bigint,
        ) => ({
          contractAddress: hexOf(addrBytes(m)),
          recipient: hexOf(USER_RECIPIENT.bytes),
          nonce,
          amount: 100n,
        });

        const ourDomain = {
          name: 'NativeShieldedTokenIssuer',
          version: '1',
          salt: hexOf(INSTANCE_SALT),
        };

        const mintWith = async (digest: Uint8Array) =>
          multisig.mint(
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          );

        it('should use the type hashes ethers derives', () => {
          const BURN_TYPES = {
            Burn: [
              { name: 'contractAddress', type: 'bytes32' },
              { name: 'refundTo', type: 'bytes32' },
              { name: 'nonce', type: 'uint256' },
              { name: 'amount', type: 'uint256' },
            ],
          };
          const BURN_FROM_SELF_TYPES = {
            BurnFromSelf: [
              { name: 'contractAddress', type: 'bytes32' },
              { name: 'nonce', type: 'uint256' },
              { name: 'amount', type: 'uint256' },
              { name: 'coinNonce', type: 'bytes32' },
              { name: 'coinValue', type: 'uint256' },
            ],
          };

          // `id` is keccak256 over the UTF-8 bytes, which is how EIP-712
          // defines a type hash.
          expect(
            id(TypedDataEncoder.from(MINT_TYPES).encodeType('Mint')),
          ).toEqual(
            '0x652d4dad8fb26c5c50c987d419dc935314a01ed45db159f230adc1a7e902911c',
          );
          expect(
            id(
              TypedDataEncoder.from(MINT_TO_SELF_TYPES).encodeType(
                'MintToSelf',
              ),
            ),
          ).toEqual(
            '0xf8b31e4e0f2d103382b4b372ac65a7adcd0389398d246c5ec2c9093853db4991',
          );
          expect(
            id(TypedDataEncoder.from(BURN_TYPES).encodeType('Burn')),
          ).toEqual(
            '0x968e03a5ba91c8dd2756795ac657521306e0d97ce81ebf9b682445a286fcebef',
          );
          expect(
            id(
              TypedDataEncoder.from(BURN_FROM_SELF_TYPES).encodeType(
                'BurnFromSelf',
              ),
            ),
          ).toEqual(
            '0x50a1f288bab8774b1f558631c775da49ec204e07cf88539bca8eb98cacf45be9',
          );
        });

        // Without the 0x1901 envelope the struct hash is not a typed-data
        // digest, so signing it must not authorize anything.
        it('should reject a signature over the bare struct hash', async () => {
          const structHash = bytesOf(
            TypedDataEncoder.hashStruct(
              'Mint',
              MINT_TYPES,
              mintValue(multisig, await multisig.getNonce()),
            ),
          );

          await expect(mintWith(structHash)).rejects.toThrow(
            'Secp256k1EcdsaMultisig: invalid signature',
          );
        });

        // The property EIP-712 is here for: a signature obtained under any
        // other application's domain cannot be replayed against this one.
        it('should reject a digest built under a different domain', async () => {
          const digest = bytesOf(
            TypedDataEncoder.hash(
              { ...ourDomain, name: 'SomeOtherApp' },
              MINT_TYPES,
              mintValue(multisig, await multisig.getNonce()),
            ),
          );

          await expect(mintWith(digest)).rejects.toThrow(
            'Secp256k1EcdsaMultisig: invalid signature',
          );
        });

        // The salt is the only per-deployment and per-network separator the
        // domain carries, so a digest under a different salt must not verify.
        it('should reject a digest built under a different salt', async () => {
          const digest = bytesOf(
            TypedDataEncoder.hash(
              { ...ourDomain, salt: hexOf(new Uint8Array(32).fill(0xee)) },
              MINT_TYPES,
              mintValue(multisig, await multisig.getNonce()),
            ),
          );

          await expect(mintWith(digest)).rejects.toThrow(
            'Secp256k1EcdsaMultisig: invalid signature',
          );
        });

        // The type hash is the struct's first word, so renaming a field --
        // which leaves every value identical -- must change the digest.
        it('should reject a digest whose type hash differs', async () => {
          const renamed = {
            Mint: MINT_TYPES.Mint.map((f) =>
              f.name === 'amount' ? { ...f, name: 'value' } : f,
            ),
          };
          const v = mintValue(multisig, await multisig.getNonce());
          const { amount, ...rest } = v;
          const digest = bytesOf(
            TypedDataEncoder.hash(ourDomain, renamed, {
              ...rest,
              value: amount,
            }),
          );

          await expect(mintWith(digest)).rejects.toThrow(
            'Secp256k1EcdsaMultisig: invalid signature',
          );
        });

        // The defect `utils/EvmAbi` exists to prevent: Compact's native
        // integer cast is little-endian, which no EVM signer produces. Built
        // by hand because no correct implementation will produce it.
        it('should reject a signature over little-endian encoded integers', async () => {
          const nonce = await multisig.getNonce();
          const le = (v: bigint) => convertBigintToBytes(32, v, 'V3.test');
          const typeHash = bytesOf(
            id(TypedDataEncoder.from(MINT_TYPES).encodeType('Mint')),
          );

          const structHash = keccak_256(
            Buffer.concat(
              [
                typeHash,
                addrBytes(multisig),
                USER_RECIPIENT.bytes,
                le(nonce),
                le(100n),
              ].map(Buffer.from),
            ),
          );
          const digest = keccak_256(
            Buffer.concat([
              Buffer.from([0x19, 0x01]),
              Buffer.from(bytesOf(TypedDataEncoder.hashDomain(ourDomain))),
              Buffer.from(structHash),
            ]),
          );

          await expect(mintWith(digest)).rejects.toThrow(
            'Secp256k1EcdsaMultisig: invalid signature',
          );
        });
      });

      it('should reject a high-s signature', async () => {
        const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);
        // The twin verifies under plain ECDSA, so only the low-s gate can
        // reject it.
        await expect(
          multisig.mint(
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), highSTwin(sign(S2, digest))],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('should increment nonce after mint', async () => {
        expect(await multisig.getNonce()).toEqual(0n);
        await mint(multisig, 100n, USER_RECIPIENT, [S1, S2]);
        expect(await multisig.getNonce()).toEqual(1n);
      });

      it('should increment nonce on each mint', async () => {
        await mint(multisig, 100n, USER_RECIPIENT, [S1, S2]);
        await mint(multisig, 200n, USER_RECIPIENT, [S1, S3]);
        await mint(multisig, 300n, USER_RECIPIENT, [S2, S3]);
        expect(await multisig.getNonce()).toEqual(3n);
      });

      it('should accept zero amount', async () => {
        const coin = await mint(multisig, 0n, USER_RECIPIENT, [S1, S2]);
        await expectMintedCoin(multisig, coin, 0n);
      });

      it('should reject signatures replayed after the nonce moves', async () => {
        const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);
        const pubkeys = [S1.publicKey, S2.publicKey];
        const sigs = [sign(S1, digest), sign(S2, digest)];

        await multisig.mint(100n, USER_RECIPIENT, pubkeys, sigs);
        expect(await multisig.getNonce()).toEqual(1n);
        await expect(
          multisig.mint(100n, USER_RECIPIENT, pubkeys, sigs),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });
    });

    // `mintToSelf` claims the coin for the contract in the same call, so the
    // spend proof is a `burnFromSelf` of that coin on both backends: the
    // tracker recovers its `mt_index` on live, dry accepts `0n`.
    describe('mintToSelf', () => {
      beforeEach(async () => {
        multisig = await freshMultisig();
      });

      /** Mints `amount` to the contract and returns the spendable held coin. */
      async function heldCoin(
        amount: bigint,
        signers: Signer[],
      ): Promise<QualifiedShieldedCoinInfo> {
        const coin = await mintToSelf(multisig, amount, signers);
        await expectMintedCoin(multisig, coin, amount);
        return getQualifiedShieldedCoinInfo(contractOwner(multisig), coin);
      }

      it('mints a held coin with signers 0 and 1', async () => {
        await heldCoin(100n, [S1, S2]);
      });

      it('mints a held coin with signers 0 and 2', async () => {
        await heldCoin(100n, [S1, S3]);
      });

      it('mints a held coin with signers 1 and 2', async () => {
        await heldCoin(100n, [S2, S3]);
      });

      it('mints a coin the contract can burn from self', async () => {
        const coin = await heldCoin(100n, [S1, S2]);
        const digest = await burnFromSelfDigest(multisig, 100n, coin);
        const change = await multisig.burnFromSelf(
          coin,
          100n,
          [S1.publicKey, S2.publicKey],
          [sign(S1, digest), sign(S2, digest)],
        );
        expect(change.is_some).toStrictEqual(false);
      });

      it('derives a different nonce on each mint', async () => {
        const first = await mintToSelf(multisig, 100n, [S1, S2]);
        const second = await mintToSelf(multisig, 100n, [S1, S2]);
        expect(first.nonce).not.toEqual(second.nonce);
      });

      it('rejects a duplicate signer', async () => {
        await expect(mintToSelf(multisig, 100n, [S1, S1])).rejects.toThrow(
          'Secp256k1EcdsaMultisig: duplicate signer',
        );
      });

      it('rejects a non-signer pubkey', async () => {
        await expect(
          mintToSelf(multisig, 100n, [S1, OUTSIDER]),
        ).rejects.toThrow('Signer: not a signer');
      });

      it('rejects a signature bound to a different amount', async () => {
        const digest = await mintToSelfDigest(multisig, 999n);
        await expect(
          multisig.mintToSelf(
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });
    });

    describe('coin nonce', () => {
      beforeEach(async () => {
        multisig = await freshMultisig();
      });

      const signAll = (signers: Signer[], digest: Uint8Array) =>
        signers.map((s) => sign(s, digest));

      it('mint takes the coin nonce from the submitted signatures', async () => {
        const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);
        const signatures = signAll([S1, S2], digest);
        const coin = await multisig.mint(
          100n,
          USER_RECIPIENT,
          [S1.publicKey, S2.publicKey],
          signatures,
        );
        expect(coin.nonce).toStrictEqual(referenceCoinNonce(signatures));
        expect(coin.nonce).toStrictEqual(
          await multisig._calculateCoinNonce(signatures),
        );
      });

      it('mintToSelf takes the coin nonce from the submitted signatures', async () => {
        const digest = await mintToSelfDigest(multisig, 100n);
        const signatures = signAll([S1, S2], digest);
        const coin = await multisig.mintToSelf(
          100n,
          [S1.publicKey, S2.publicKey],
          signatures,
        );
        expect(coin.nonce).toStrictEqual(referenceCoinNonce(signatures));
        expect(coin.nonce).toStrictEqual(
          await multisig._calculateCoinNonce(signatures),
        );
      });

      it('differs between two signer pairs at one opNonce', async () => {
        const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);
        const signatures12 = signAll([S1, S2], digest);
        const signatures13 = signAll([S1, S3], digest);
        const nonce12 = await multisig._calculateCoinNonce(signatures12);
        const nonce13 = await multisig._calculateCoinNonce(signatures13);
        expect(nonce12).not.toStrictEqual(nonce13);

        const coin = await multisig.mint(
          100n,
          USER_RECIPIENT,
          [S1.publicKey, S3.publicKey],
          signatures13,
        );
        expect(coin.nonce).toStrictEqual(nonce13);
      });

      it('differs for the same signers in the other order', async () => {
        const digest = await mintDigest(multisig, USER_RECIPIENT, 100n);
        const forward = signAll([S1, S2], digest);
        const reversed = signAll([S2, S1], digest);
        expect(await multisig._calculateCoinNonce(forward)).not.toStrictEqual(
          await multisig._calculateCoinNonce(reversed),
        );

        const coin = await multisig.mint(
          100n,
          USER_RECIPIENT,
          [S2.publicKey, S1.publicKey],
          reversed,
        );
        expect(coin.nonce).toStrictEqual(referenceCoinNonce(reversed));
      });

      it.skipIf(isLiveBackend())(
        'returns change of value minus amount on a partial burnFromSelf of a mintToSelf coin',
        async () => {
          const held = await getQualifiedShieldedCoinInfo(
            contractOwner(multisig),
            await mintToSelf(multisig, 100n, [S1, S2]),
          );
          const digest = await burnFromSelfDigest(multisig, 40n, held);
          const change = await multisig.burnFromSelf(
            held,
            40n,
            [S2.publicKey, S3.publicKey],
            signAll([S2, S3], digest),
          );
          expect(change.is_some).toStrictEqual(true);
          expect(change.value.value).toStrictEqual(60n);
          expect(change.value.color).toStrictEqual(await multisig.tokenColor());
        },
      );
    });

    // `burn` receives the holder's coin from the tx and spends it in the same
    // call, so a fabricated coin is fine on dry. On live the coin must exist:
    // mint to the deployer key, then burn that coin with the same key as
    // `refundTo`, so the change stays resolvable.
    describe('burn', () => {
      beforeEach(async () => {
        multisig = await freshMultisig();
      });

      /** Burns `amount` of a fresh `coinValue` coin, signing with `signers`. */
      async function burn(
        amount: bigint,
        coinValue: bigint,
        signers: Signer[],
        refundTo: ZswapCoinPublicKey = USER_RECIPIENT,
      ): Promise<Maybe<ShieldedCoinInfo>> {
        // Live burns the minted coin as-is (the linkable flow); dry's
        // fresh-nonce coin models the private one.
        const coin = isLiveBackend()
          ? await mint(multisig, coinValue, USER_RECIPIENT, [S1, S2])
          : makeCoin(await multisig.tokenColor(), coinValue);
        const digest = await burnDigest(multisig, refundTo, amount);
        return multisig.burn(
          coin,
          amount,
          refundTo,
          signers.map((s) => s.publicKey),
          signers.map((s) => sign(s, digest)),
        );
      }

      it('burns a holder coin in full with signers 0 and 1', async () => {
        const refund = await burn(100n, 100n, [S1, S2]);
        expect(refund.is_some).toStrictEqual(false);
      });

      it('burns a holder coin with signers 0 and 2', async () => {
        const refund = await burn(100n, 100n, [S1, S3]);
        expect(refund.is_some).toStrictEqual(false);
      });

      it('burns a holder coin with signers 1 and 2', async () => {
        const refund = await burn(100n, 100n, [S2, S3]);
        expect(refund.is_some).toStrictEqual(false);
      });

      it('refunds the remainder to refundTo on a partial burn', async () => {
        const refund = await burn(50n, 100n, [S1, S2]);
        expect(refund.is_some).toStrictEqual(true);
        expect(refund.value.value).toStrictEqual(50n);
        expect(refund.value.color).toStrictEqual(await multisig.tokenColor());
      });

      it('refunds the whole coin on a zero burn', async () => {
        const refund = await burn(0n, 100n, [S1, S2]);
        expect(refund.is_some).toStrictEqual(true);
        expect(refund.value.value).toStrictEqual(100n);
      });

      // TODO: unskip once compact-runtime commits coin values above Uint<64>.
      describe.skip('above the per-mint cap', () => {
        const COIN_VALUE = 2n ** 80n;

        it('burns one above Uint<64> and refunds the remainder', async () => {
          const refund = await burn(2n ** 64n, COIN_VALUE, [S1, S2]);
          expect(refund.is_some).toStrictEqual(true);
          expect(refund.value.value).toStrictEqual(COIN_VALUE - 2n ** 64n);
          expect(refund.value.color).toStrictEqual(await multisig.tokenColor());
        });

        it('burns the whole coin with no refund', async () => {
          const refund = await burn(COIN_VALUE, COIN_VALUE, [S1, S2]);
          expect(refund.is_some).toStrictEqual(false);
        });

        it('refunds exactly 1 when burning one below the coin value', async () => {
          const refund = await burn(COIN_VALUE - 1n, COIN_VALUE, [S1, S2]);
          expect(refund.is_some).toStrictEqual(true);
          expect(refund.value.value).toStrictEqual(1n);
        });
      });

      it('shares the nonce with every operation', {
        timeout: MULTI_TX_TIMEOUT,
      }, async () => {
        const coin = await mint(multisig, 100n, USER_RECIPIENT, [S1, S2]);
        expect(await multisig.getNonce()).toEqual(1n);

        const held = await getQualifiedShieldedCoinInfo(
          contractOwner(multisig),
          await mintToSelf(multisig, 100n, [S1, S3]),
        );
        expect(await multisig.getNonce()).toEqual(2n);

        const digest = await burnDigest(multisig, USER_RECIPIENT, 100n);
        await multisig.burn(
          coin,
          100n,
          USER_RECIPIENT,
          [S1.publicKey, S3.publicKey],
          [sign(S1, digest), sign(S3, digest)],
        );
        expect(await multisig.getNonce()).toEqual(3n);

        const selfDigest = await burnFromSelfDigest(multisig, 100n, held);
        await multisig.burnFromSelf(
          held,
          100n,
          [S2.publicKey, S3.publicKey],
          [sign(S2, selfDigest), sign(S3, selfDigest)],
        );
        expect(await multisig.getNonce()).toEqual(4n);
      });

      it('rejects a signature bound to a different refundTo', async () => {
        const other = utils.encodeToPK('OTHER_REFUND');
        const coin = makeCoin(await multisig.tokenColor(), 100n);
        const digest = await burnDigest(multisig, other, 100n);
        await expect(
          multisig.burn(
            coin,
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('rejects a signature bound to a different amount', async () => {
        const coin = makeCoin(await multisig.tokenColor(), 100n);
        const digest = await burnDigest(multisig, USER_RECIPIENT, 50n);
        await expect(
          multisig.burn(
            coin,
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('rejects an amount matching the approved one only in its low 64 bits', async () => {
        const coin = makeCoin(await multisig.tokenColor(), 2n ** 80n);
        const digest = await burnDigest(multisig, USER_RECIPIENT, 1n);
        await expect(
          multisig.burn(
            coin,
            2n ** 64n + 1n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('rejects a duplicate signer', async () => {
        const coin = makeCoin(await multisig.tokenColor(), 100n);
        const digest = await burnDigest(multisig, USER_RECIPIENT, 100n);
        await expect(
          multisig.burn(
            coin,
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S1.publicKey],
            [sign(S1, digest), sign(S1, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: duplicate signer');
      });

      it('rejects a non-signer pubkey', async () => {
        const coin = makeCoin(await multisig.tokenColor(), 100n);
        const digest = await burnDigest(multisig, USER_RECIPIENT, 100n);
        await expect(
          multisig.burn(
            coin,
            100n,
            USER_RECIPIENT,
            [S1.publicKey, OUTSIDER.publicKey],
            [sign(S1, digest), sign(OUTSIDER, digest)],
          ),
        ).rejects.toThrow('Signer: not a signer');
      });

      it('rejects a wrong token color', async () => {
        const coin = makeCoin(new Uint8Array(32).fill(0xde), 100n);
        const digest = await burnDigest(multisig, USER_RECIPIENT, 100n);
        await expect(
          multisig.burn(
            coin,
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('NativeShieldedToken: wrong token');
      });

      it('rejects an amount above the coin value', async () => {
        const coin = makeCoin(await multisig.tokenColor(), 99n);
        const digest = await burnDigest(multisig, USER_RECIPIENT, 100n);
        await expect(
          multisig.burn(
            coin,
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('NativeShieldedToken: insufficient coin value');
      });

      it('checks an amount above Uint<64> against the coin value', async () => {
        const coin = makeCoin(await multisig.tokenColor(), 100n);
        const digest = await burnDigest(multisig, USER_RECIPIENT, 2n ** 64n);
        await expect(
          multisig.burn(
            coin,
            2n ** 64n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('NativeShieldedToken: insufficient coin value');
      });

      it('rejects a zero refundTo', async () => {
        const coin = makeCoin(await multisig.tokenColor(), 100n);
        const digest = await burnDigest(multisig, utils.ZERO_KEY.left, 100n);
        await expect(
          multisig.burn(
            coin,
            100n,
            utils.ZERO_KEY.left,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('NativeShieldedToken: invalid refund target');
      });
    });

    // A successful burn-from-self spends a real coin of the contract's own
    // token. Recovering the coin's `mt_index` on live is the wallet SDK's
    // ciphertext-discovery job, out of scope for the coin tracker. The
    // rejection paths below throw before the receive/spend, so they run on both
    // backends; the success paths are dry-only.
    describe('burnFromSelf', () => {
      beforeEach(async () => {
        multisig = await freshMultisig();
      });

      // Happy-path burns execute a real spend, so they are dry-only until the
      // live harness can fund and track the burned coin.
      describe.skipIf(isLiveBackend())('happy path (dry only)', () => {
        async function burnFromSelf(
          amount: bigint,
          coinValue: bigint,
          signers: Signer[],
        ): Promise<Maybe<ShieldedCoinInfo>> {
          const coin = makeQualifiedCoin(
            await multisig.tokenColor(),
            coinValue,
          );
          const digest = await burnFromSelfDigest(multisig, amount, coin);
          return multisig.burnFromSelf(
            coin,
            amount,
            signers.map((s) => s.publicKey),
            signers.map((s) => sign(s, digest)),
          );
        }

        it('should burn a held coin with signers 0 and 1', async () => {
          const change = await burnFromSelf(100n, 100n, [S1, S2]);
          expect(change.is_some).toStrictEqual(false);
        });

        it('should burn a held coin with signers 0 and 2', async () => {
          const change = await burnFromSelf(100n, 100n, [S1, S3]);
          expect(change.is_some).toStrictEqual(false);
        });

        it('should burn a held coin with signers 1 and 2', async () => {
          const change = await burnFromSelf(100n, 100n, [S2, S3]);
          expect(change.is_some).toStrictEqual(false);
        });

        it('returns the change coin on a partial burn', async () => {
          const change = await burnFromSelf(50n, 100n, [S1, S2]);
          expect(change.is_some).toStrictEqual(true);
          expect(change.value.value).toStrictEqual(50n);
          expect(change.value.color).toStrictEqual(await multisig.tokenColor());
        });

        it('returns the whole coin as change on a zero burn', async () => {
          const change = await burnFromSelf(0n, 100n, [S1, S2]);
          expect(change.is_some).toStrictEqual(true);
          expect(change.value.value).toStrictEqual(100n);
          expect(change.value.color).toStrictEqual(await multisig.tokenColor());
        });

        it('should share nonce across mint and burn-from-self', async () => {
          await mint(multisig, 100n, USER_RECIPIENT, [S1, S2]);
          expect(await multisig.getNonce()).toEqual(1n);

          await burnFromSelf(50n, 100n, [S1, S3]);
          expect(await multisig.getNonce()).toEqual(2n);
        });

        // TODO: unskip once compact-runtime commits coin values above Uint<64>.
        describe.skip('above the per-mint cap', () => {
          const COIN_VALUE = 2n ** 80n;

          it('burns one above Uint<64> and returns the remainder as change', async () => {
            const change = await burnFromSelf(2n ** 64n, COIN_VALUE, [S1, S2]);
            expect(change.is_some).toStrictEqual(true);
            expect(change.value.value).toStrictEqual(COIN_VALUE - 2n ** 64n);
            expect(change.value.color).toStrictEqual(
              await multisig.tokenColor(),
            );
          });

          it('burns the whole coin with no change', async () => {
            const change = await burnFromSelf(COIN_VALUE, COIN_VALUE, [S1, S2]);
            expect(change.is_some).toStrictEqual(false);
          });

          it('returns change of exactly 1 when burning one below the coin value', async () => {
            const change = await burnFromSelf(COIN_VALUE - 1n, COIN_VALUE, [
              S1,
              S2,
            ]);
            expect(change.is_some).toStrictEqual(true);
            expect(change.value.value).toStrictEqual(1n);
          });
        });
      });

      it('should reject a different coin than the one approved', async () => {
        const color = await multisig.tokenColor();
        // Distinct nonces: these are two different UTXOs, not one coin
        // re-described.
        const approved = makeQualifiedCoin(
          color,
          100n,
          0n,
          nonceOf('approved'),
        );
        const larger = makeQualifiedCoin(color, 1000n, 1n, nonceOf('larger'));
        const digest = await burnFromSelfDigest(multisig, 100n, approved);

        await expect(
          multisig.burnFromSelf(
            larger,
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('should reject a same-value coin with a different nonce', async () => {
        const color = await multisig.tokenColor();
        const approved = makeQualifiedCoin(
          color,
          100n,
          0n,
          nonceOf('approved'),
        );
        const sibling = makeQualifiedCoin(color, 100n, 1n, nonceOf('sibling'));
        const digest = await burnFromSelfDigest(multisig, 100n, approved);

        await expect(
          multisig.burnFromSelf(
            sibling,
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('should reject a coin whose value differs from the approved one', async () => {
        const color = await multisig.tokenColor();
        const approved = makeQualifiedCoin(color, 100n);
        const sameNonceBiggerValue = { ...approved, value: 1000n };
        const digest = await burnFromSelfDigest(multisig, 100n, approved);

        await expect(
          multisig.burnFromSelf(
            sameNonceBiggerValue,
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('rejects an amount matching the approved one only in its low 64 bits', async () => {
        const coin = makeQualifiedCoin(await multisig.tokenColor(), 2n ** 80n);
        const digest = await burnFromSelfDigest(multisig, 1n, coin);

        await expect(
          multisig.burnFromSelf(
            coin,
            2n ** 64n + 1n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('should reject duplicate signer', async () => {
        const coin = makeQualifiedCoin(await multisig.tokenColor(), 100n);
        const digest = await burnFromSelfDigest(multisig, 100n, coin);
        await expect(
          multisig.burnFromSelf(
            coin,
            100n,
            [S1.publicKey, S1.publicKey],
            [sign(S1, digest), sign(S1, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: duplicate signer');
      });

      it('should reject a non-signer pubkey', async () => {
        const coin = makeQualifiedCoin(await multisig.tokenColor(), 100n);
        const digest = await burnFromSelfDigest(multisig, 100n, coin);
        await expect(
          multisig.burnFromSelf(
            coin,
            100n,
            [S1.publicKey, OUTSIDER.publicKey],
            [sign(S1, digest), sign(OUTSIDER, digest)],
          ),
        ).rejects.toThrow('Signer: not a signer');
      });

      it('should reject a signature from the wrong key', async () => {
        const coin = makeQualifiedCoin(await multisig.tokenColor(), 100n);
        const digest = await burnFromSelfDigest(multisig, 100n, coin);
        await expect(
          multisig.burnFromSelf(
            coin,
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S3, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('should reject a signature bound to a different amount', async () => {
        const coin = makeQualifiedCoin(await multisig.tokenColor(), 100n);
        const digest = await burnFromSelfDigest(multisig, 50n, coin);
        await expect(
          multisig.burnFromSelf(
            coin,
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('should reject wrong token color', async () => {
        const wrongColor = new Uint8Array(32).fill(0xde);
        const coin = makeQualifiedCoin(wrongColor, 100n);
        const digest = await burnFromSelfDigest(multisig, 100n, coin);
        await expect(
          multisig.burnFromSelf(
            coin,
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('NativeShieldedToken: wrong token');
      });

      it('should reject insufficient coin value', async () => {
        const coin = makeQualifiedCoin(await multisig.tokenColor(), 10n);
        const digest = await burnFromSelfDigest(multisig, 100n, coin);
        await expect(
          multisig.burnFromSelf(
            coin,
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('NativeShieldedToken: insufficient coin value');
      });

      it('should reject when amount exceeds value by 1', async () => {
        const coin = makeQualifiedCoin(await multisig.tokenColor(), 99n);
        const digest = await burnFromSelfDigest(multisig, 100n, coin);
        await expect(
          multisig.burnFromSelf(
            coin,
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('NativeShieldedToken: insufficient coin value');
      });

      it('checks an amount above Uint<64> against the coin value', async () => {
        const coin = makeQualifiedCoin(await multisig.tokenColor(), 100n);
        const digest = await burnFromSelfDigest(multisig, 2n ** 64n, coin);
        await expect(
          multisig.burnFromSelf(
            coin,
            2n ** 64n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('NativeShieldedToken: insufficient coin value');
      });
    });

    describe('domain separation', () => {
      // Read-only on `multisig`, but runs after the mutating groups above, so
      // deploy a clean shared instance for the group.
      beforeAll(async () => {
        multisig = await freshMultisig();
      });

      it('should isolate signers across instances with different salts', async () => {
        const salt2 = new Uint8Array(32).fill(0xcc);
        const c1 = await multisig._calculateSignerId(
          S1.publicKey,
          INSTANCE_SALT,
        );
        const c2 = await multisig._calculateSignerId(S1.publicKey, salt2);
        expect(c1).not.toEqual(c2);
      });

      it('derives different token colors from different domains', async () => {
        const altDomain = new Uint8Array(32);
        Buffer.from('alt:token:').copy(altDomain);

        const alt = await NativeShieldedTokenIssuer2To3Simulator.create(
          INSTANCE_SALT,
          altDomain,
          TOKEN_NAME,
          TOKEN_SYMBOL,
          TOKEN_DECIMALS,
          SIGNER_COMMITMENTS,
          true,
        );

        expect(await multisig.tokenColor()).not.toEqual(await alt.tokenColor());
      });
    });

    describe('nonce', () => {
      beforeEach(async () => {
        multisig = await freshMultisig();
      });

      it('should start at 0', async () => {
        expect(await multisig.getNonce()).toEqual(0n);
      });

      it('should increment monotonically', {
        timeout: MULTI_TX_TIMEOUT,
      }, async () => {
        for (let i = 0; i < 5; i++) {
          await mint(multisig, 1n, USER_RECIPIENT, [S1, S2]);
          expect(await multisig.getNonce()).toEqual(BigInt(i + 1));
        }
      });
    });

    describe('uninitialized', () => {
      it('cannot mint, and holds a zero domain separator', async () => {
        const uninit = await NativeShieldedTokenIssuer2To3Simulator.create(
          INSTANCE_SALT,
          TOKEN_DOMAIN,
          TOKEN_NAME,
          TOKEN_SYMBOL,
          TOKEN_DECIMALS,
          SIGNER_COMMITMENTS,
          false,
        );

        expect(
          Buffer.from((await uninit.getPublicState())._domainSeparator).every(
            (b) => b === 0,
          ),
        ).toEqual(true);

        const digest = await mintDigest(uninit, USER_RECIPIENT, 100n);
        await expect(
          uninit.mint(
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Eip712: domain separator not set');
      });
    });

    describe('cross-preset replay', () => {
      beforeEach(async () => {
        multisig = await freshMultisig();
      });

      it('should reject a NativeShieldedStatelessTreasury execute signature', async () => {
        const digest = executeMsgHash({
          contractAddress: addrBytes(multisig),
          instanceSalt: INSTANCE_SALT,
          nonce: await multisig.getNonce(),
          to: { kind: 0, address: USER_RECIPIENT.bytes },
          coinColor: await multisig.tokenColor(),
          amount: 100n,
        });

        await expect(
          multisig.mint(
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });
    });

    describe('cross-instance replay', () => {
      // A distinct deployed address for the second instance,
      // so its digest differs
      const OTHER_ADDRESS = '11'.repeat(32);

      it('should reject a signature bound to another instance', async () => {
        const instance1 = await freshMultisig();
        const instance2 = await NativeShieldedTokenIssuer2To3Simulator.create(
          INSTANCE_SALT,
          TOKEN_DOMAIN,
          TOKEN_NAME,
          TOKEN_SYMBOL,
          TOKEN_DECIMALS,
          SIGNER_COMMITMENTS,
          true,
          isLiveBackend() ? {} : { contractAddress: OTHER_ADDRESS },
        );

        const digest1 = await mintDigest(instance1, USER_RECIPIENT, 100n);
        const pubkeys = [S1.publicKey, S2.publicKey];
        const sigs = [sign(S1, digest1), sign(S2, digest1)];

        await instance1.mint(100n, USER_RECIPIENT, pubkeys, sigs);
        expect(await instance1.getNonce()).toEqual(1n);

        await expect(
          instance2.mint(100n, USER_RECIPIENT, pubkeys, sigs),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('should reject a mint-to-self signature bound to another instance', async () => {
        const instance1 = await freshMultisig();
        const instance2 = await NativeShieldedTokenIssuer2To3Simulator.create(
          INSTANCE_SALT,
          TOKEN_DOMAIN,
          TOKEN_NAME,
          TOKEN_SYMBOL,
          TOKEN_DECIMALS,
          SIGNER_COMMITMENTS,
          true,
          isLiveBackend() ? {} : { contractAddress: OTHER_ADDRESS },
        );

        const digest = await mintToSelfDigest(instance1, 100n);

        await expect(
          instance2.mintToSelf(
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('should reject a burn signature bound to another instance', async () => {
        const instance1 = await freshMultisig();
        const instance2 = await NativeShieldedTokenIssuer2To3Simulator.create(
          INSTANCE_SALT,
          TOKEN_DOMAIN,
          TOKEN_NAME,
          TOKEN_SYMBOL,
          TOKEN_DECIMALS,
          SIGNER_COMMITMENTS,
          true,
          isLiveBackend() ? {} : { contractAddress: OTHER_ADDRESS },
        );

        // Same salt, same nonce, same amount: the two digests differ only in
        // the `contractAddress` word.
        const digest = await burnDigest(instance1, USER_RECIPIENT, 100n);
        const coin = makeCoin(await instance2.tokenColor(), 100n);

        await expect(
          instance2.burn(
            coin,
            100n,
            USER_RECIPIENT,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });

      it('should reject a burn-from-self signature bound to another instance', async () => {
        const instance1 = await freshMultisig();
        const instance2 = await NativeShieldedTokenIssuer2To3Simulator.create(
          INSTANCE_SALT,
          TOKEN_DOMAIN,
          TOKEN_NAME,
          TOKEN_SYMBOL,
          TOKEN_DECIMALS,
          SIGNER_COMMITMENTS,
          true,
          isLiveBackend() ? {} : { contractAddress: OTHER_ADDRESS },
        );

        // Same salt, same nonce, same amount: the two digests differ only in
        // the `contractAddress` word.
        const coin = makeQualifiedCoin(await instance2.tokenColor(), 100n);
        const digest = await burnFromSelfDigest(instance1, 100n, coin);

        await expect(
          instance2.burnFromSelf(
            coin,
            100n,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      });
    });
  });
});
