import { createHash } from 'node:crypto';
import { FIELD_MODULUS } from '@midnight-ntwrk/compact-runtime';
import { ZswapSecretKeys } from '@midnightntwrk/ledger-v9';
import { bytesToHex } from '#test-utils/fixtures/zswap.js';
import type { Identifier } from './simulators/AuthZswapCoinKeySimulator.js';

export const ZERO = new Uint8Array(32);
export const ZERO_SECRET_KEY = 'AuthZswapCoinKey: zero secret key';

export const fromHex = (value: string): Uint8Array =>
  new Uint8Array(Buffer.from(value, 'hex'));

/** The tag the ledger prefixes to a serialized coin secret key. */
const COIN_SECRET_KEY_LABEL = 'midnight:zswap-coin-secret-key[v1]:';
const COIN_SECRET_KEY_TAG = new TextEncoder().encode(COIN_SECRET_KEY_LABEL);

export type ZswapCoinKeys = {
  secretKey: Uint8Array;
  coinPublicKey: Uint8Array;
};

/**
 * The wallet's raw coin secret key and its coin public key, from the ledger
 * SDK. Throws unless the serialized key is the tag then 32 bytes. The error
 * carries no byte of the serialized key.
 */
export const zswapCoinKeysFromSeed = (seed: Uint8Array): ZswapCoinKeys => {
  const zswapSecretKeys = ZswapSecretKeys.fromSeed(seed);
  const serialized =
    zswapSecretKeys.coinSecretKey.yesIKnowTheSecurityImplicationsOfThis_serialize();
  const tagMatches =
    bytesToHex(serialized.subarray(0, COIN_SECRET_KEY_TAG.length)) ===
    bytesToHex(COIN_SECRET_KEY_TAG);
  if (serialized.length !== COIN_SECRET_KEY_TAG.length + 32 || !tagMatches) {
    throw new Error(
      `zswapCoinKeysFromSeed: unexpected serialized coin secret key: ${serialized.length} bytes, expected ${COIN_SECRET_KEY_TAG.length + 32}; tag "${COIN_SECRET_KEY_LABEL}" ${tagMatches ? 'found' : 'missing'}`,
    );
  }
  return {
    secretKey: serialized.slice(COIN_SECRET_KEY_TAG.length),
    coinPublicKey: fromHex(zswapSecretKeys.coinPublicKey),
  };
};

/** A wallet's coin keys from the ledger SDK, seeded by a label. */
export const walletFrom = (label: string): ZswapCoinKeys =>
  zswapCoinKeysFromSeed(
    new Uint8Array(createHash('sha256').update(label).digest()),
  );

/** `left(coinPublicKey)` with a zero right arm. */
export const accountOf = (coinPublicKey: Uint8Array): Identifier => ({
  is_left: true,
  left: coinPublicKey,
  right: { bytes: ZERO },
});

export type LedgerKeyVector = {
  seed: string;
  secretKey: string;
  publicKey: string;
};

/**
 * The `seed` and `coin` fields of every entry in
 * midnightntwrk/midnight-ledger@c38ea00f691906eac82a15be116dfb9a543d4e34,
 * `zswap/key-derivation-test-vectors.json`. Recorded, never regenerated.
 */
