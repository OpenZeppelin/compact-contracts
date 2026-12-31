import {
  CompactTypeBytes,
  CompactTypeJubjubPoint,
  CompactTypeVector,
  degradeToTransient,
  ecMul,
  ecMulGenerator,
  type JubjubPoint,
  persistentHash,
} from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { id, TypedDataEncoder } from 'ethers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setBlockTime } from '#test-utils/fixtures/blockTime.js';
import {
  highSTwin,
  type Signer,
  sign,
  signerFromLabel,
} from '#test-utils/fixtures/ecdsa.js';
import {
  GENESIS_NATIVE_SHIELDED_TOKEN_COLORS,
  encodeShieldedCoinInfo as makeCoin,
} from '#test-utils/fixtures/nativeShieldedToken.js';
import {
  contractOwner,
  getQualifiedShieldedCoinInfo,
} from '#test-utils/harness/NativeShieldedTokenTracker.js';
import {
  bytesOf,
  executeMsgHash,
  hexOf,
  mintMsgHash,
  rotateEpochMsgHash,
} from '../../test/EcdsaTestUtils.js';
import {
  type EncryptedDeposit,
  NativeShieldedStatelessTreasury_2To3Simulator,
} from './simulators/NativeShieldedStatelessTreasury_2To3Simulator.js';

const RecipientKind = { ShieldedUser: 0, UnshieldedUser: 1, Contract: 2 };

const INSTANCE_SALT = new Uint8Array(32).fill(0xaa);
// A shielded token type the deployer wallet holds on live (genesis-minted);
// `fill(1)` would be unfunded on live. On dry the color is arbitrary.
const COLOR = GENESIS_NATIVE_SHIELDED_TOKEN_COLORS.nativeShieldedToken1;
const AMOUNT = 1000n;

// Year 2096: ahead of the block time on every backend.
const DEADLINE = 4_000_000_000n;

// TODO: deposit 2^128 - 1 once the dry runtime commits coin values wider than 8 bytes.
const U64 = 1n << 64n;
const U128 = 1n << 128n;
const U248 = 1n << 248n;

// The operators' deposit scalar and the key the constructor takes.
const DEPOSIT_SCALAR = 0x5eed_1234_5678n;
const DEPOSIT_KEY = ecMulGenerator(DEPOSIT_SCALAR);
const WRONG_SCALARS = [DEPOSIT_SCALAR + 1n, 7n, 0xdead_beefn];

const ZERO_EPOCH = new Uint8Array(32);
const EPOCH_A = new Uint8Array(32).fill(0xa1);
const EPOCH_B = new Uint8Array(32).fill(0xb2);

/** A non-zero seed, distinct per label. */
const seedOf = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(`seed:${label}`).slice(0, 32));
  return bytes;
};

type Coin = { nonce: Uint8Array; color: Uint8Array; value: bigint };

const tag = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const PAD_TAGS = [
  tag('NSST:deposit:nonce'),
  tag('NSST:deposit:color'),
  tag('NSST:deposit:value'),
];

const TAG_PAIR = new CompactTypeVector(2, new CompactTypeBytes(32));

/** `kdfFromDigest(pointDigest(shared), tag)` for each pad tag. */
const masksOf = (shared: JubjubPoint): bigint[] => {
  const digest = persistentHash(CompactTypeJubjubPoint, shared);
  return PAD_TAGS.map((padTag) =>
    degradeToTransient(persistentHash(TAG_PAIR, [digest, padTag])),
  );
};

const littleEndian = (bytes: Uint8Array): bigint =>
  bytes.reduceRight((acc, byte) => (acc << 8n) | BigInt(byte), 0n);

const bytesLE = (value: bigint, length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) =>
    Number((value >> BigInt(8 * i)) & 0xffn),
  );

/** `[nonceLo, colorLo, tail]` as the module header defines them. */
const limbsOf = (coin: Coin): bigint[] => [
  littleEndian(coin.nonce.subarray(0, 31)),
  littleEndian(coin.color.subarray(0, 31)),
  BigInt(coin.nonce[31] ?? 0) +
    (BigInt(coin.color[31] ?? 0) << 8n) +
    (coin.value << 16n),
];

/** An entry for `coin` under ephemeral `e`, built without the circuits. */
const referenceEntry = (coin: Coin, e: bigint): EncryptedDeposit => {
  const masks = masksOf(ecMul(DEPOSIT_KEY, e));
  const [nonceCt, colorCt, valueCt] = limbsOf(coin).map(
    (limb, i) => (limb + (masks[i] as bigint)) % U248,
  ) as [bigint, bigint, bigint];
  return { ephemeralPk: ecMulGenerator(e), nonceCt, colorCt, valueCt };
};

/** Opens an entry without the circuits. */
const referenceRead = (entry: EncryptedDeposit, scalar: bigint): Coin => {
  const masks = masksOf(ecMul(entry.ephemeralPk, scalar));
  const [nonceLo, colorLo, tail] = [
    entry.nonceCt,
    entry.colorCt,
    entry.valueCt,
  ].map((ct, i) => (ct - (masks[i] as bigint) + U248) % U248) as [
    bigint,
    bigint,
    bigint,
  ];
  const join = (low: bigint, top: bigint) =>
    Uint8Array.from([...bytesLE(low, 31), Number(top)]);
  return {
    nonce: join(nonceLo, tail & 0xffn),
    color: join(colorLo, (tail >> 8n) & 0xffn),
    value: tail >> 16n,
  };
};

// Real secp256k1 signers, deterministic from labels. Authorization needs a
// genuine ECDSA signature over the operation digest, but it stays
// caller-agnostic (no `ownPublicKey` identity), so this spec runs unchanged on
// live.
const S1 = signerFromLabel('v2-signer-1');
const S2 = signerFromLabel('v2-signer-2');
const S3 = signerFromLabel('v2-signer-3');
const OUTSIDER = signerFromLabel('v2-outsider');

const COMMITMENT1 =
  NativeShieldedStatelessTreasury_2To3Simulator.calculateSignerId(
    S1.publicKey,
    INSTANCE_SALT,
  );
