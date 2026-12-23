import { ecMulGenerator } from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { setBlockTime } from '#test-utils/fixtures/blockTime.js';
import { sign, signerFromLabel } from '#test-utils/fixtures/ecdsa.js';
import {
  GENESIS_NATIVE_SHIELDED_TOKEN_COLORS,
  encodeShieldedCoinInfo as makeCoin,
} from '#test-utils/fixtures/nativeShieldedToken.js';
import {
  executeMsgHash,
  rotateEpochMsgHash,
} from '../../test/EcdsaTestUtils.js';
import { NativeShieldedStatelessTreasury_1To3Simulator } from './simulators/NativeShieldedStatelessTreasury_1To3Simulator.js';

const RecipientKind = { ShieldedUser: 0 };

const INSTANCE_SALT = new Uint8Array(32).fill(0xaa);
const COLOR = GENESIS_NATIVE_SHIELDED_TOKEN_COLORS.nativeShieldedToken1;
const AMOUNT = 1000n;

// Year 2096: ahead of the block time on every backend.
const DEADLINE = 4_000_000_000n;

const DEPOSIT_SCALAR = 0x5eed_1234_5678n;
const DEPOSIT_KEY = ecMulGenerator(DEPOSIT_SCALAR);
const SEED = new Uint8Array(32).fill(0x5e);
const EPOCH_A = new Uint8Array(32).fill(0xa1);

const S1 = signerFromLabel('v2-signer-1');
const S2 = signerFromLabel('v2-signer-2');
const S3 = signerFromLabel('v2-signer-3');
const OUTSIDER = signerFromLabel('v2-outsider');

const SIGNER_COMMITMENTS = [S1, S2, S3].map((s) =>
  NativeShieldedStatelessTreasury_1To3Simulator.calculateSignerId(
    s.publicKey,
    INSTANCE_SALT,
  ),
);

const TO = {
  kind: RecipientKind.ShieldedUser,
  address: new Uint8Array(32).fill(7),
};
const ZERO_TO = {
  kind: RecipientKind.ShieldedUser,
  address: new Uint8Array(32),
};
const COIN = {
  nonce: new Uint8Array(32).fill(0),
  color: COLOR,
  value: AMOUNT,
  mt_index: 0n,
};

const hexBytes = (hex: string): Uint8Array =>
  Uint8Array.from(Buffer.from(hex, 'hex'));

const addressOf = (m: NativeShieldedStatelessTreasury_1To3Simulator) =>
  Uint8Array.from(Buffer.from(m.contractAddress, 'hex'));

let multisig: NativeShieldedStatelessTreasury_1To3Simulator;

/** The digest the contract computes for sending `amount` of `COIN` at its current state. */
async function executeDigest(
  m: NativeShieldedStatelessTreasury_1To3Simulator,
  amount: bigint,
  to: { kind: number; address: Uint8Array } = TO,
  deadline: bigint = DEADLINE,
): Promise<Uint8Array> {
  const state = await m.getPublicState();
  return executeMsgHash({
    contractAddress: addressOf(m),
    instanceSalt: INSTANCE_SALT,
    nonce: await m.getNonce(),
    rotation: state._rotations,
    epoch: state._epoch,
    deadline,
    to,
    coinColor: COIN.color,
    amount,
  });
}

async function rotationDigest(
  m: NativeShieldedStatelessTreasury_1To3Simulator,
  newEpoch: Uint8Array,
): Promise<Uint8Array> {
  const state = await m.getPublicState();
  return rotateEpochMsgHash({
    contractAddress: addressOf(m),
    instanceSalt: INSTANCE_SALT,
    rotation: state._rotations,
    epoch: state._epoch,
    newEpoch,
  });
}

const freshMultisig = () =>
  NativeShieldedStatelessTreasury_1To3Simulator.create(
    INSTANCE_SALT,
    SIGNER_COMMITMENTS,
    DEPOSIT_KEY,
  );