export const LEDGER_KEY_VECTORS: readonly LedgerKeyVector[] = [
  {
    seed: '0000000000000000000000000000000000000000000000000000000000000000',
    secretKey:
      '826f7f25a003b01dffc00243ddd036fd0c90a70530edc89d660801471ffd3786',
    publicKey:
      '7ec94c9fcdab13bdfab17ec0a3ca5e5256c666d25dd1c065dbe98490d3790e0a',
  },
  {
    seed: '0101010101010101010101010101010101010101010101010101010101010101',
    secretKey:
      '7b16c2f915d991a535b45426815d1d23a61486cc2e177d53ddff5714a25d2cb3',
    publicKey:
      '094a912589509407d05de805bf9ffdc612d3f2e2d956a965c642083d5172ab43',
  },
  {
    seed: '0202020202020202020202020202020202020202020202020202020202020202',
    secretKey:
      'ae0b48c14ae37c265f2ed2942340d7fa05537beb8861a79247c58da11296b5f0',
    publicKey:
      '1e524a8e02b8022f243db6c992f48c866dff4fa3b1c01624f9f2c1d269e11017',
  },
  {
    seed: '0404040404040404040404040404040404040404040404040404040404040404',
    secretKey:
      '48b237200f92f11c1fdf2151e58a632ad4e2c755ffaacfc629bb153fa64ebbcd',
    publicKey:
      '276d0a1c038df65fc35c3880158eec026916da6e898ff1572420ce8fb3b53e07',
  },
  {
    seed: '0808080808080808080808080808080808080808080808080808080808080808',
    secretKey:
      '1aa65c31a8e8210f3b77a3980452bf48a026c054bd149b6080c1147b5da3227f',
    publicKey:
      'e9165a785bd4b7447dcaa85d107a8ac01529ad613c196579bfc9417d26e1ba0a',
  },
  {
    seed: '1010101010101010101010101010101010101010101010101010101010101010',
    secretKey:
      '884a7a0396d171d2d0ef9f8f4aca576393d93f44ad5f4931494dfbf83d9ecd2b',
    publicKey:
      '76e896dd6908cb2daa429fe03b58c656e683b9b88f7523ee035cb2898756418a',
  },
  {
    seed: '2020202020202020202020202020202020202020202020202020202020202020',
    secretKey:
      '24f7cf4b5d22df5eb00cff30ce31019d1e1946ffaf23483ec7479b4c665be476',
    publicKey:
      'b7ca8ea52163b9991d5db3a26b521b17d4f35852afa8da681d40b3f412ecd3ef',
  },
  {
    seed: '4040404040404040404040404040404040404040404040404040404040404040',
    secretKey:
      '1e5596d7a968c2663309639ac1c4949fd406f89a14f76796456e18c2b4c1f108',
    publicKey:
      'a9495049d7cc6e0cae66110513feeb12f72c2e864b8f4872e8532d9f0bdc8b12',
  },
  {
    seed: 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
    secretKey:
      'af8cac86e15f8d34b98ed8be23e52435cc4f45ede0b77d63ad85b4a0c5801f0e',
    publicKey:
      '10c00e0506126282409c26980a2515e67c25f2e2e8fa9ed7fe6fa25b3a6487f4',
  },
  {
    seed: 'b49408db310c043ab736fb57a98e15c8cedbed4c38450df3755ac9726ee14d0c',
    secretKey:
      '0419d4e5c1091fe4e017e8928adf4cb2f3b0e6b3ee3f04f0161dcf6425b8e9d3',
    publicKey:
      'c70bb921f4ebdc624c951cd2d67e74d4946ca814a752a26487daea80b144727b',
  },
  {
    seed: '06004625b6cb2ccead21b15fee2a940c404365702b697b4721bfeecfc6b1b15e',
    secretKey:
      '9884a8e3fb8dea3f2e104254fef49dd95da3b8e43f60245f32d179b79df4de16',
    publicKey:
      'abc014c63d53b2ae2b03da938036fe376546ab4f8b7fb6d67cc4ff201fc55aa2',
  },
  {
    seed: '215ca8a6923ec73f241c92ef702ccfc277aa5856bc94f59afa7e82ec94547850',
    secretKey:
      'be8df580a6786ce002cfb283a9b93db05c4b6503065bca76c5ac7fce99c96e01',
    publicKey:
      'ac146988e429fb538e9b032245751cd8bb71fc0af45064df564085a95d5d1bfa',
  },
  {
    seed: '4c684b618deccc0c7609536b81f6ea25f223c472c63b11fc440be8e79af6c1b1',
    secretKey:
      '2c931a7632126ddf01835da350c1dd6c211e5b810b854c07dd0f525ed4045a91',
    publicKey:
      '709dfd0b36ad8a16f23fb130714608e6facf4729590bb5bf43d9df45febbcdfe',
  },
  {
    seed: '480d28c2b74b14d4a38b4fffe8405c10a85d819d009e2c27fffaba514f6c345d',
    secretKey:
      '987a918977f76e4ab670fd8b79a59fb5d2536a2cf7259e7bc4ff7eae0f849afa',
    publicKey:
      'aefb0504f43136431f85c5bad7bb45341cd5215844825550baacd98b39509a02',
  },
  {
    seed: 'a84e2e6675e991876f75c9918d9e86edfeb431b0b44a019980c95a36a27be45c',
    secretKey:
      '9284ed6245119436e55a6026330a9a926811d8496d2146f8f199e702487dc2ac',
    publicKey:
      'e55ef4cb1a0d5ee6aa47f5485d6e6cdaccab1d2c6e393d11e0011233eb20fbda',
  },
  {
    seed: '6f0ca9ff74fc082d5ab72f996f682d9831da8f79f731a6a48159665df22b6c71',
    secretKey:
      'dab651762e53d50bebff7c197aeb74965537ef2129bc7e734e70968f90d9610a',
    publicKey:
      '42f4f0a3025003e0419ffb030dd282de7e7a04f508b04a9ee7263e7b136d04f9',
  },
  {
    seed: 'f4f9986bb7e602d1333267ce7c4320a5837c9710b95118639ee6c27f4ed55334',
    secretKey:
      'ccc8082acfbfd0725a87235a8e8828c6cd2d79c0da39fd988116948e38c38020',
    publicKey:
      '0ca1ff0cf6208ecc3b271962de47d2a8e4d0c212bcc46d475316a0f4370c1318',
  },
  {
    seed: '37ec63328c318df8cf32722fa7ff0b75c389e38c7c7e9e9da32e09338e2b9351',
    secretKey:
      '3a1d3110d2d4ccf334f339d2614052ab5226d96e0db5a8ee1ef260adccee86fe',
    publicKey:
      'e3aa53bf8a97411c3bba0c9ecf1712a90f182465750efb66a479e24181da3110',
  },
  {
    seed: 'a48b298c95152242413880fb8a57d348b7e1d37d669634c0ae1d7b363a7a140d',
    secretKey:
      'c5097c7266de308b27a70b5478b91055cc8846cc936923a6f23cfacac2b48066',
    publicKey:
      'fcaa01ffc9807b7e42eaba37947f1e5ecb0db91814f2af1a4304befdc58efb8d',
  },
];