const COMMITMENT2 =
  NativeShieldedStatelessTreasury_2To3Simulator.calculateSignerId(
    S2.publicKey,
    INSTANCE_SALT,
  );
const COMMITMENT3 =
  NativeShieldedStatelessTreasury_2To3Simulator.calculateSignerId(
    S3.publicKey,
    INSTANCE_SALT,
  );
const SIGNER_COMMITMENTS = [COMMITMENT1, COMMITMENT2, COMMITMENT3];

function makeRecipient(address: Uint8Array): {
  kind: number;
  address: Uint8Array;
} {
  return { kind: RecipientKind.ShieldedUser, address };
}

function makeQualifiedCoin(
  color: Uint8Array,
  value: bigint,
  mtIndex: bigint,
  nonce?: Uint8Array,
): {
  nonce: Uint8Array;
  color: Uint8Array;
  value: bigint;
  mt_index: bigint;
} {
  return {
    nonce: nonce ?? new Uint8Array(32).fill(0),
    color,
    value,
    mt_index: mtIndex,
  };
}

const hexBytes = (hex: string): Uint8Array =>
  Uint8Array.from(Buffer.from(hex, 'hex'));

const addressOf = (m: NativeShieldedStatelessTreasury_2To3Simulator) =>
  Uint8Array.from(Buffer.from(m.contractAddress, 'hex'));

let multisig: NativeShieldedStatelessTreasury_2To3Simulator;

/** The execute digest the contract computes for these params at its current state. */
async function executeDigest(
  m: NativeShieldedStatelessTreasury_2To3Simulator,
  to: { kind: number; address: Uint8Array },
  coin: { color: Uint8Array },
  amount: bigint,
  deadline: bigint = DEADLINE,
): Promise<Uint8Array> {
  const state = await m.getLedger();
  return executeMsgHash({
    contractAddress: addressOf(m),
    instanceSalt: INSTANCE_SALT,
    nonce: await m.getNonce(),
    rotation: state._rotations,
    epoch: state._epoch,
    deadline,
    to,
    coinColor: coin.color,
    amount,
  });
}

/** The rotateEpoch digest the contract computes for `newEpoch` at its current state. */
async function rotationDigest(
  m: NativeShieldedStatelessTreasury_2To3Simulator,
  newEpoch: Uint8Array,
): Promise<Uint8Array> {
  const state = await m.getLedger();
  return rotateEpochMsgHash({
    contractAddress: addressOf(m),
    instanceSalt: INSTANCE_SALT,
    rotation: state._rotations,
    epoch: state._epoch,
    newEpoch,
  });
}

/** Rotates to `newEpoch` with S1 and S2. */
async function rotate(
  m: NativeShieldedStatelessTreasury_2To3Simulator,
  newEpoch: Uint8Array,
): Promise<void> {
  const digest = await rotationDigest(m, newEpoch);
  await m.rotateEpoch(
    newEpoch,
    [S1.publicKey, S2.publicKey],
    [sign(S1, digest), sign(S2, digest)],
  );
}

// A fresh 2-of-3 stateless multisig. Mutating groups build one per test
// (`beforeEach`); the read-only `view` group shares one deploy (`beforeAll`).
const freshMultisig = () =>
  NativeShieldedStatelessTreasury_2To3Simulator.create(
    INSTANCE_SALT,
    SIGNER_COMMITMENTS,
    DEPOSIT_KEY,
    true,
  );

