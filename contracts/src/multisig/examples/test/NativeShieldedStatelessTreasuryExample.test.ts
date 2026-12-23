import {
  ecMulGenerator,
  type JubjubPoint,
} from '@midnightntwrk/compact-runtime-v1';
import { createSimulator } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  type Signer,
  sign,
  signerFromLabel,
} from '#test-utils/fixtures/ecdsa.js';
import {
  GENESIS_NATIVE_SHIELDED_TOKEN_COLORS,
  encodeShieldedCoinInfo as makeCoin,
} from '#test-utils/fixtures/nativeShieldedToken.js';
import { shieldedTestKey } from '#test-utils/fixtures/shieldedKey.js';
import {
  contractOwner,
  getQualifiedShieldedCoinInfo,
} from '#test-utils/harness/NativeShieldedTokenTracker.js';
import {
  Contract as Example,
  ledger,
  pureCircuits,
} from '../../../../artifacts/multisig/examples/NativeShieldedStatelessTreasuryExample/contract/index.js';
import { NativeShieldedStatelessTreasury_2To3Simulator } from '../../presets/test/simulators/NativeShieldedStatelessTreasury_2To3Simulator.js';
import {
  executeMsgHash,
  rotateEpochMsgHash,
} from '../../test/EcdsaTestUtils.js';
import {
  EmptyPrivateState,
  emptyWitnesses,
} from '../../test/EmptyWitnesses.js';

const RecipientKind = { ShieldedUser: 0, UnshieldedUser: 1, Contract: 2 };
const INSTANCE_SALT = new Uint8Array(32).fill(0xaa);
const COLOR = GENESIS_NATIVE_SHIELDED_TOKEN_COLORS.nativeShieldedToken1;
const AMOUNT = 1000n;
const THRESHOLD = 2n;
// Year 2096: ahead of the block time on every backend.
const DEADLINE = 4_000_000_000n;
const DEPOSIT_SCALAR = 0x5eed_1234_5678n;
const DEPOSIT_KEY = ecMulGenerator(DEPOSIT_SCALAR);
const SEED = new Uint8Array(32).fill(0x5e);
const NEW_EPOCH = new Uint8Array(32).fill(0xa1);

const S1 = signerFromLabel('v2-example-signer-1');
const S2 = signerFromLabel('v2-example-signer-2');
const S3 = signerFromLabel('v2-example-signer-3');

const commitmentOf = (s: Signer) =>
  NativeShieldedStatelessTreasury_2To3Simulator.calculateSignerId(
    s.publicKey,
    INSTANCE_SALT,
  );
const SIGNER_COMMITMENTS = [
  commitmentOf(S1),
  commitmentOf(S2),
  commitmentOf(S3),
];

const makeRecipient = (address: Uint8Array) => ({
  kind: RecipientKind.ShieldedUser,
  address,
});

type ExampleArgs = readonly [Uint8Array, Uint8Array[], JubjubPoint];

const ExampleSimulator = createSimulator<
  EmptyPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof emptyWitnesses>,
  Example<EmptyPrivateState>,
  ExampleArgs
