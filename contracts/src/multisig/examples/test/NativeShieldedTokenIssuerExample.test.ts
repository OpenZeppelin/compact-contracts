import {
  createSimulator,
  isLiveBackend,
} from '@openzeppelin/compact-simulator';
import { TypedDataEncoder } from 'ethers';
import { beforeEach, describe, expect, it } from 'vitest';
import { sign, signerFromLabel } from '#test-utils/fixtures/ecdsa.js';
import { shieldedTestKey } from '#test-utils/fixtures/shieldedKey.js';
import {
  bytesToHex,
  zswapDelta,
  zswapSnapshot,
} from '#test-utils/fixtures/zswap.js';
import {
  Contract as Ex,
  ledger,
} from '../../../../artifacts/multisig/examples/NativeShieldedTokenIssuerExample/contract/index.js';
import { calculateSignerId } from '../../presets/test/simulators/NativeShieldedTokenIssuer2To3Simulator.js';
import {
  burnFromSelfMsgHash,
  burnMsgHash,
  bytesOf,
  hexOf,
  mintMsgHash,
  mintToSelfMsgHash,
} from '../../test/EcdsaTestUtils.js';
import {
  EmptyPrivateState,
  emptyWitnesses,
} from '../../test/EmptyWitnesses.js';

const INSTANCE_SALT = new Uint8Array(32).fill(7);
const TOKEN_DOMAIN = new Uint8Array(32);
Buffer.from('smt:token:').copy(TOKEN_DOMAIN);
const TOKEN_NAME = 'MultiSig Token';
const TOKEN_SYMBOL = 'MST';
const TOKEN_DECIMALS = 6n;

const S1 = signerFromLabel('ex-signer-1');
const S2 = signerFromLabel('ex-signer-2');
const S3 = signerFromLabel('ex-signer-3');
const COMMITMENTS = [
  calculateSignerId(S1.publicKey, INSTANCE_SALT),
  calculateSignerId(S2.publicKey, INSTANCE_SALT),
  calculateSignerId(S3.publicKey, INSTANCE_SALT),
];

type ExampleArgs = readonly [
  Uint8Array,
  Uint8Array,
  string,
  string,
  bigint,
  Uint8Array[],
];

const ExampleSimulator = createSimulator<
  EmptyPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof emptyWitnesses>,
  Ex<EmptyPrivateState>,
  ExampleArgs
>({
  contractFactory: (witnesses) => new Ex<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => EmptyPrivateState,
  contractArgs: (
    instanceSalt,
    tokenDomain,
    name,
    symbol,
    decimals,
    signerCommitments,
  ) => [instanceSalt, tokenDomain, name, symbol, decimals, signerCommitments],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => emptyWitnesses(),
  artifactName: 'NativeShieldedTokenIssuerExample',
});

