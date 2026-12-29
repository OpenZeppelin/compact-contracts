/**
 * Concurrency claims for the NativeShieldedStatelessTreasury preset.
 *
 * Every case builds two calls against one snapshot, lands the first, then
 * applies the second. See `#test-utils/concurrency/types.ts` for why that
 * reproduces a real block conflict deterministically.
 *
 * `execute` pins `_nonce`, `_rotations` and `_epoch`; `rotateEpoch` pins
 * `_rotations` and `_epoch`; `deposit` pins nothing that moves. A dry
 * verdict covers contract state only, so the coins themselves are outside
 * what these cases observe.
 */

import {
  type ChargedState,
  ecMulGenerator,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { createConcurrencyHarness } from '#test-utils/concurrency/backend.js';
import {
  createParties,
  labelledSecret,
} from '#test-utils/concurrency/parties.js';
import { race } from '#test-utils/concurrency/race.js';
import type {
  Call,
  ConcurrencyHarness,
} from '#test-utils/concurrency/types.js';
import { sign, signerFromLabel } from '#test-utils/fixtures/ecdsa.js';
import { encodeShieldedCoinInfo } from '#test-utils/fixtures/nativeShieldedToken.js';
import {
  ledger,
  Contract as MockTreasury,
  pureCircuits,
} from '../../../../artifacts/multisig/presets/test/mocks/MockNativeShieldedStatelessTreasury_2To3/contract/index.js';
import {
  executeMsgHash,
  rotateEpochMsgHash,
} from '../../test/EcdsaTestUtils.js';
import {
  EmptyPrivateState,
  emptyWitnesses,
} from '../../test/EmptyWitnesses.js';

// Anyone deposits; the signers approve. Neither has witnesses, so they differ
// by name only.
const DEPOSITOR = 'depositor';
const SIGNERS = 'signers';

const INSTANCE_SALT = new Uint8Array(32).fill(0xaa);
const COLOR = new Uint8Array(32).fill(1);
const AMOUNT = 1_000n;
const DEADLINE = 4_000_000_000n;
const DEPOSIT_KEY = ecMulGenerator(0x5eed_1234_5678n);
const EPOCH_A = new Uint8Array(32).fill(0xa1);
const EPOCH_B = new Uint8Array(32).fill(0xb2);
const TO = { kind: 0, address: new Uint8Array(32).fill(7) };

// Non-zero, so change routed to the zero `dummyContractAddress()` default
// fails the recipient check.
const TREASURY_ADDRESS = '7a'.repeat(32);
const TREASURY_BYTES = Uint8Array.from(Buffer.from(TREASURY_ADDRESS, 'hex'));

const S1 = signerFromLabel('v2-signer-1');
const S2 = signerFromLabel('v2-signer-2');
const S3 = signerFromLabel('v2-signer-3');
const SIGNER_COMMITMENTS = [S1, S2, S3].map((s) =>
  pureCircuits._calculateSignerId(s.publicKey, INSTANCE_SALT),
);

/** The runtime's rejection of a pinned read whose value moved underneath it. */
const PINNED_READ_DIVERGED = /mismatch between expected .* and actual .* read/;

const createHarness = async (): Promise<ConcurrencyHarness> => {
  const { contracts } = createParties<
    EmptyPrivateState,
    MockTreasury<EmptyPrivateState>
  >([DEPOSITOR, SIGNERS], {
    wallet: () => EmptyPrivateState,
    contract: () => new MockTreasury(emptyWitnesses()),
  });
  return createConcurrencyHarness<EmptyPrivateState>({
    contracts,
    privateState: EmptyPrivateState,
    contractAddress: TREASURY_ADDRESS,
    constructorArgs: [INSTANCE_SALT, SIGNER_COMMITMENTS, DEPOSIT_KEY, true],
  });
};

const view = async (harness: ConcurrencyHarness) =>
  ledger((await harness.snapshot()) as ChargedState);

const deposit = (label: string): Call => ({
  actor: DEPOSITOR,
  circuitId: 'deposit',
  args: [
    encodeShieldedCoinInfo(COLOR, AMOUNT, labelledSecret(`coin ${label}`)),
    labelledSecret(`seed ${label}`),
  ],
});

/** An `execute` of `amount` approved at the harness's current state. */
const execute = async (
  harness: ConcurrencyHarness,
  amount: bigint,
): Promise<Call> => {
  const state = await view(harness);
  const digest = executeMsgHash({
    contractAddress: TREASURY_BYTES,
    instanceSalt: INSTANCE_SALT,
    nonce: state._nonce,
    rotation: state._rotations,
    epoch: state._epoch,
    deadline: DEADLINE,
    to: TO,
    coinColor: COLOR,
    amount,
  });
  const coin = {
    nonce: labelledSecret(`spent ${amount}`),
    color: COLOR,
    value: AMOUNT,
    mt_index: 0n,
  };
  return {
    actor: SIGNERS,
    circuitId: 'execute',
    args: [
      TO,
      amount,
      DEADLINE,
      coin,
      [S1.publicKey, S2.publicKey],
      [sign(S1, digest), sign(S2, digest)],
    ],
  };
};

/** A `rotateEpoch` to `newEpoch` approved at the harness's current state. */
const rotateEpoch = async (
  harness: ConcurrencyHarness,
  newEpoch: Uint8Array,
): Promise<Call> => {
  const state = await view(harness);
  const digest = rotateEpochMsgHash({
    contractAddress: TREASURY_BYTES,
    instanceSalt: INSTANCE_SALT,
    rotation: state._rotations,
    epoch: state._epoch,
    newEpoch,
  });
  return {
    actor: SIGNERS,
    circuitId: 'rotateEpoch',
    args: [
      newEpoch,
      [S1.publicKey, S3.publicKey],
      [sign(S1, digest), sign(S3, digest)],
    ],
  };
};

// The dry harness is the only backend; see test-utils/concurrency/backend.ts.
describe.skipIf(isLiveBackend())(
  'NativeShieldedStatelessTreasury: concurrency',
  () => {
    let harness: ConcurrencyHarness;

    beforeEach(async () => {
      harness = await createHarness();
    });

    describe('a pending rotateEpoch', () => {
      it('lands after an execute', async () => {
        const verdict = await race(
          harness,
          await execute(harness, 100n),
          await rotateEpoch(harness, EPOCH_A),
        );

        expect(verdict.outcome).toBe('both-landed');
        const state = await view(harness);
        expect(state._nonce).toBe(1n);
        expect(state._rotations).toBe(1n);
        expect(state._epoch).toStrictEqual(EPOCH_A);
      });

      it('is rejected by another rotateEpoch', async () => {
        const verdict = await race(
          harness,
          await rotateEpoch(harness, EPOCH_A),
          await rotateEpoch(harness, EPOCH_B),
        );

        expect(verdict.outcome).toBe('second-rejected');
        if (verdict.outcome === 'second-rejected') {
          expect(verdict.reason).toMatch(PINNED_READ_DIVERGED);
        }
        const state = await view(harness);
        expect(state._rotations).toBe(1n);
        expect(state._epoch).toStrictEqual(EPOCH_A);
      });

      it('lands after a deposit', async () => {
        const verdict = await race(
          harness,
          deposit('first'),
          await rotateEpoch(harness, EPOCH_A),
        );

        expect(verdict.outcome).toBe('both-landed');
      });
    });

    describe('a pending execute', () => {
      it('is rejected by a rotateEpoch', async () => {
        const verdict = await race(
          harness,
          await rotateEpoch(harness, EPOCH_A),
          await execute(harness, 100n),
        );

        expect(verdict.outcome).toBe('second-rejected');
        if (verdict.outcome === 'second-rejected') {
          expect(verdict.reason).toMatch(PINNED_READ_DIVERGED);
        }
        expect((await view(harness))._nonce).toBe(0n);
      });

      it('is rejected by another execute', async () => {
        const verdict = await race(
          harness,
          await execute(harness, 100n),
          await execute(harness, 200n),
        );

        expect(verdict.outcome).toBe('second-rejected');
        if (verdict.outcome === 'second-rejected') {
          expect(verdict.reason).toMatch(PINNED_READ_DIVERGED);
        }
        expect((await view(harness))._nonce).toBe(1n);
      });

      it('lands after a deposit', async () => {
        const verdict = await race(
          harness,
          deposit('first'),
          await execute(harness, 100n),
        );

        expect(verdict.outcome).toBe('both-landed');
      });
    });

    describe('a pending deposit', () => {
      it('lands after another deposit', async () => {
        const verdict = await race(
          harness,
          deposit('first'),
          deposit('second'),
        );

        expect(verdict.outcome).toBe('both-landed');
        expect((await view(harness))._deposits.length()).toBe(2n);
      });

      it('lands after an execute', async () => {
        const verdict = await race(
          harness,
          await execute(harness, 100n),
          deposit('late'),
        );

        expect(verdict.outcome).toBe('both-landed');
        expect((await view(harness))._deposits.length()).toBe(1n);
      });

      it('lands after a rotateEpoch', async () => {
        const verdict = await race(
          harness,
          await rotateEpoch(harness, EPOCH_A),
          deposit('late'),
        );

        expect(verdict.outcome).toBe('both-landed');
        expect((await view(harness))._deposits.length()).toBe(1n);
      });
    });
  },
);