describe('NativeShieldedStatelessTreasury', () => {
  describe('constructor', () => {
    it('should derive a domain separator matching ethers', async () => {
      multisig = await freshMultisig();

      expect(
        Buffer.from(
          (await multisig.getPublicState())._domainSeparator,
        ).toString('hex'),
      ).toEqual(
        TypedDataEncoder.hashDomain({
          name: 'NativeShieldedStatelessTreasury',
          version: '1',
          salt: `0x${Buffer.from(INSTANCE_SALT).toString('hex')}`,
        }).slice(2),
      );
    });

    it('should initialize with 2-of-3 threshold', async () => {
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
      const unknown =
        NativeShieldedStatelessTreasury_2To3Simulator.calculateSignerId(
          OUTSIDER.publicKey,
          INSTANCE_SALT,
        );
      expect(await multisig.isSigner(unknown)).toEqual(false);
    });

    it('stores the deposit key, a zero epoch, no rotation and no deposit', async () => {
      multisig = await freshMultisig();
      const state = await multisig.getLedger();

      expect(state._depositKey).toStrictEqual(DEPOSIT_KEY);
      expect(state._epoch).toStrictEqual(ZERO_EPOCH);
      expect(state._rotations).toEqual(0n);
      expect(state._deposits.length()).toEqual(0n);
    });

    // Importing a module allocates every ledger field it declares, so the
    // preset takes `Recipient` from `RecipientTypes` rather than
    // `ProposalManager`; the latter would add `_nextProposalId` and
    // `_proposals`, which nothing here writes. `ledger()` only surfaces
    // re-exported fields, so the raw state array is where that shows.
    it.skipIf(isLiveBackend())(
      'allocates only the slots the preset writes (dry only)',
      async () => {
        multisig = await freshMultisig();
        const slots = (await multisig.getContractState()).asArray() ?? [];
        // `_nonce`, `_domainSeparator`, `_epoch`, `_rotations`,
        // `_depositKey`, `_deposits`, and the signer registry:
        // `_instanceSalt`, `_signers`, `_signerCount`, `_threshold`.
        expect(slots.map((slot) => slot.type())).toStrictEqual([
          'cell',
          'cell',
          'cell',
          'cell',
          'cell',
          'array',
          'cell',
          'map',
          'cell',
          'cell',
        ]);
      },
    );

    it('should fail when the instance salt is zero', async () => {
      await expect(
        NativeShieldedStatelessTreasury_2To3Simulator.create(
          new Uint8Array(32),
          SIGNER_COMMITMENTS,
          DEPOSIT_KEY,
          true,
        ),
      ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid salt');
    });

    it('rejects the identity point as the deposit key', async () => {
      await expect(
        NativeShieldedStatelessTreasury_2To3Simulator.create(
          INSTANCE_SALT,
          SIGNER_COMMITMENTS,
          ecMulGenerator(0n),
          true,
        ),
      ).rejects.toThrow(
        'NativeShieldedStatelessTreasury: identity deposit key',
      );
    });
  });

  describe('when initialized', () => {
    describe('view', () => {
      beforeAll(async () => {
        multisig = await freshMultisig();
      });

      it('getNonce should start at 0', async () => {
        expect(await multisig.getNonce()).toEqual(0n);
      });

      it('getSignerCount should return 3', async () => {
        expect(await multisig.getSignerCount()).toEqual(3n);
      });

      it('getThreshold should return 2', async () => {
        expect(await multisig.getThreshold()).toEqual(2n);
      });
    });

    describe('deposit', () => {
      const read = NativeShieldedStatelessTreasury_2To3Simulator.readDeposit;

      /** Position-distinct bytes, so a swapped or misplaced byte shows. */
      const ramp = (start: number): Uint8Array =>
        Uint8Array.from({ length: 32 }, (_, i) => (start + i * 7) % 256);

      const latest = async (): Promise<EncryptedDeposit> => {
        const [entry] = await multisig.getDeposits();
        return entry as EncryptedDeposit;
      };

      beforeEach(async () => {
        multisig = await freshMultisig();
      });

      it('adds one entry and leaves the counters alone', async () => {
        await multisig.deposit(makeCoin(COLOR, AMOUNT), seedOf('one'));

        const state = await multisig.getLedger();
        expect(state._deposits.length()).toEqual(1n);
        expect(await multisig.getNonce()).toEqual(0n);
        expect(state._rotations).toEqual(0n);
      });

      it('opens to the deposited coin under the deposit scalar', async () => {
        const coin = makeCoin(COLOR, AMOUNT);
        await multisig.deposit(coin, seedOf('open'));

        expect(read(await latest(), DEPOSIT_SCALAR)).toStrictEqual(coin);
      });

      // Synthetic colors are unfunded on live.
      describe.skipIf(isLiveBackend())('plaintext range (dry only)', () => {
        it('round-trips position-distinct nonce and color bytes', async () => {
          const coin = { nonce: ramp(3), color: ramp(200), value: 123_456n };
          await multisig.deposit(coin, seedOf('ramp'));

          expect(read(await latest(), DEPOSIT_SCALAR)).toStrictEqual(coin);
        });

        // The widest plaintext fills every pad, and `head()` is the accessor
        // a ciphertext atom of 32 bytes or more breaks.
        it('round-trips an all-0xff nonce and color with the max committable value through head()', async () => {
          const coin = {
            nonce: new Uint8Array(32).fill(0xff),
            color: new Uint8Array(32).fill(0xff),
            value: U64 - 1n,
          };
          await multisig.deposit(coin, seedOf('max'));

          const state = await multisig.getLedger();
          const head = state._deposits.head();
          expect(head.is_some).toBe(true);
          expect(head.value).toStrictEqual(await latest());
          expect(read(head.value, DEPOSIT_SCALAR)).toStrictEqual(coin);
        });

        it('round-trips an all-zero nonce and color with the smallest accepted value', async () => {
          const coin = {
            nonce: new Uint8Array(32),
            color: new Uint8Array(32),
            value: 1n,
          };
          await multisig.deposit(coin, seedOf('zero'));

          expect(read(await latest(), DEPOSIT_SCALAR)).toStrictEqual(coin);
        });

        it.each(WRONG_SCALARS)(
          'returns no coin and does not throw under the wrong scalar %s',
          async (scalar) => {
            const coin = { nonce: ramp(3), color: ramp(200), value: AMOUNT };
            await multisig.deposit(coin, seedOf('wrong'));

            const recovered = read(await latest(), scalar);
            expect(recovered.nonce).not.toStrictEqual(coin.nonce);
            expect(recovered.color).not.toStrictEqual(coin.color);
            expect(recovered.value).toBeGreaterThanOrEqual(U128);
          },
        );
      });

      // A reference encoder written from the module header, so the pad tags,
      // the limb split and the `tail` packing are checked against something
      // other than the circuits themselves.
      describe('wire format', () => {
        it('opens with the reference decoder', async () => {
          const coin = makeCoin(COLOR, AMOUNT, ramp(9));
          await multisig.deposit(coin, seedOf('reference'));

          expect(referenceRead(await latest(), DEPOSIT_SCALAR)).toStrictEqual(
            coin,
          );
        });

        it('readDeposit opens a reference entry with the max Uint<128> value', () => {
          const coin = {
            nonce: ramp(11),
            color: ramp(222),
            value: U128 - 1n,
          };

          expect(
            read(referenceEntry(coin, 0xe0e0_e0e0n), DEPOSIT_SCALAR),
          ).toStrictEqual(coin);
        });
      });

      // One instance cannot take the same coin twice: the ledger rejects the
      // repeated commitment. A second instance shares the deposit key.
      it('gives one coin under two seeds two unrelated entries', async () => {
        const coin = makeCoin(COLOR, AMOUNT);
        const other = await freshMultisig();
        await multisig.deposit(coin, seedOf('first'));
        await other.deposit(coin, seedOf('second'));

        const [first] = await multisig.getDeposits();
        const [second] = await other.getDeposits();
        expect(second.ephemeralPk).not.toStrictEqual(first.ephemeralPk);
        expect(second.nonceCt).not.toEqual(first.nonceCt);
        expect(second.colorCt).not.toEqual(first.colorCt);
        expect(second.valueCt).not.toEqual(first.valueCt);
        expect(read(first, DEPOSIT_SCALAR)).toStrictEqual(coin);
        expect(read(second, DEPOSIT_SCALAR)).toStrictEqual(coin);
      });

      it('lists one entry per deposit, newest first', async () => {
        const coins = [1n, 2n, 3n].map((value) =>
          makeCoin(COLOR, value, ramp(Number(value))),
        );
        for (const [i, coin] of coins.entries()) {
          await multisig.deposit(coin, seedOf(`list-${i}`));
        }

        const entries = await multisig.getDeposits();
        expect(
          entries.map((entry) => read(entry, DEPOSIT_SCALAR)),
        ).toStrictEqual([...coins].reverse());
      });

      it('rejects a zero seed', async () => {
        await expect(
          multisig.deposit(makeCoin(COLOR, AMOUNT), new Uint8Array(32)),
        ).rejects.toThrow('NativeShieldedStatelessTreasury: zero seed');
        expect(await multisig.getDeposits()).toStrictEqual([]);
      });

      it('rejects a zero-value coin on an empty log', async () => {
        await expect(
          multisig.deposit(makeCoin(COLOR, 0n), seedOf('zero-value')),
        ).rejects.toThrow('NativeShieldedStatelessTreasury: zero value');
        expect(await multisig.getDeposits()).toStrictEqual([]);
      });

      it('rejects a zero-value coin and keeps the earlier entry', async () => {
        const coin = makeCoin(COLOR, AMOUNT, ramp(5));
        await multisig.deposit(coin, seedOf('held'));

        await expect(
          multisig.deposit(makeCoin(COLOR, 0n, ramp(6)), seedOf('zero-value')),
        ).rejects.toThrow('NativeShieldedStatelessTreasury: zero value');
        const entries = await multisig.getDeposits();
        expect(
          entries.map((entry) => read(entry, DEPOSIT_SCALAR)),
        ).toStrictEqual([coin]);
      });

      it('readDeposit rejects an identity ephemeral', async () => {
        await multisig.deposit(makeCoin(COLOR, AMOUNT), seedOf('identity'));
        const entry = { ...(await latest()), ephemeralPk: ecMulGenerator(0n) };

        expect(() => read(entry, DEPOSIT_SCALAR)).toThrow(
          'NativeShieldedStatelessTreasury: identity ephemeral',
        );
      });
    });

    describe('execute', () => {
      beforeEach(async () => {
        multisig = await freshMultisig();
      });

      // A real send spends a deposited coin, which the live harness cannot yet
      // fund and track.
      describe.skipIf(isLiveBackend())('happy path (dry only)', () => {
        // Both output nonces derive from the deposited coin, so sending 100
        // of a 1000 deposit is fully determined.
        const EXPECTED_SEND_RESULT = {
          change: {
            is_some: true,
            value: {
              nonce: hexBytes(
                '1d62fa499a81ab6b63c7e8fb768dcb46729383838adec43fa70b2381e0765400',
              ),
              color: COLOR,
              value: 900n,
            },
          },
          sent: {
            nonce: hexBytes(
              'f0925e45d140674d1bbc00240a017b3d9635b803ee6e75a61569afd28440cf00',
            ),
            color: COLOR,
            value: 100n,
          },
        };

        async function execute(
          to: { kind: number; address: Uint8Array },
          amount: bigint,
          coin: {
            nonce: Uint8Array;
            color: Uint8Array;
            value: bigint;
            mt_index: bigint;
          },
          signers: Signer[],
        ) {
          const digest = await executeDigest(multisig, to, coin, amount);
          return multisig.execute(
            to,
            amount,
            DEADLINE,
            coin,
            signers.map((s) => s.publicKey),
            signers.map((s) => sign(s, digest)),
          );
        }

        it('should execute a send with signers 0 and 1', async () => {
          await multisig.deposit(makeCoin(COLOR, AMOUNT), seedOf('fund'));
          const to = makeRecipient(new Uint8Array(32).fill(7));
          const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
          expect(await execute(to, 100n, coin, [S1, S2])).toStrictEqual(
            EXPECTED_SEND_RESULT,
          );
          expect(await multisig.getNonce()).toEqual(1n);
        });

        it('should execute a send with signers 1 and 2', async () => {
          await multisig.deposit(makeCoin(COLOR, AMOUNT), seedOf('fund'));
          const to = makeRecipient(new Uint8Array(32).fill(7));
          const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
          // Same expectation under different approvers: authorization
          // cannot influence the coins produced.
          expect(await execute(to, 100n, coin, [S2, S3])).toStrictEqual(
            EXPECTED_SEND_RESULT,
          );
          expect(await multisig.getNonce()).toEqual(1n);
        });

        it('leaves the rotation count and the epoch unchanged', async () => {
          await rotate(multisig, EPOCH_A);
          await multisig.deposit(makeCoin(COLOR, AMOUNT), seedOf('fund'));
          const to = makeRecipient(new Uint8Array(32).fill(7));
          await execute(to, 100n, makeQualifiedCoin(COLOR, AMOUNT, 0n), [
            S1,
            S2,
          ]);

          const state = await multisig.getLedger();
          expect(state._rotations).toEqual(1n);
          expect(state._epoch).toStrictEqual(EPOCH_A);
          expect(await multisig.getNonce()).toEqual(1n);
        });

        it('spends a coin recovered from its deposit entry', async () => {
          const deposited = makeCoin(COLOR, AMOUNT);
          await multisig.deposit(deposited, seedOf('handoff'));
          const [entry] = await multisig.getDeposits();
          const recovered =
            NativeShieldedStatelessTreasury_2To3Simulator.readDeposit(
              entry as EncryptedDeposit,
              DEPOSIT_SCALAR,
            );
          const coin = await getQualifiedShieldedCoinInfo(
            contractOwner(multisig),
            recovered,
          );
          const to = makeRecipient(new Uint8Array(32).fill(7));

          expect(await execute(to, 100n, coin, [S1, S2])).toStrictEqual(
            EXPECTED_SEND_RESULT,
          );
        });

        it('should reject signatures replayed after the nonce moves', async () => {
          await multisig.deposit(makeCoin(COLOR, AMOUNT), seedOf('fund'));
          const to = makeRecipient(new Uint8Array(32).fill(7));
          const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
          const digest = await executeDigest(multisig, to, coin, 100n);
          const pubkeys = [S1.publicKey, S2.publicKey];
          const sigs = [sign(S1, digest), sign(S2, digest)];

          await multisig.execute(to, 100n, DEADLINE, coin, pubkeys, sigs);
          expect(await multisig.getNonce()).toEqual(1n);
          await expect(
            multisig.execute(to, 100n, DEADLINE, coin, pubkeys, sigs),
          ).rejects.toThrow('Ecdsa: invalid signature');
        });

        it('accepts an approval re-signed after a rotation', async () => {
          await multisig.deposit(makeCoin(COLOR, AMOUNT), seedOf('fund'));
          const to = makeRecipient(new Uint8Array(32).fill(7));
          const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
          await rotate(multisig, EPOCH_A);

          expect(await execute(to, 100n, coin, [S1, S2])).toStrictEqual(
            EXPECTED_SEND_RESULT,
          );
        });
      });

      it('should reject duplicate signer', async () => {
        const to = makeRecipient(new Uint8Array(32).fill(7));
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
        const digest = await executeDigest(multisig, to, coin, 100n);
        await expect(
          multisig.execute(
            to,
            100n,
            DEADLINE,
            coin,
            [S1.publicKey, S1.publicKey],
            [sign(S1, digest), sign(S1, digest)],
          ),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: duplicate signer');
      });

      it('should reject a non-signer pubkey', async () => {
        const to = makeRecipient(new Uint8Array(32).fill(7));
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
        const digest = await executeDigest(multisig, to, coin, 100n);
        await expect(
          multisig.execute(
            to,
            100n,
            DEADLINE,
            coin,
            [S1.publicKey, OUTSIDER.publicKey],
            [sign(S1, digest), sign(OUTSIDER, digest)],
          ),
        ).rejects.toThrow('Signer: not a signer');
      });

      it('should reject a signature from the wrong key', async () => {
        const to = makeRecipient(new Uint8Array(32).fill(7));
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
        const digest = await executeDigest(multisig, to, coin, 100n);
        // S2's pubkey is registered, but S3 produced the signature.
        await expect(
          multisig.execute(
            to,
            100n,
            DEADLINE,
            coin,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S3, digest)],
          ),
        ).rejects.toThrow('Ecdsa: invalid signature');
      });

      it('should reject a signature over a different digest', async () => {
        const to = makeRecipient(new Uint8Array(32).fill(7));
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
        const digest = await executeDigest(multisig, to, coin, 100n);
        const wrongDigest = await executeDigest(multisig, to, coin, 999n);
        await expect(
          multisig.execute(
            to,
            100n,
            DEADLINE,
            coin,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, wrongDigest)],
          ),
        ).rejects.toThrow('Ecdsa: invalid signature');
      });

      describe('parameter binding', () => {
        const to = makeRecipient(new Uint8Array(32).fill(7));
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);

        const executeSignedOver = (digest: Uint8Array) =>
          multisig.execute(
            to,
            100n,
            DEADLINE,
            coin,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          );

        /** The digest the contract computes, with some words replaced. */
        const digestWith = async (
          overrides: Partial<Parameters<typeof executeMsgHash>[0]>,
        ) => {
          const state = await multisig.getLedger();
          return executeMsgHash({
            contractAddress: addressOf(multisig),
            instanceSalt: INSTANCE_SALT,
            nonce: await multisig.getNonce(),
            rotation: state._rotations,
            epoch: state._epoch,
            deadline: DEADLINE,
            to,
            coinColor: COLOR,
            amount: 100n,
            ...overrides,
          });
        };

        it('should reject a signature bound to a different amount', async () => {
          await expect(
            executeSignedOver(await digestWith({ amount: 999n })),
          ).rejects.toThrow('Ecdsa: invalid signature');
        });

        it('should reject a signature bound to a different recipient address', async () => {
          await expect(
            executeSignedOver(
              await digestWith({
                to: makeRecipient(new Uint8Array(32).fill(8)),
              }),
            ),
          ).rejects.toThrow('Ecdsa: invalid signature');
        });

        it('should reject a signature bound to a different coin color', async () => {
          await expect(
            executeSignedOver(
              await digestWith({
                coinColor:
                  GENESIS_NATIVE_SHIELDED_TOKEN_COLORS.nativeShieldedToken2,
              }),
            ),
          ).rejects.toThrow('Ecdsa: invalid signature');
        });

        it('rejects a signature bound to a different deadline', async () => {
          await expect(
            executeSignedOver(await digestWith({ deadline: DEADLINE + 1n })),
          ).rejects.toThrow('Ecdsa: invalid signature');
        });

        it('rejects a signature bound to a different rotation', async () => {
          await expect(
            executeSignedOver(await digestWith({ rotation: 1n })),
          ).rejects.toThrow('Ecdsa: invalid signature');
        });

        it('rejects a signature bound to a different epoch', async () => {
          await expect(
            executeSignedOver(await digestWith({ epoch: EPOCH_A })),
          ).rejects.toThrow('Ecdsa: invalid signature');
        });
      });

      // Needs control over the reported block time, which only the dry
      // backend offers.
      describe.skipIf(isLiveBackend())('deadline (dry only)', () => {
        const NOW = 1_000_000n;
        const to = makeRecipient(new Uint8Array(32).fill(7));
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);

        const executeUntil = async (deadline: bigint) => {
          setBlockTime(multisig, NOW);
          const digest = await executeDigest(
            multisig,
            to,
            coin,
            100n,
            deadline,
          );
          return multisig.execute(
            to,
            100n,
            deadline,
            coin,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          );
        };

        it('accepts an approval one second before its deadline', async () => {
          await executeUntil(NOW + 1n);

          expect(await multisig.getNonce()).toEqual(1n);
        });

        it('rejects an approval at its deadline', async () => {
          await expect(executeUntil(NOW)).rejects.toThrow(
            'NativeShieldedStatelessTreasury: approval expired',
          );
        });

        it('rejects an approval after its deadline', async () => {
          await expect(executeUntil(NOW - 1n)).rejects.toThrow(
            'NativeShieldedStatelessTreasury: approval expired',
          );
        });
      });

      describe('rotation', () => {
        const to = makeRecipient(new Uint8Array(32).fill(7));
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);

        /** An `Execute` approval signed at the current state. */
        const approveNow = async () => {
          const digest = await executeDigest(multisig, to, coin, 100n);
          return [sign(S1, digest), sign(S2, digest)];
        };

        const executeWith = (signatures: ReturnType<typeof sign>[]) =>
          multisig.execute(
            to,
            100n,
            DEADLINE,
            coin,
            [S1.publicKey, S2.publicKey],
            signatures,
          );

        it('rejects an approval signed before a rotation', async () => {
          const held = await approveNow();
          await rotate(multisig, EPOCH_A);

          await expect(executeWith(held)).rejects.toThrow(
            'Ecdsa: invalid signature',
          );
        });

        it('rejects it after the signers rotate away and back to the original epoch', async () => {
          const held = await approveNow();
          await rotate(multisig, EPOCH_A);
          await rotate(multisig, ZERO_EPOCH);

          expect((await multisig.getLedger())._epoch).toStrictEqual(ZERO_EPOCH);
          await expect(executeWith(held)).rejects.toThrow(
            'Ecdsa: invalid signature',
          );
        });

        it('rejects it after a rotation to the same epoch', async () => {
          const held = await approveNow();
          await rotate(multisig, ZERO_EPOCH);

          await expect(executeWith(held)).rejects.toThrow(
            'Ecdsa: invalid signature',
          );
        });
      });

      describe('encoding scheme', () => {
        const EXECUTE_TYPES = {
          Execute: [
            { name: 'contractAddress', type: 'bytes32' },
            { name: 'nonce', type: 'uint256' },
            { name: 'rotation', type: 'uint256' },
            { name: 'epoch', type: 'bytes32' },
            { name: 'deadline', type: 'uint256' },
            { name: 'recipientKind', type: 'uint8' },
            { name: 'recipient', type: 'bytes32' },
            { name: 'coinColor', type: 'bytes32' },
            { name: 'amount', type: 'uint256' },
          ],
        };

        const ourDomain = {
          name: 'NativeShieldedStatelessTreasury',
          version: '1',
          salt: hexOf(INSTANCE_SALT),
        };

        const executeValue = async (coinColor: Uint8Array) => ({
          contractAddress: hexOf(addressOf(multisig)),
          nonce: await multisig.getNonce(),
          rotation: 0n,
          epoch: hexOf(ZERO_EPOCH),
          deadline: DEADLINE,
          recipientKind: RecipientKind.ShieldedUser,
          recipient: hexOf(new Uint8Array(32).fill(7)),
          coinColor: hexOf(coinColor),
          amount: 100n,
        });

        const executeWith = async (digest: Uint8Array) =>
          multisig.execute(
            makeRecipient(new Uint8Array(32).fill(7)),
            100n,
            DEADLINE,
            makeQualifiedCoin(COLOR, AMOUNT, 0n),
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          );

        it('should use the type hash ethers derives', () => {
          expect(
            id(TypedDataEncoder.from(EXECUTE_TYPES).encodeType('Execute')),
          ).toEqual(
            '0xa02a21ed2400db9c58341ac564ccaa79d938cdf971da7b5132f4a64507791424',
          );
        });

        it('should reject a signature over the bare struct hash', async () => {
          const structHash = bytesOf(
            TypedDataEncoder.hashStruct(
              'Execute',
              EXECUTE_TYPES,
              await executeValue(COLOR),
            ),
          );

          await expect(executeWith(structHash)).rejects.toThrow(
            'Ecdsa: invalid signature',
          );
        });

        // The property EIP-712 is here for: a signature obtained under any
        // other application's domain cannot be replayed against this one.
        it('should reject a digest built under a different domain', async () => {
          const digest = bytesOf(
            TypedDataEncoder.hash(
              { ...ourDomain, name: 'SomeOtherApp' },
              EXECUTE_TYPES,
              await executeValue(COLOR),
            ),
          );

          await expect(executeWith(digest)).rejects.toThrow(
            'Ecdsa: invalid signature',
          );
        });

        it('should reject a digest built under a different salt', async () => {
          const digest = bytesOf(
            TypedDataEncoder.hash(
              { ...ourDomain, salt: hexOf(new Uint8Array(32).fill(0xee)) },
              EXECUTE_TYPES,
              await executeValue(COLOR),
            ),
          );

          await expect(executeWith(digest)).rejects.toThrow(
            'Ecdsa: invalid signature',
          );
        });

        // Renaming a field leaves every value identical but changes the type
        // hash, which is the struct's first word.
        it('should reject a digest whose type hash differs', async () => {
          const renamed = {
            Execute: EXECUTE_TYPES.Execute.map((f) =>
              f.name === 'amount' ? { ...f, name: 'value' } : f,
            ),
          };
          const v = await executeValue(COLOR);
          const { amount, ...rest } = v;
          const digest = bytesOf(
            TypedDataEncoder.hash(ourDomain, renamed, {
              ...rest,
              value: amount,
            }),
          );

          await expect(executeWith(digest)).rejects.toThrow(
            'Ecdsa: invalid signature',
          );
        });

        it('should not let a signature redirect to a different recipient kind', async () => {
          const address = new Uint8Array(32).fill(7);
          const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
          const signedFor = { kind: RecipientKind.ShieldedUser, address };
          const redirected = { kind: RecipientKind.Contract, address };
          const digest = await executeDigest(multisig, signedFor, coin, 100n);

          await expect(
            multisig.execute(
              redirected,
              100n,
              DEADLINE,
              coin,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Ecdsa: invalid signature');
        });

        it('rejects a contract recipient', async () => {
          const to = {
            kind: RecipientKind.Contract,
            address: new Uint8Array(32).fill(7),
          };
          const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
          const digest = await executeDigest(multisig, to, coin, 100n);

          await expect(
            multisig.execute(
              to,
              100n,
              DEADLINE,
              coin,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow(
            'NativeShieldedStatelessTreasury: recipient must be a coin public key',
          );
        });

        it('rejects the zero recipient', async () => {
          const to = makeRecipient(new Uint8Array(32));
          const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
          const digest = await executeDigest(multisig, to, coin, 100n);

          await expect(
            multisig.execute(
              to,
              100n,
              DEADLINE,
              coin,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('NativeShieldedStatelessTreasury: zero recipient');
        });

        it('should carry an unshielded recipient kind into the digest', async () => {
          const to = {
            kind: RecipientKind.UnshieldedUser,
            address: new Uint8Array(32).fill(7),
          };
          const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
          const digest = await executeDigest(multisig, to, coin, 100n);

          await expect(
            multisig.execute(
              to,
              100n,
              DEADLINE,
              coin,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow(
            'NativeShieldedStatelessTreasury: recipient must be a coin public key',
          );
        });
      });

      it('should reject a high-s signature', async () => {
        const to = makeRecipient(new Uint8Array(32).fill(7));
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
        const digest = await executeDigest(multisig, to, coin, 100n);
        // The twin verifies under plain ECDSA, so only the low-s gate can
        // reject it.
        await expect(
          multisig.execute(
            to,
            100n,
            DEADLINE,
            coin,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), highSTwin(sign(S2, digest))],
          ),
        ).rejects.toThrow('Ecdsa: high-s signature');
      });
    });

    describe('rotateEpoch', () => {
      beforeEach(async () => {
        multisig = await freshMultisig();
      });

      const rotateSignedBy = async (signers: Signer[], digest: Uint8Array) =>
        multisig.rotateEpoch(
          EPOCH_A,
          signers.map((s) => s.publicKey),
          signers.map((s) => sign(s, digest)),
        );

      it.each([
        { label: 'S1 and S2', signers: [S1, S2] },
        { label: 'S1 and S3', signers: [S1, S3] },
        { label: 'S2 and S3', signers: [S2, S3] },
      ])('rotates with $label', async ({ signers }) => {
        await rotateSignedBy(signers, await rotationDigest(multisig, EPOCH_A));

        const state = await multisig.getLedger();
        expect(state._epoch).toStrictEqual(EPOCH_A);
        expect(state._rotations).toEqual(1n);
      });

      it('leaves the nonce unchanged and advances the rotation count by one', async () => {
        await rotate(multisig, EPOCH_A);
        await rotate(multisig, EPOCH_B);

        const state = await multisig.getLedger();
        expect(await multisig.getNonce()).toEqual(0n);
        expect(state._rotations).toEqual(2n);
        expect(state._epoch).toStrictEqual(EPOCH_B);
      });

      it('rejects a duplicate signer', async () => {
        await expect(
          rotateSignedBy([S1, S1], await rotationDigest(multisig, EPOCH_A)),
        ).rejects.toThrow('Secp256k1EcdsaMultisig: duplicate signer');
      });

      it('rejects a non-signer pubkey', async () => {
        await expect(
          rotateSignedBy(
            [S1, OUTSIDER],
            await rotationDigest(multisig, EPOCH_A),
          ),
        ).rejects.toThrow('Signer: not a signer');
      });

      it('rejects a signature from the wrong key', async () => {
        const digest = await rotationDigest(multisig, EPOCH_A);
        await expect(
          multisig.rotateEpoch(
            EPOCH_A,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S3, digest)],
          ),
        ).rejects.toThrow('Ecdsa: invalid signature');
      });

      it('rejects a signature over a different new epoch', async () => {
        await expect(
          rotateSignedBy([S1, S2], await rotationDigest(multisig, EPOCH_B)),
        ).rejects.toThrow('Ecdsa: invalid signature');
        expect((await multisig.getLedger())._rotations).toEqual(0n);
      });

      it('rejects a rotation approval replayed after it landed', async () => {
        const digest = await rotationDigest(multisig, EPOCH_A);
        await rotateSignedBy([S1, S2], digest);

        await expect(rotateSignedBy([S1, S2], digest)).rejects.toThrow(
          'Ecdsa: invalid signature',
        );
      });

      it('rejects a rotation approval replayed after the epoch is set back', async () => {
        const digest = await rotationDigest(multisig, EPOCH_A);
        await rotateSignedBy([S1, S2], digest);
        await rotate(multisig, ZERO_EPOCH);

        await expect(rotateSignedBy([S1, S2], digest)).rejects.toThrow(
          'Ecdsa: invalid signature',
        );
      });

      it('rejects a rotation approval bound to another instance', async () => {
        const other =
          await NativeShieldedStatelessTreasury_2To3Simulator.create(
            INSTANCE_SALT,
            SIGNER_COMMITMENTS,
            DEPOSIT_KEY,
            true,
            isLiveBackend() ? {} : { contractAddress: '11'.repeat(32) },
          );

        await expect(
          rotateSignedBy([S1, S2], await rotationDigest(other, EPOCH_A)),
        ).rejects.toThrow('Ecdsa: invalid signature');
      });

      // Two dry instances share one address, as the two branches of a chain
      // fork do.
      it.skipIf(isLiveBackend())(
        'rejects on one branch a rotation approved for the other once their epochs differ (dry only)',
        async () => {
          const other = await freshMultisig();
          expect(other.contractAddress).toEqual(multisig.contractAddress);
          await rotate(multisig, EPOCH_A);
          await rotate(other, EPOCH_B);

          const digest = await rotationDigest(multisig, ZERO_EPOCH);
          await expect(
            other.rotateEpoch(
              ZERO_EPOCH,
              [S1.publicKey, S2.publicKey],
              [sign(S1, digest), sign(S2, digest)],
            ),
          ).rejects.toThrow('Ecdsa: invalid signature');
          expect((await other.getLedger())._epoch).toStrictEqual(EPOCH_B);
        },
      );

      it('rejects an Execute signature offered as a rotation', async () => {
        const digest = executeMsgHash({
          contractAddress: addressOf(multisig),
          instanceSalt: INSTANCE_SALT,
          nonce: 0n,
          to: makeRecipient(EPOCH_A),
          coinColor: EPOCH_A,
          amount: 0n,
        });

        await expect(rotateSignedBy([S1, S2], digest)).rejects.toThrow(
          'Ecdsa: invalid signature',
        );
      });

      it('rejects a rotation signature offered as an Execute', async () => {
        const digest = await rotationDigest(multisig, EPOCH_A);

        await expect(
          multisig.execute(
            makeRecipient(new Uint8Array(32).fill(7)),
            100n,
            DEADLINE,
            makeQualifiedCoin(COLOR, AMOUNT, 0n),
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Ecdsa: invalid signature');
      });

      describe('encoding scheme', () => {
        const ROTATE_EPOCH_TYPES = {
          RotateEpoch: [
            { name: 'contractAddress', type: 'bytes32' },
            { name: 'rotation', type: 'uint256' },
            { name: 'epoch', type: 'bytes32' },
            { name: 'newEpoch', type: 'bytes32' },
          ],
        };

        it('uses the type hash ethers derives', () => {
          expect(
            id(
              TypedDataEncoder.from(ROTATE_EPOCH_TYPES).encodeType(
                'RotateEpoch',
              ),
            ),
          ).toEqual(
            '0x63195c70ee0c951e6b529ad3844fad82357e7add06640105a12de73054441062',
          );
        });

        it('rejects a signature over the bare struct hash', async () => {
          const structHash = bytesOf(
            TypedDataEncoder.hashStruct('RotateEpoch', ROTATE_EPOCH_TYPES, {
              contractAddress: hexOf(addressOf(multisig)),
              rotation: 0n,
              epoch: hexOf(ZERO_EPOCH),
              newEpoch: hexOf(EPOCH_A),
            }),
          );

          await expect(rotateSignedBy([S1, S2], structHash)).rejects.toThrow(
            'Ecdsa: invalid signature',
          );
        });

        it('rejects a digest bound to a different rotation', async () => {
          const digest = rotateEpochMsgHash({
            contractAddress: addressOf(multisig),
            instanceSalt: INSTANCE_SALT,
            rotation: 1n,
            epoch: ZERO_EPOCH,
            newEpoch: EPOCH_A,
          });

          await expect(rotateSignedBy([S1, S2], digest)).rejects.toThrow(
            'Ecdsa: invalid signature',
          );
        });

        it('rejects a digest bound to a different epoch', async () => {
          await rotate(multisig, EPOCH_B);
          const digest = rotateEpochMsgHash({
            contractAddress: addressOf(multisig),
            instanceSalt: INSTANCE_SALT,
            rotation: 1n,
            epoch: ZERO_EPOCH,
            newEpoch: EPOCH_A,
          });

          await expect(rotateSignedBy([S1, S2], digest)).rejects.toThrow(
            'Ecdsa: invalid signature',
          );
          expect((await multisig.getLedger())._rotations).toEqual(1n);
        });
      });
    });

    describe('uninitialized', () => {
      const uninitialized = () =>
        NativeShieldedStatelessTreasury_2To3Simulator.create(
          INSTANCE_SALT,
          SIGNER_COMMITMENTS,
          DEPOSIT_KEY,
          false,
        );

      it('cannot execute, and holds a zero domain separator', async () => {
        const uninit = await uninitialized();

        expect(
          Buffer.from((await uninit.getPublicState())._domainSeparator).every(
            (b) => b === 0,
          ),
        ).toEqual(true);

        const to = makeRecipient(new Uint8Array(32).fill(7));
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
        const digest = await executeDigest(uninit, to, coin, 100n);

        await expect(
          uninit.execute(
            to,
            100n,
            DEADLINE,
            coin,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Eip712: domain separator not set');
      });

      it('cannot rotate', async () => {
        const uninit = await uninitialized();
        const digest = await rotationDigest(uninit, EPOCH_A);

        await expect(
          uninit.rotateEpoch(
            EPOCH_A,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Eip712: domain separator not set');
      });

      it('cannot take a deposit', async () => {
        const uninit = await uninitialized();

        await expect(
          uninit.deposit(makeCoin(COLOR, AMOUNT), seedOf('uninit')),
        ).rejects.toThrow('Ecdh: identity pk');
      });
    });

    // The mirror of the V3 spec's check
    describe('cross-preset replay', () => {
      it('should reject a NativeShieldedTokenIssuer mint signature', async () => {
        const address = new Uint8Array(32).fill(7);
        const to = makeRecipient(address);
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
        const digest = mintMsgHash({
          contractAddress: addressOf(multisig),
          instanceSalt: INSTANCE_SALT,
          recipient: address,
          opNonce: await multisig.getNonce(),
          amount: 100n,
        });

        await expect(
          multisig.execute(
            to,
            100n,
            DEADLINE,
            coin,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Ecdsa: invalid signature');
      });
    });

    describe('cross-instance replay', () => {
      // A distinct deployed address for the second instance,
      // so its digest differs
      const OTHER_ADDRESS = '11'.repeat(32);

      it('should reject a signature bound to another instance', async () => {
        const instance1 = await freshMultisig();
        const instance2 =
          await NativeShieldedStatelessTreasury_2To3Simulator.create(
            INSTANCE_SALT,
            SIGNER_COMMITMENTS,
            DEPOSIT_KEY,
            true,
            isLiveBackend() ? {} : { contractAddress: OTHER_ADDRESS },
          );
        const to = makeRecipient(new Uint8Array(32).fill(7));
        const coin = makeQualifiedCoin(COLOR, AMOUNT, 0n);
        const digest = await executeDigest(instance1, to, coin, 100n);
        await expect(
          instance2.execute(
            to,
            100n,
            DEADLINE,
            coin,
            [S1.publicKey, S2.publicKey],
            [sign(S1, digest), sign(S2, digest)],
          ),
        ).rejects.toThrow('Ecdsa: invalid signature');
      });
    });
  });
});