describe('NativeShieldedTokenIssuerExample', () => {
  let ex: InstanceType<typeof ExampleSimulator>;

  beforeEach(async () => {
    ex = await ExampleSimulator.create(
      [
        INSTANCE_SALT,
        TOKEN_DOMAIN,
        TOKEN_NAME,
        TOKEN_SYMBOL,
        TOKEN_DECIMALS,
        COMMITMENTS,
      ],
      // The dry default address is zero, which `mintToSelf` rejects.
      isLiveBackend() ? {} : { contractAddress: '5e'.repeat(32) },
    );
  });

  it('reports the signer set the constructor registered', async () => {
    const c = ex.circuits.impure;
    expect(await c.getSignerCount()).toEqual(3n);
    expect(await c.getThreshold()).toEqual(2n);
  });

  it('rejects a zero instance salt', async () => {
    await expect(
      ExampleSimulator.create([
        new Uint8Array(32),
        TOKEN_DOMAIN,
        TOKEN_NAME,
        TOKEN_SYMBOL,
        TOKEN_DECIMALS,
        COMMITMENTS,
      ]),
    ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid salt');
  });

  it('surfaces the preset state in ledger()', async () => {
    const state = await ex.getPublicState();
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
    for (const commitment of COMMITMENTS) {
      expect(state._signers.member(commitment)).toStrictEqual(true);
    }
    expect(state._domain).toStrictEqual(TOKEN_DOMAIN);
    expect(state._name).toStrictEqual(TOKEN_NAME);
    expect(state._symbol).toStrictEqual(TOKEN_SYMBOL);
    expect(state._decimals).toStrictEqual(TOKEN_DECIMALS);
    expect(state._isInitialized).toStrictEqual(true);
  });

  it('reports the token metadata the constructor registered', async () => {
    const c = ex.circuits.impure;
    expect(await c.name()).toStrictEqual(TOKEN_NAME);
    expect(await c.symbol()).toStrictEqual(TOKEN_SYMBOL);
    expect(await c.decimals()).toStrictEqual(TOKEN_DECIMALS);
  });

  it('recognizes every registered signer', async () => {
    for (const commitment of COMMITMENTS) {
      expect(await ex.circuits.impure.isSigner(commitment)).toStrictEqual(true);
    }
  });

  it('rejects a non-signer commitment', async () => {
    const outsiderCommitment = await ex.circuits.pure._calculateSignerId(
      signerFromLabel('ex-outsider').publicKey,
      INSTANCE_SALT,
    );
    expect(await ex.circuits.impure.isSigner(outsiderCommitment)).toStrictEqual(
      false,
    );
  });

  it('computes the signer commitments the constructor registered', async () => {
    const signerCommitments = [];
    for (const signer of [S1, S2, S3]) {
      signerCommitments.push(
        await ex.circuits.pure._calculateSignerId(
          signer.publicKey,
          INSTANCE_SALT,
        ),
      );
    }
    expect(signerCommitments).toStrictEqual(COMMITMENTS);
  });

  it('computes a different signer commitment under another salt', async () => {
    const signerCommitment = await ex.circuits.pure._calculateSignerId(
      S1.publicKey,
      new Uint8Array(32).fill(0xcc),
    );
    expect(signerCommitment).not.toStrictEqual(COMMITMENTS[0]);
  });

  const addrBytes = () =>
    Uint8Array.from(Buffer.from(ex.contractAddress, 'hex'));

  /** Mints `amount` to `recipient` with signers 1 and 2. */
  async function mint(amount: bigint, recipient = shieldedTestKey().left) {
    const c = ex.circuits.impure;
    const digest = mintMsgHash({
      contractAddress: addrBytes(),
      instanceSalt: INSTANCE_SALT,
      recipient: recipient.bytes,
      opNonce: await c.getNonce(),
      amount,
    });
    return c.mint(
      amount,
      recipient,
      [S1.publicKey, S2.publicKey],
      [sign(S1, digest), sign(S2, digest)],
    );
  }

  it('mints with two valid signatures', async () => {
    await mint(100n);
  });

  it('computes the coin nonce of a mint from its signatures', async () => {
    const c = ex.circuits.impure;
    const recipient = shieldedTestKey().left;
    const digest = mintMsgHash({
      contractAddress: addrBytes(),
      instanceSalt: INSTANCE_SALT,
      recipient: recipient.bytes,
      opNonce: await c.getNonce(),
      amount: 100n,
    });
    const signatures = [sign(S1, digest), sign(S2, digest)];
    const coin = await c.mint(
      100n,
      recipient,
      [S1.publicKey, S2.publicKey],
      signatures,
    );
    expect(
      await ex.circuits.pure._calculateCoinNonce(signatures),
    ).toStrictEqual(coin.nonce);
  });

  it('mints to itself through the wrapper', async () => {
    const c = ex.circuits.impure;
    const digest = mintToSelfMsgHash({
      contractAddress: addrBytes(),
      instanceSalt: INSTANCE_SALT,
      opNonce: await c.getNonce(),
      amount: 100n,
    });
    const coin = await c.mintToSelf(
      100n,
      [S1.publicKey, S2.publicKey],
      [sign(S1, digest), sign(S2, digest)],
    );
    expect(coin.value).toStrictEqual(100n);
    expect(coin.color).toStrictEqual(await c.tokenColor());
  });

  it.skipIf(isLiveBackend())(
    'emits one Zswap output when minting to itself',
    async () => {
      const c = ex.circuits.impure;
      const digest = mintToSelfMsgHash({
        contractAddress: addrBytes(),
        instanceSalt: INSTANCE_SALT,
        opNonce: await c.getNonce(),
        amount: 100n,
      });
      const before = zswapSnapshot(ex);
      const coin = await c.mintToSelf(
        100n,
        [S1.publicKey, S2.publicKey],
        [sign(S1, digest), sign(S2, digest)],
      );
      const minted = zswapDelta(ex, before).outputs.filter(
        (o) =>
          o.coinInfo.value === coin.value &&
          bytesToHex(o.coinInfo.nonce) === bytesToHex(coin.nonce) &&
          bytesToHex(o.coinInfo.color) === bytesToHex(coin.color),
      );
      expect(minted).toHaveLength(1);
    },
  );

  it('burns a holder coin through the wrapper', async () => {
    const c = ex.circuits.impure;
    const holder = shieldedTestKey().left;
    // Burns the minted coin as-is: the linkable flow, on both backends.
    const coin = await mint(100n, holder);
    const digest = burnMsgHash({
      contractAddress: addrBytes(),
      instanceSalt: INSTANCE_SALT,
      refundTo: holder.bytes,
      opNonce: await c.getNonce(),
      amount: 100n,
    });
    const refund = await c.burn(
      coin,
      100n,
      holder,
      [S1.publicKey, S2.publicKey],
      [sign(S1, digest), sign(S2, digest)],
    );
    expect(refund.is_some).toStrictEqual(false);
  });

  // A held coin needs a real `mt_index` on live; dry accepts a fabricated one.
  it.skipIf(isLiveBackend())(
    'burns a held coin through the wrapper (dry only)',
    async () => {
      const c = ex.circuits.impure;
      const coin = {
        nonce: new Uint8Array(32),
        color: await c.tokenColor(),
        value: 100n,
        mt_index: 0n,
      };
      const digest = burnFromSelfMsgHash({
        contractAddress: addrBytes(),
        instanceSalt: INSTANCE_SALT,
        opNonce: await c.getNonce(),
        amount: 100n,
        coinNonce: coin.nonce,
        coinValue: coin.value,
      });
      const change = await c.burnFromSelf(
        coin,
        100n,
        [S1.publicKey, S2.publicKey],
        [sign(S1, digest), sign(S2, digest)],
      );
      expect(change.is_some).toStrictEqual(false);
    },
  );

  // TODO: unskip once compact-runtime commits coin values above Uint<64>.
  it.skip('burns a holder coin above the per-mint cap through the wrapper', async () => {
    const c = ex.circuits.impure;
    const holder = shieldedTestKey().left;
    const coin = {
      nonce: new Uint8Array(32),
      color: await c.tokenColor(),
      value: 2n ** 80n,
    };
    const digest = burnMsgHash({
      contractAddress: addrBytes(),
      instanceSalt: INSTANCE_SALT,
      refundTo: holder.bytes,
      opNonce: await c.getNonce(),
      amount: 2n ** 64n,
    });
    const refund = await c.burn(
      coin,
      2n ** 64n,
      holder,
      [S1.publicKey, S2.publicKey],
      [sign(S1, digest), sign(S2, digest)],
    );
    expect(refund.is_some).toStrictEqual(true);
    expect(refund.value.value).toStrictEqual(2n ** 80n - 2n ** 64n);
  });

  // TODO: unskip once compact-runtime commits coin values above Uint<64>.
  it.skip('burns a held coin above the per-mint cap through the wrapper', async () => {
    const c = ex.circuits.impure;
    const coin = {
      nonce: new Uint8Array(32),
      color: await c.tokenColor(),
      value: 2n ** 80n,
      mt_index: 0n,
    };
    const digest = burnFromSelfMsgHash({
      contractAddress: addrBytes(),
      instanceSalt: INSTANCE_SALT,
      opNonce: await c.getNonce(),
      amount: 2n ** 64n,
      coinNonce: coin.nonce,
      coinValue: coin.value,
    });
    const change = await c.burnFromSelf(
      coin,
      2n ** 64n,
      [S1.publicKey, S2.publicKey],
      [sign(S1, digest), sign(S2, digest)],
    );
    expect(change.is_some).toStrictEqual(true);
    expect(change.value.value).toStrictEqual(2n ** 80n - 2n ** 64n);
  });

  it('takes a burn amount above Uint<64> through the wrapper', async () => {
    const c = ex.circuits.impure;
    const holder = shieldedTestKey().left;
    const coin = await mint(100n, holder);
    const digest = burnMsgHash({
      contractAddress: addrBytes(),
      instanceSalt: INSTANCE_SALT,
      refundTo: holder.bytes,
      opNonce: await c.getNonce(),
      amount: 2n ** 64n,
    });
    await expect(
      c.burn(
        coin,
        2n ** 64n,
        holder,
        [S1.publicKey, S2.publicKey],
        [sign(S1, digest), sign(S2, digest)],
      ),
    ).rejects.toThrow('NativeShieldedToken: insufficient coin value');
  });

  it('takes a held-coin burn amount above Uint<64> through the wrapper', async () => {
    const c = ex.circuits.impure;
    const coin = {
      nonce: new Uint8Array(32),
      color: await c.tokenColor(),
      value: 100n,
      mt_index: 0n,
    };
    const digest = burnFromSelfMsgHash({
      contractAddress: addrBytes(),
      instanceSalt: INSTANCE_SALT,
      opNonce: await c.getNonce(),
      amount: 2n ** 64n,
      coinNonce: coin.nonce,
      coinValue: coin.value,
    });
    await expect(
      c.burnFromSelf(
        coin,
        2n ** 64n,
        [S1.publicKey, S2.publicKey],
        [sign(S1, digest), sign(S2, digest)],
      ),
    ).rejects.toThrow('NativeShieldedToken: insufficient coin value');
  });
});
