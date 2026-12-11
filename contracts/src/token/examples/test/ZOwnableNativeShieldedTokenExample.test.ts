import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  createSimulator,
  isLiveBackend,
} from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import * as utils from '#test-utils/fixtures/address.js';
import { shieldedTestKey } from '#test-utils/fixtures/shieldedKey.js';
import {
  Contract as Ex,
  ledger,
  type ShieldedCoinInfo,
  type ZswapCoinPublicKey,
} from '../../../../artifacts/token/examples/ZOwnableNativeShieldedTokenExample/contract/index.js';
import {
  ZOwnablePKPrivateState,
  ZOwnablePKWitnesses,
} from '../../../access/test/witnesses/ZOwnablePKWitnesses.js';
import {
  buildCommitmentFromId,
  createIdHash,
} from '../../presets/test/simulators/ZOwnableNativeShieldedTokenSimulator.js';

type Ledger = ReturnType<typeof ledger>;

type ExampleArgs = readonly [
  Uint8Array,
  Uint8Array,
  Uint8Array,
  string,
  string,
  bigint,
];

const ExampleSimulator = createSimulator<
  ZOwnablePKPrivateState,
  Ledger,
  ReturnType<typeof ZOwnablePKWitnesses>,
  Ex<ZOwnablePKPrivateState>,
  ExampleArgs
>({
  contractFactory: (witnesses) => new Ex<ZOwnablePKPrivateState>(witnesses),
  defaultPrivateState: () => ZOwnablePKPrivateState.generate(),
  contractArgs: (
    ownerId,
    instanceSalt,
    tokenDomain,
    name,
    symbol,
    decimals,
  ) => [ownerId, instanceSalt, tokenDomain, name, symbol, decimals],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ZOwnablePKWitnesses<Ledger>(),
  artifactName: 'ZOwnableNativeShieldedTokenExample',
});

// ZOwnablePK authorizes by `ownPublicKey()`, so each role needs its own pooled
// wallet slot.
const OWNER = 'SIGNER1';
const NEW_OWNER = 'SIGNER2';
const UNAUTHORIZED = 'SIGNER3';

const Z_OWNER = shieldedTestKey(OWNER).left;
const Z_NEW_OWNER = shieldedTestKey(NEW_OWNER).left;
const INSTANCE_SALT = new Uint8Array(32).fill(0x5a);
const TOKEN_DOMAIN = new Uint8Array(32);
TOKEN_DOMAIN.set(new TextEncoder().encode('zownable-nst:token'));
const NAME = 'Ownable Shielded Token';
const SYMBOL = 'OST';
const DECIMALS = 2n;
const INIT_COUNTER = 1n;

const ZERO_32 = utils.zeroUint8Array();
const ZERO_KEY: ZswapCoinPublicKey = { bytes: ZERO_32 };
const AMOUNT = 1_000n;
const PARTIAL = 600n;
const MAX_U64 = (1n << 64n) - 1n;

const b32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label).slice(0, 32));
  return bytes;
};

// Burned coins come from the owner's wallet, so on live they are minted to it.
const recipient = (): ZswapCoinPublicKey =>
  isLiveBackend() ? Z_OWNER : utils.encodeToPK('RECIPIENT');
const refundTo = (): ZswapCoinPublicKey =>
  isLiveBackend() ? Z_OWNER : utils.encodeToPK('REFUND_TO');

// Live persists commitments across runs, so a fixed mint nonce would collide.
const mintNonce = (label: string): Uint8Array =>
  isLiveBackend() ? Uint8Array.from(randomBytes(32)) : b32(label);

const AT_SELF = isLiveBackend()
  ? {}
  : { contractAddress: utils.toHexPadded('ZOWNABLE_NST_EX') };