describe('NativeShieldedStatelessTreasury 1-of-3', () => {
  describe('view', () => {
    beforeAll(async () => {
      multisig = await freshMultisig();
    });

    it('getSignerCount returns 3', async () => {
      expect(await multisig.getSignerCount()).toEqual(3n);
    });

    it('getThreshold returns 1', async () => {
      expect(await multisig.getThreshold()).toEqual(1n);
    });
  });

  describe('deposit', () => {
    beforeEach(async () => {
      multisig = await freshMultisig();
    });

    it('opens to the deposited coin under the deposit scalar', async () => {
      const coin = makeCoin(COLOR, AMOUNT);
      await multisig.deposit(coin, SEED);
      const [entry] = await multisig.getDeposits();

      expect(
        NativeShieldedStatelessTreasury_1To3Simulator.readDeposit(
          entry,
          DEPOSIT_SCALAR,
        ),
      ).toStrictEqual(coin);
    });
  });

  describe('execute', () => {
    beforeEach(async () => {
      multisig = await freshMultisig();
    });

    // TODO: run on live once the harness can fund and track a deposited coin.
    describe.skipIf(isLiveBackend())('happy path (dry only)', () => {
      // Both output nonces derive from the deposited coin.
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

      it.each([
        { label: 'S1', signer: S1 },
        { label: 'S2', signer: S2 },
        { label: 'S3', signer: S3 },
      ])('executes a send signed by $label alone', async ({ signer }) => {
        await multisig.deposit(makeCoin(COLOR, AMOUNT), SEED);
        const digest = await executeDigest(multisig, 100n);

        expect(
          await multisig.execute(
            TO,
            100n,
            DEADLINE,
            COIN,
            [signer.publicKey],
            [sign(signer, digest)],
          ),
        ).toStrictEqual(EXPECTED_SEND_RESULT);
        expect(await multisig.getNonce()).toEqual(1n);
      });

      it('rejects an approval at its deadline', async () => {
        const NOW = 1_000_000n;
        setBlockTime(multisig, NOW);
        const digest = await executeDigest(multisig, 100n, TO, NOW);

        await expect(
          multisig.execute(
            TO,
            100n,
            NOW,
            COIN,
            [S1.publicKey],
            [sign(S1, digest)],
          ),
        ).rejects.toThrow('NativeShieldedStatelessTreasury: approval expired');
      });
    });

    it('rejects a lone signature from a non-signer', async () => {
      const digest = await executeDigest(multisig, 100n);
      await expect(
        multisig.execute(
          TO,
          100n,
          DEADLINE,
          COIN,
          [OUTSIDER.publicKey],
          [sign(OUTSIDER, digest)],
        ),
      ).rejects.toThrow('Signer: not a signer');
    });

    it('rejects a lone signature over a different digest', async () => {
      const wrongDigest = await executeDigest(multisig, 999n);
      await expect(
        multisig.execute(
          TO,
          100n,
          DEADLINE,
          COIN,
          [S1.publicKey],
          [sign(S1, wrongDigest)],
        ),
      ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
    });

    it('rejects the zero recipient', async () => {
      const digest = await executeDigest(multisig, 100n, ZERO_TO);
      await expect(
        multisig.execute(
          ZERO_TO,
          100n,
          DEADLINE,
          COIN,
          [S1.publicKey],
          [sign(S1, digest)],
        ),
      ).rejects.toThrow('NativeShieldedStatelessTreasury: zero recipient');
    });

    it('rejects an approval signed before a rotation', async () => {
      const held = sign(S1, await executeDigest(multisig, 100n));
      await multisig.rotateEpoch(
        EPOCH_A,
        [S2.publicKey],
        [sign(S2, await rotationDigest(multisig, EPOCH_A))],
      );

      await expect(
        multisig.execute(TO, 100n, DEADLINE, COIN, [S1.publicKey], [held]),
      ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
    });
  });

  describe('rotateEpoch', () => {
    beforeEach(async () => {
      multisig = await freshMultisig();
    });

    it.each([
      { label: 'S1', signer: S1 },
      { label: 'S2', signer: S2 },
      { label: 'S3', signer: S3 },
    ])('rotates signed by $label alone', async ({ signer }) => {
      const digest = await rotationDigest(multisig, EPOCH_A);
      await multisig.rotateEpoch(
        EPOCH_A,
        [signer.publicKey],
        [sign(signer, digest)],
      );

      const state = await multisig.getPublicState();
      expect(state._epoch).toStrictEqual(EPOCH_A);
      expect(state._rotations).toEqual(1n);
      expect(await multisig.getNonce()).toEqual(0n);
    });

    it('rejects a lone signature from a non-signer', async () => {
      const digest = await rotationDigest(multisig, EPOCH_A);
      await expect(
        multisig.rotateEpoch(
          EPOCH_A,
          [OUTSIDER.publicKey],
          [sign(OUTSIDER, digest)],
        ),
      ).rejects.toThrow('Signer: not a signer');
    });
  });
});
