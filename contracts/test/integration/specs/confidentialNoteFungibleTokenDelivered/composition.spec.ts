import {
  ecMulGenerator,
  type JubjubPoint,
  type MerkleTreePathEntry,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { pureCircuits as composed } from '../../../../artifacts/integration/ConfidentialNoteFungibleTokenDelivered/contract/index.js';
import { freshSeed } from '../../../../src/token/test/ConfidentialNoteFungibleTokenTestUtils.js';
import {
  ConfidentialNoteFungibleTokenDeliveredSimulator,
  INSTANCE_SALT,
  type Note,
} from '../../fixtures/confidentialNoteFungibleTokenDelivered.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Deterministic 32 bytes from a label. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const U128 = 1n << 128n;

// Recipient scalars and the keys they derive, `encPk = g^ek`.
const EK_ALICE = 111222333444555n;
const EK_BOB = 999888777666555n;
const ENC_ALICE = ecMulGenerator(EK_ALICE);
const ENC_BOB = ecMulGenerator(EK_BOB);

const FIXED_SEED = bytes32('FIXED-DELIVERY-SEED');

// ---------------------------------------------------------------------------
// Composed with the core
// ---------------------------------------------------------------------------

/**
 * The composed mock returns nothing from its circuits: every spec below learns
 * what was created the way a wallet does, by opening `Delivery__deliveries`
 * and keeping the pairs whose commitment is a leaf.
 */
describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenDelivery: composed with the core',
  () => {
    const ALICE_SK = bytes32('ALICE');
    const BOB_SK = bytes32('BOB');
    const ALICE = composed.derivePk(ALICE_SK, INSTANCE_SALT);
    const BOB = composed.derivePk(BOB_SK, INSTANCE_SALT);
    const CTOR_VALUE = 1000n;

    type Found = Note & { spent: boolean };

    let delivered: ConfidentialNoteFungibleTokenDeliveredSimulator;

    /** The wallet filter: opens under `ek`, keeps what is committed to `pk`. */
    const scan = async (ek: bigint, pk: bigint): Promise<Found[]> => {
      const state = await delivered.getPublicState();
      const found: Found[] = [];
      for (const entry of state.Delivery__deliveries) {
        const { value, nonce } = composed.read(entry, ek);
        if (value >= U128) continue;
        const note = { value, nonce };
        const leaf = composed.commitOf(note, pk);
        if (state.Core__commitments.findPathForLeaf(leaf) === undefined)
          continue;
        found.push({
          ...note,
          spent: state.Core__nullifiers.member(composed.nullifierOf(note)),
        });
      }
      return found;
    };

    const values = (found: Found[]): [bigint, boolean][] =>
      found.map((note) => [note.value, note.spent]);

    /** The newest unspent note in a scan. */
    const unspent = (found: Found[]): Note => {
      const note = found.find((candidate) => !candidate.spent);
      if (note === undefined) {
        throw new Error('scan found no unspent note');
      }
      return { value: note.value, nonce: note.nonce };
    };

    /** The seed every core and delivery draw takes: fresh unless a spec fixes it. */
    let seed: () => Uint8Array;

    const deploy = () =>
      ConfidentialNoteFungibleTokenDeliveredSimulator.create(
        INSTANCE_SALT,
        ALICE,
        ENC_ALICE,
        CTOR_VALUE,
        seed(),
        seed(),
      );

    const mint = (
      recipientPk: bigint,
      recipientEncPk: JubjubPoint,
      value: bigint,
    ) => delivered.mint(recipientPk, recipientEncPk, value, seed(), seed());

    /** The path of `note` under the spender's own key, as its wallet reads it. */
    const pathAs = (sk: Uint8Array, note: Note) =>
      delivered.pathOf(note, composed.derivePk(sk, INSTANCE_SALT));

    const transferAs = async (
      sk: Uint8Array,
      note: Note,
      recipientPk: bigint,
      recipientEncPk: JubjubPoint,
      senderEncPk: JubjubPoint,
      value: bigint,
    ) =>
      delivered.transfer(
        recipientPk,
        recipientEncPk,
        senderEncPk,
        value,
        note,
        await pathAs(sk, note),
        sk,
        seed(),
        seed(),
        seed(),
      );

    const burnAs = async (
      sk: Uint8Array,
      note: Note,
      senderEncPk: JubjubPoint,
      value: bigint,
      path?: MerkleTreePathEntry[],
    ) =>
      delivered.burn(
        senderEncPk,
        value,
        note,
        path ?? (await pathAs(sk, note)),
        sk,
        seed(),
        seed(),
      );

    const deliveries = async (): Promise<bigint> =>
      (await delivered.getPublicState()).Delivery__deliveries.length();

    /** A deployment whose every draw, the constructor's included, takes one fixed seed. */
    const deployReusingSeed = () => {
      seed = () => FIXED_SEED;
      return deploy();
    };

    beforeEach(async () => {
      seed = freshSeed;
      delivered = await deploy();
    });

    it('should deliver the constructor note to its owner alone', async () => {
      expect(await deliveries()).toBe(1n);
      expect(values(await scan(EK_ALICE, ALICE))).toStrictEqual([
        [CTOR_VALUE, false],
      ]);
      expect(await scan(EK_BOB, BOB)).toStrictEqual([]);
    });

    it('should deliver the output to the recipient and the change to the sender', async () => {
      await transferAs(
        ALICE_SK,
        unspent(await scan(EK_ALICE, ALICE)),
        BOB,
        ENC_BOB,
        ENC_ALICE,
        300n,
      );

      expect(await deliveries()).toBe(3n);
      expect(values(await scan(EK_ALICE, ALICE))).toStrictEqual([
        [700n, false],
        [CTOR_VALUE, true],
      ]);
      expect(values(await scan(EK_BOB, BOB))).toStrictEqual([[300n, false]]);
    });

    it('should deliver a zero change note when the whole note is sent', async () => {
      await transferAs(
        ALICE_SK,
        unspent(await scan(EK_ALICE, ALICE)),
        BOB,
        ENC_BOB,
        ENC_ALICE,
        CTOR_VALUE,
      );

      expect(await deliveries()).toBe(3n);
      expect(values(await scan(EK_ALICE, ALICE))).toStrictEqual([
        [0n, false],
        [CTOR_VALUE, true],
      ]);
    });

    it('should deliver a zero change note when the whole note is burned', async () => {
      await burnAs(
        ALICE_SK,
        unspent(await scan(EK_ALICE, ALICE)),
        ENC_ALICE,
        CTOR_VALUE,
      );

      expect(await deliveries()).toBe(2n);
      expect(values(await scan(EK_ALICE, ALICE))).toStrictEqual([
        [0n, false],
        [CTOR_VALUE, true],
      ]);
    });

    it('should let the recipient spend the note it scanned', async () => {
      await transferAs(
        ALICE_SK,
        unspent(await scan(EK_ALICE, ALICE)),
        BOB,
        ENC_BOB,
        ENC_ALICE,
        300n,
      );

      await burnAs(BOB_SK, unspent(await scan(EK_BOB, BOB)), ENC_BOB, 300n);

      expect(values(await scan(EK_BOB, BOB))).toStrictEqual([
        [0n, false],
        [300n, true],
      ]);
    });

    it('should add one entry per output', async () => {
      await mint(BOB, ENC_BOB, 10n);
      expect(await deliveries()).toBe(2n);

      await transferAs(
        ALICE_SK,
        unspent(await scan(EK_ALICE, ALICE)),
        BOB,
        ENC_BOB,
        ENC_ALICE,
        300n,
      );
      expect(await deliveries()).toBe(4n);

      await burnAs(BOB_SK, unspent(await scan(EK_BOB, BOB)), ENC_BOB, 300n);
      expect(await deliveries()).toBe(5n);
    });

    it('should deliver both outputs of a self-transfer to the sender', async () => {
      await transferAs(
        ALICE_SK,
        unspent(await scan(EK_ALICE, ALICE)),
        ALICE,
        ENC_ALICE,
        ENC_ALICE,
        300n,
      );

      expect(await deliveries()).toBe(3n);
      expect(values(await scan(EK_ALICE, ALICE))).toStrictEqual([
        [700n, false],
        [300n, false],
        [CTOR_VALUE, true],
      ]);
      expect(await scan(EK_BOB, BOB)).toStrictEqual([]);

      const [, out] = await scan(EK_ALICE, ALICE);
      await burnAs(
        ALICE_SK,
        { value: out.value, nonce: out.nonce },
        ENC_ALICE,
        300n,
      );

      expect(values(await scan(EK_ALICE, ALICE))).toStrictEqual([
        [0n, false],
        [700n, false],
        [300n, true],
        [CTOR_VALUE, true],
      ]);
    });

    // The output nonces bind the mint recipient or the spent nonce, so a reused
    // seed still gives every entry its own ephemeral.
    it('should keep every ephemeral distinct under a reused seed', async () => {
      delivered = await deployReusingSeed();
      await transferAs(
        ALICE_SK,
        unspent(await scan(EK_ALICE, ALICE)),
        BOB,
        ENC_BOB,
        ENC_ALICE,
        300n,
      );
      await transferAs(
        ALICE_SK,
        unspent(await scan(EK_ALICE, ALICE)),
        BOB,
        ENC_BOB,
        ENC_ALICE,
        200n,
      );

      const feed = [...(await delivered.getPublicState()).Delivery__deliveries];
      const ephemerals = new Set(
        feed.map(({ ephemeralPk }) => `${ephemeralPk.x}:${ephemeralPk.y}`),
      );
      expect(feed).toHaveLength(5);
      expect(ephemerals.size).toBe(5);
      expect(values(await scan(EK_ALICE, ALICE))).toStrictEqual([
        [500n, false],
        [700n, true],
        [CTOR_VALUE, true],
      ]);
      expect(values(await scan(EK_BOB, BOB))).toStrictEqual([
        [200n, false],
        [300n, false],
      ]);
    });

    // The core refuses the repeated nonce before anything is written, so two
    // committed notes never share a pad.
    it('should not pad a second note when a reused seed repeats a mint', async () => {
      delivered = await deployReusingSeed();
      await mint(BOB, ENC_BOB, 10n);

      await expectRejection(
        mint(BOB, ENC_BOB, 20n),
        'ConfidentialNoteFungibleToken: nonce already issued',
      );
      expect(await deliveries()).toBe(2n);
      expect(values(await scan(EK_BOB, BOB))).toStrictEqual([[10n, false]]);
    });

    // The pairing of `pk` and `encPk` is the composer's. A note committed to one
    // identity and encrypted to another's key is lost to both, and the key
    // holder who opens it still cannot spend it.
    it('should make a note sent to the wrong key undiscoverable, not stealable', async () => {
      await mint(ALICE, ENC_BOB, 50n);
      const state = await delivered.getPublicState();
      const [entry] = [...state.Delivery__deliveries];
      const { value, nonce } = composed.read(entry, EK_BOB);
      const note = { value, nonce };

      expect(value).toBe(50n);
      expect(
        state.Core__commitments.findPathForLeaf(composed.commitOf(note, ALICE)),
      ).toBeDefined();
      expect(
        state.Core__commitments.findPathForLeaf(composed.commitOf(note, BOB)),
      ).toBeUndefined();
      expect(await scan(EK_BOB, BOB)).toStrictEqual([]);
      expect(values(await scan(EK_ALICE, ALICE))).toStrictEqual([
        [CTOR_VALUE, false],
      ]);

      await expectRejection(
        burnAs(BOB_SK, note, ENC_BOB, 50n),
        'commitment not found in tree',
      );
    });

    // The path is the leaf's real one, so the refusal is the circuit's own root
    // check.
    it('should not let the key holder spend a wrong-key note even with its real leaf path', async () => {
      await mint(ALICE, ENC_BOB, 50n);
      const state = await delivered.getPublicState();
      const [entry] = [...state.Delivery__deliveries];
      const { value, nonce } = composed.read(entry, EK_BOB);
      const note = { value, nonce };

      const leafPath = await delivered.pathOf(note, ALICE);
      await expectRejection(
        burnAs(BOB_SK, note, ENC_BOB, 50n, leafPath),
        'ConfidentialNoteFungibleToken: input root not recognized',
      );
    });
  },
);