>({
  contractFactory: (witnesses) => new Example<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => EmptyPrivateState,
  contractArgs: (instanceSalt, signerCommitments, depositKey) => [
    instanceSalt,
    signerCommitments,
    depositKey,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => emptyWitnesses(),
  artifactName: 'NativeShieldedStatelessTreasuryExample',
});

const addressOf = (e: InstanceType<typeof ExampleSimulator>) =>
  Uint8Array.from(Buffer.from(e.contractAddress, 'hex'));

describe('NativeShieldedStatelessTreasuryExample', () => {
  let example: InstanceType<typeof ExampleSimulator>;

  beforeEach(async () => {
    example = await ExampleSimulator.create(
      [INSTANCE_SALT, SIGNER_COMMITMENTS, DEPOSIT_KEY],
      {},
    );
  });

  describe('the registry execute reads', () => {
    it('is the one the constructor configured', async () => {
      expect(await example.circuits.impure.getSignerCount()).toEqual(3n);
      expect(await example.circuits.impure.getThreshold()).toEqual(THRESHOLD);
    });

    it('recognizes every registered signer', async () => {
      for (const commitment of SIGNER_COMMITMENTS) {
        expect(await example.circuits.impure.isSigner(commitment)).toBe(true);
      }
    });
  });

  describe('_calculateSignerId', () => {
    it('returns the commitment the constructor registered', async () => {
      for (const signer of [S1, S2, S3]) {
        const signerCommitment = await example.circuits.pure._calculateSignerId(
          signer.publicKey,
          INSTANCE_SALT,
        );
        expect(signerCommitment).toStrictEqual(commitmentOf(signer));
        expect(await example.circuits.impure.isSigner(signerCommitment)).toBe(
          true,
        );
      }
    });

    it('returns a different commitment under another salt', async () => {
      const signerCommitment = await example.circuits.pure._calculateSignerId(
        S1.publicKey,
        new Uint8Array(32).fill(0xcc),
      );
      expect(signerCommitment).not.toStrictEqual(commitmentOf(S1));
      expect(await example.circuits.impure.isSigner(signerCommitment)).toBe(
        false,
      );
    });
  });

  describe('execute', () => {
    it('spends a deposited coin, recovered from its entry, with two registered signers', async () => {
      const c = example.circuits.impure;
      const deposited = makeCoin(COLOR, AMOUNT);
      await c.deposit(deposited, SEED);

      const [entry] = [...(await example.getPublicState())._deposits];
      const recovered = pureCircuits.readDeposit(entry, DEPOSIT_SCALAR);
      expect(recovered).toStrictEqual(deposited);

      // `.left` is the bare coin public key; `Recipient` wants its 32 bytes.
      const to = makeRecipient(shieldedTestKey().left.bytes);
      const coin = await getQualifiedShieldedCoinInfo(
        contractOwner(example),
        recovered,
      );
      const digest = executeMsgHash({
        contractAddress: addressOf(example),
        instanceSalt: INSTANCE_SALT,
        nonce: await c.getNonce(),
        deadline: DEADLINE,
        to,
        coinColor: coin.color,
        amount: 100n,
      });

      await c.execute(
        to,
        100n,
        DEADLINE,
        coin,
        [S1.publicKey, S2.publicKey],
        [sign(S1, digest), sign(S2, digest)],
      );

      expect(await c.getNonce()).toEqual(1n);
    });
  });

  describe('rotateEpoch', () => {
    const rotate = async (newEpoch: Uint8Array) => {
      const state = await example.getPublicState();
      const digest = rotateEpochMsgHash({
        contractAddress: addressOf(example),
        instanceSalt: INSTANCE_SALT,
        rotation: state._rotations,
        epoch: state._epoch,
        newEpoch,
      });
      await example.circuits.impure.rotateEpoch(
        newEpoch,
        [S1.publicKey, S2.publicKey],
        [sign(S1, digest), sign(S2, digest)],
      );
    };

    it('sets the epoch and counts the rotation with two registered signers', async () => {
      await rotate(NEW_EPOCH);

      const state = await example.getPublicState();
      expect(state._epoch).toStrictEqual(NEW_EPOCH);
      expect(state._rotations).toEqual(1n);
    });

    it('rejects an execute approval signed before the rotation', async () => {
      const c = example.circuits.impure;
      const to = makeRecipient(shieldedTestKey().left.bytes);
      const coin = { ...makeCoin(COLOR, AMOUNT), mt_index: 0n };
      const digest = executeMsgHash({
        contractAddress: addressOf(example),
        instanceSalt: INSTANCE_SALT,
        nonce: await c.getNonce(),
        deadline: DEADLINE,
        to,
        coinColor: coin.color,
        amount: 100n,
      });
      await rotate(NEW_EPOCH);

      await expect(
        c.execute(
          to,
          100n,
          DEADLINE,
          coin,
          [S1.publicKey, S2.publicKey],
          [sign(S1, digest), sign(S2, digest)],
        ),
      ).rejects.toThrow('Secp256k1EcdsaMultisig: invalid signature');
      expect(await c.getNonce()).toEqual(0n);
    });
  });
});