/** The key read as a little-endian integer. */
const littleEndianValue = (bytes: Uint8Array): bigint =>
  bytes.reduceRight((value, byte) => (value << 8n) | BigInt(byte), 0n);

export type EdgeSeed = {
  index: number;
  shape: string;
  hasShape: (secretKey: Uint8Array) => boolean;
};

/**
 * Seeds whose coin secret key has a boundary shape. Each seed is
 * `uint32LE(index)` then zeros.
 */
export const EDGE_SEEDS: readonly EdgeSeed[] = [
  {
    index: 67329,
    shape: 'two leading zero bytes',
    hasShape: (secretKey) => secretKey[0] === 0 && secretKey[1] === 0,
  },
  {
    index: 273115,
    shape: 'two trailing zero bytes',
    hasShape: (secretKey) => secretKey[30] === 0 && secretKey[31] === 0,
  },
  {
    index: 4281,
    shape: 'a zero byte at both ends',
    hasShape: (secretKey) => secretKey[0] === 0 && secretKey[31] === 0,
  },
  {
    index: 53251,
    shape: 'a little-endian value above the field modulus',
    hasShape: (secretKey) => littleEndianValue(secretKey) >= FIELD_MODULUS,
  },
  {
    index: 17394,
    shape: 'two leading 0xff bytes',
    hasShape: (secretKey) => secretKey[0] === 0xff && secretKey[1] === 0xff,
  },
];

export const edgeSeed = (index: number): Uint8Array => {
  const seed = Buffer.alloc(32);
  seed.writeUInt32LE(index, 0);
  return new Uint8Array(seed);
};