describe('ZOwnableNativeShieldedTokenExample', () => {
  let ex: InstanceType<typeof ExampleSimulator>;
  let ownerId: Uint8Array;
  let secretNonce: Buffer;

  beforeEach(async () => {
    const privateState = ZOwnablePKPrivateState.generate();
    secretNonce = privateState.secretNonce;
    ownerId = createIdHash(Z_OWNER, secretNonce);
    ex = await ExampleSimulator.create(
      [ownerId, INSTANCE_SALT, TOKEN_DOMAIN, NAME, SYMBOL, DECIMALS],
      { privateState, ...AT_SELF },
    );
  });

  it('surfaces the preset state in ledger()', async () => {
    const state = await ex.getPublicState();
    expect(state._ownerCommitment).toStrictEqual(
      buildCommitmentFromId(ownerId, INSTANCE_SALT, INIT_COUNTER),
    );
    expect(state._counter).toStrictEqual(INIT_COUNTER);
    expect(state._instanceSalt).toStrictEqual(INSTANCE_SALT);
    expect(state._ownableIsInitialized).toStrictEqual(true);
    expect(state._domain).toStrictEqual(TOKEN_DOMAIN);
    expect(state._name).toStrictEqual(NAME);
    expect(state._symbol).toStrictEqual(SYMBOL);
    expect(state._decimals).toStrictEqual(DECIMALS);
    expect(state._isInitialized).toStrictEqual(true);
    expect([...state._totalMinted]).toStrictEqual([]);
    expect([...state._totalBurned]).toStrictEqual([]);
  });

  it('reports the owner the constructor registered', async () => {
    expect(await ex.circuits.impure.owner()).toStrictEqual(
      buildCommitmentFromId(ownerId, INSTANCE_SALT, INIT_COUNTER),
    );
  });

  /** A coin of this token's color the owner can burn: minted on live, a literal on dry. */
  const ownerCoin = async (value: bigint): Promise<ShieldedCoinInfo> => {
    if (isLiveBackend()) {
      return ex
        .as(OWNER)
        .circuits.impure.mint(Z_OWNER, value, mintNonce('owner-coin'));
    }
    return {
      nonce: b32('coin'),
      color: await ex.circuits.impure.tokenColor(),
      value,
    };
  };

  describe('mint', () => {
    it('returns the coin for the given color, amount and nonce', async () => {
      const nonce = mintNonce('mint');
      const shieldedCoinInfo = await ex
        .as(OWNER)
        .circuits.impure.mint(recipient(), AMOUNT, nonce);
      expect(shieldedCoinInfo).toStrictEqual({
        nonce,
        color: await ex.circuits.impure.tokenColor(),
        value: AMOUNT,
      });
    });

    it('adds the amount to totalMinted', async () => {
      expect(await ex.circuits.impure.totalMinted()).toStrictEqual(0n);
      await ex
        .as(OWNER)
        .circuits.impure.mint(recipient(), AMOUNT, mintNonce('total'));
      expect(await ex.circuits.impure.totalMinted()).toStrictEqual(AMOUNT);
    });

    it('reverts for an unauthorized caller', async () => {
      await expect(
        ex
          .as(UNAUTHORIZED)
          .circuits.impure.mint(recipient(), AMOUNT, mintNonce('unauthorized')),
      ).rejects.toThrow('ZOwnablePK: caller is not the owner');
    });

    it('reverts on a zero recipient', async () => {
      await expect(
        ex
          .as(OWNER)
          .circuits.impure.mint(ZERO_KEY, AMOUNT, mintNonce('zero-key')),
      ).rejects.toThrow('NativeShieldedToken: invalid recipient');
    });
  });

  describe('burn', () => {
    it('returns the change on a partial burn', async () => {
      const shieldedCoinInfo = await ownerCoin(AMOUNT);
      const change = await ex
        .as(OWNER)
        .circuits.impure.burn(shieldedCoinInfo, PARTIAL, refundTo());
      expect(change.is_some).toStrictEqual(true);
      expect(change.value.value).toStrictEqual(AMOUNT - PARTIAL);
      expect(change.value.color).toStrictEqual(
        await ex.circuits.impure.tokenColor(),
      );
    });

    it('reverts on a wrong-color coin', async () => {
      const wrongColorCoin: ShieldedCoinInfo = {
        nonce: b32('coin'),
        color: b32('wrong-color'),
        value: AMOUNT,
      };
      await expect(
        ex.as(OWNER).circuits.impure.burn(wrongColorCoin, AMOUNT, refundTo()),
      ).rejects.toThrow('NativeShieldedToken: wrong token');
    });

    it('reverts for an unauthorized caller', async () => {
      const shieldedCoinInfo: ShieldedCoinInfo = {
        nonce: b32('coin'),
        color: await ex.circuits.impure.tokenColor(),
        value: AMOUNT,
      };
      await expect(
        ex
          .as(UNAUTHORIZED)
          .circuits.impure.burn(shieldedCoinInfo, AMOUNT, refundTo()),
      ).rejects.toThrow('ZOwnablePK: caller is not the owner');
    });

    it('passes a 2^64 amount to the coin value check', async () => {
      const shieldedCoinInfo: ShieldedCoinInfo = {
        nonce: b32('coin'),
        color: await ex.circuits.impure.tokenColor(),
        value: MAX_U64,
      };
      await expect(
        ex
          .as(OWNER)
          .circuits.impure.burn(shieldedCoinInfo, MAX_U64 + 1n, refundTo()),
      ).rejects.toThrow('NativeShieldedToken: insufficient coin value');
    });

    it('pins the compiled burn amount width at Uint<128>', () => {
      const raw = readFileSync(
        new URL(
          '../../../../artifacts/token/examples/ZOwnableNativeShieldedTokenExample/compiler/contract-info.json',
          import.meta.url,
        ),
        'utf8',
      );
      // `maxval` exceeds double precision, so quote before parsing.
      const info = JSON.parse(raw.replace(/("maxval":\s*)(\d+)/g, '$1"$2"'));

      const burn = info.circuits.find(
        (c: { name: string }) => c.name === 'burn',
      );
      const amount = burn.arguments.find(
        (a: { name: string }) => a.name === 'amount',
      );
      expect(BigInt(amount.type.maxval)).toBe((1n << 128n) - 1n);
    });
  });

  describe('transferOwnership', () => {
    it('commits the new id at the next counter', async () => {
      const newOwnerId = createIdHash(
        Z_NEW_OWNER,
        ZOwnablePKPrivateState.generate().secretNonce,
      );
      await ex.as(OWNER).circuits.impure.transferOwnership(newOwnerId);
      expect(await ex.circuits.impure.owner()).toStrictEqual(
        buildCommitmentFromId(newOwnerId, INSTANCE_SALT, INIT_COUNTER + 1n),
      );
    });

    it('reverts on a zero newOwnerId', async () => {
      await expect(
        ex.as(OWNER).circuits.impure.transferOwnership(ZERO_32),
      ).rejects.toThrow('ZOwnablePK: invalid id');
    });

    it('reverts for an unauthorized caller', async () => {
      await expect(
        ex
          .as(UNAUTHORIZED)
          .circuits.impure.transferOwnership(
            createIdHash(Z_NEW_OWNER, b32('new')),
          ),
      ).rejects.toThrow('ZOwnablePK: caller is not the owner');
    });
  });

  describe('renounceOwnership', () => {
    it('zeroes the owner and keeps the counter', async () => {
      await ex.as(OWNER).circuits.impure.renounceOwnership();
      expect(await ex.circuits.impure.owner()).toStrictEqual(ZERO_32);
      expect((await ex.getPublicState())._counter).toStrictEqual(INIT_COUNTER);
    });

    it('reverts for an unauthorized caller', async () => {
      await expect(
        ex.as(UNAUTHORIZED).circuits.impure.renounceOwnership(),
      ).rejects.toThrow('ZOwnablePK: caller is not the owner');
    });
  });

  describe('_computeOwnerId', () => {
    it('returns the id the owner was registered with', async () => {
      expect(
        await ex.circuits.pure._computeOwnerId(
          shieldedTestKey(OWNER),
          secretNonce,
        ),
      ).toStrictEqual(ownerId);
    });

    it('reverts for a contract address', async () => {
      await expect(
        ex.circuits.pure._computeOwnerId(
          utils.createEitherTestContractAddress('CONTRACT'),
          secretNonce,
        ),
      ).rejects.toThrow(
        'ZOwnablePK: contract address owners are not yet supported',
      );
    });
  });
});
