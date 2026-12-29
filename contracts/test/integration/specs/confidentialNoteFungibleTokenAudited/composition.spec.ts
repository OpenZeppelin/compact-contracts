import { randomBytes } from 'node:crypto';
import {
  ecMulGenerator,
  type JubjubPoint,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { pureCircuits as composed } from '../../../../artifacts/integration/ConfidentialNoteFungibleTokenAudited/contract/index.js';
import { NOTE_SALT } from '../../../../src/token/presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';
import {
  ConfidentialNoteFungibleTokenAuditedSimulator,
  type Identifier,
  type Note,
  ownerOf,
  type RecoveredRecord,
} from '../../fixtures/confidentialNoteFungibleTokenAudited.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Deterministic 32 bytes from a label; also Compact's `pad(32, label)`. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const U128 = 1n << 128n;
const U248 = 1n << 248n;

const ZERO = new Uint8Array(32);

const AUDIT_SCALAR = 111222333444555n;
const OTHER_SCALAR = 999888777666555n;
const THIRD_SCALAR = 123123123123123n;
const AUDIT_KEY = ecMulGenerator(AUDIT_SCALAR);
const OTHER_KEY = ecMulGenerator(OTHER_SCALAR);
const THIRD_KEY = ecMulGenerator(THIRD_SCALAR);

const keyArm = (bytes: Uint8Array): Identifier => ({
  is_left: true,
  left: bytes,
  right: { bytes: ZERO },
});

const contractArm = (bytes: Uint8Array): Identifier => ({
  is_left: false,
  left: ZERO,
  right: { bytes },
});

/** A fresh seed per seed argument, as a wallet would draw. */
const freshSeed = (): Uint8Array => new Uint8Array(randomBytes(32));

const ERR = {
  unknownAuditor: 'ConfidentialNoteFungibleTokenAudit: unknown auditor',
  nonCanonicalOwner: 'ConfidentialNoteFungibleTokenAudit: non-canonical owner',
} as const;

/** The auditor's range filter: a record opened under the wrong scalar fails it. */
const passesFilter = (r: RecoveredRecord): boolean =>
  r.value < U128 && r.ownerLo < U128 && r.ownerHi < U128;

// ---------------------------------------------------------------------------
// Composed with the core
// ---------------------------------------------------------------------------

/**
 * The auditor's view: every record in its list opened under its scalar,
 * filtered on range, with its owner rebuilt and its leaf looked up in the
 * core's tree.
 */
describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAudit: composed with the core',
  () => {
    const ALICE_SK = bytes32('ALICE');
    const BOB_SK = bytes32('BOB');
    const RECOVERY_SK = bytes32('RECOVERY');
    const ALICE = composed.deriveIdentifier(NOTE_SALT, ALICE_SK);
    const BOB = composed.deriveIdentifier(NOTE_SALT, BOB_SK);
    const RECOVERY = composed.deriveIdentifier(NOTE_SALT, RECOVERY_SK);

    type Found = Note & {
      owner: Identifier;
      committed: boolean;
      spent: boolean;
    };

    let audited: ConfidentialNoteFungibleTokenAuditedSimulator;

    /**
     * Every record in the list of `key`, newest first, as its auditor reads it:
     * the owner is the key arm of the record's bytes, or the contract arm when
     * only that one commits the note.
     */
    const scan = async (
      key: JubjubPoint = AUDIT_KEY,
      scalar: bigint = AUDIT_SCALAR,
    ): Promise<Found[]> => {
      const state = await audited.getPublicState();
      const isLeaf = (note: Note, owner: Identifier): boolean =>
        state.Core__commitments.findPathForLeaf(
          composed.commitOf(note, owner),
        ) !== undefined;
      return (await audited.trailOf(key)).map((record) => {
        const r = composed.read(record, scalar);
        expect(passesFilter(r)).toBe(true);
        const asKey = ownerOf(r.ownerLo, r.ownerHi);
        const note = { value: r.value, nonce: r.nonce };
        const committed = [asKey, contractArm(asKey.left)].filter((owner) =>
          isLeaf(note, owner),
        );
        expect(committed.length).toBeLessThanOrEqual(1);
        return {
          ...note,
          owner: committed[0] ?? asKey,
          committed: committed.length === 1,
          spent: state.Core__nullifiers.member(composed.nullifierOf(note)),
        };
      });
    };

    const cells = async () => {
      const state = await audited.getPublicState();
      return {
        leaves: state.Core__commitments.firstFree(),
        nullifiers: state.Core__nullifiers.size(),
        issuedNonces: state.Core__issuedNonces.size(),
        auditors: state.Audit__auditTrails.size(),
        records: BigInt((await audited.trailOf(AUDIT_KEY)).length),
      };
    };

    const transferAs = async (
      sk: Uint8Array,
      owner: Identifier,
      recipient: Identifier,
      value: bigint,
      note: Note,
      auditKey: JubjubPoint = AUDIT_KEY,
    ): Promise<[Note, Note]> =>
      audited.transfer(
        recipient,
        value,
        note,
        await audited.pathOf(note, owner),
        auditKey,
        sk,
        freshSeed(),
        freshSeed(),
        freshSeed(),
      );

    const burnAs = async (
      sk: Uint8Array,
      owner: Identifier,
      value: bigint,
      note: Note,
      auditKey: JubjubPoint = AUDIT_KEY,
    ): Promise<Note> =>
      audited.burn(
        value,
        note,
        await audited.pathOf(note, owner),
        auditKey,
        sk,
        freshSeed(),
        freshSeed(),
      );

    const seize = async (
      target: Identifier,
      note: Note,
      auditKey: JubjubPoint = AUDIT_KEY,
    ): Promise<Note> =>
      audited.seize(
        target,
        RECOVERY,
        note,
        await audited.pathOf(note, target),
        auditKey,
        freshSeed(),
      );

    beforeEach(async () => {
      audited = await ConfidentialNoteFungibleTokenAuditedSimulator.create({
        auditKey: AUDIT_KEY,
      });
    });

    it('should register the constructor key with an empty list', async () => {
      const state = await audited.getPublicState();

      expect(state.Audit__auditTrails.size()).toBe(1n);
      expect(state.Audit__auditTrails.member(AUDIT_KEY)).toBe(true);
      expect(await audited.trailOf(AUDIT_KEY)).toStrictEqual([]);
    });

    it('should record every leaf of a mint, a transfer, a full burn and a seize', async () => {
      const minted = await audited.mint(
        ALICE,
        100n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const [out, change] = await transferAs(ALICE_SK, ALICE, BOB, 30n, minted);
      const burnChange = await burnAs(BOB_SK, BOB, 30n, out);
      const seized = await seize(ALICE, change);

      const found = await scan();
      const leaves = found.map(({ value, nonce, owner }) =>
        Buffer.from(composed.commitOf({ value, nonce }, owner)).toString('hex'),
      );
      expect((await cells()).leaves).toBe(5n);
      expect(found).toHaveLength(5);
      expect(found.every(({ committed }) => committed)).toBe(true);
      expect(new Set(leaves).size).toBe(5);
      expect(
        found.map(({ value, nonce, owner }) => [value, nonce, owner]),
      ).toStrictEqual([
        [seized.value, seized.nonce, RECOVERY],
        [0n, burnChange.nonce, BOB],
        [change.value, change.nonce, ALICE],
        [out.value, out.nonce, BOB],
        [minted.value, minted.nonce, ALICE],
      ]);
    });

    it.each([
      { circuit: 'mint', added: 1n, count: 'one record' },
      { circuit: 'transfer', added: 2n, count: 'two records' },
      {
        circuit: 'transfer of the whole note',
        added: 2n,
        count: 'two records',
      },
      { circuit: 'burn', added: 1n, count: 'one record' },
      { circuit: 'burn of the whole note', added: 1n, count: 'one record' },
      { circuit: 'seize', added: 1n, count: 'one record' },
    ])('should add $count per $circuit', async ({ circuit, added }) => {
      const note = await audited.mint(
        ALICE,
        100n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const before = (await cells()).records;

      switch (circuit) {
        case 'mint':
          await audited.mint(BOB, 5n, AUDIT_KEY, freshSeed(), freshSeed());
          break;
        case 'transfer':
          await transferAs(ALICE_SK, ALICE, BOB, 30n, note);
          break;
        case 'transfer of the whole note':
          await transferAs(ALICE_SK, ALICE, BOB, 100n, note);
          break;
        case 'burn':
          await burnAs(ALICE_SK, ALICE, 30n, note);
          break;
        case 'burn of the whole note':
          await burnAs(ALICE_SK, ALICE, 100n, note);
          break;
        case 'seize':
          await seize(ALICE, note);
          break;
      }

      expect((await cells()).records - before).toBe(added);
    });

    it('should record the recipient, then the spender for the change, of a transfer', async () => {
      const note = await audited.mint(
        ALICE,
        100n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const [out, change] = await transferAs(ALICE_SK, ALICE, BOB, 100n, note);
      const [changeRecord, outRecord] = await scan();

      expect(changeRecord).toMatchObject({
        ...change,
        owner: ALICE,
        value: 0n,
      });
      expect(outRecord).toMatchObject({ ...out, owner: BOB });
    });

    it('should move the seized value to the recovery key and let its holder spend it', async () => {
      const note = await audited.mint(
        ALICE,
        100n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const seized = await seize(ALICE, note);
      const state = await audited.getPublicState();

      expect(seized.value).toBe(note.value);
      expect(state.Core__nullifiers.member(composed.nullifierOf(note))).toBe(
        true,
      );
      const [record] = await scan();
      expect(record).toMatchObject({ ...seized, owner: RECOVERY });

      const change = await burnAs(RECOVERY_SK, RECOVERY, 40n, seized);
      expect(change.value).toBe(60n);
    });

    it('should not let the target spend a seized note', async () => {
      const note = await audited.mint(
        ALICE,
        100n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const path = await audited.pathOf(note, ALICE);
      await seize(ALICE, note);

      await expectRejection(
        audited.burn(
          10n,
          note,
          path,
          AUDIT_KEY,
          ALICE_SK,
          freshSeed(),
          freshSeed(),
        ),
        'ConfidentialNoteFungibleToken: note already spent',
      );
    });

    // The auditor holds no wallet: the note, its owner and its path all come
    // from its list and the public tree.
    it('should let the key holder find spent status and seize a note from the records alone', async () => {
      const note = await audited.mint(
        ALICE,
        100n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      await transferAs(ALICE_SK, ALICE, BOB, 30n, note);

      const found = await scan();
      expect(found.map(({ value, spent }) => [value, spent])).toStrictEqual([
        [70n, false],
        [30n, false],
        [100n, true],
      ]);

      const [, toBob] = found;
      const target = { value: toBob.value, nonce: toBob.nonce };
      const leaf = (
        await audited.getPublicState()
      ).Core__commitments.findPathForLeaf(
        composed.commitOf(target, toBob.owner),
      );
      if (leaf === undefined) throw new Error('test setup: leaf not found');
      const seized = await audited.seize(
        toBob.owner,
        RECOVERY,
        target,
        leaf.path,
        AUDIT_KEY,
        freshSeed(),
      );

      expect(seized.value).toBe(30n);
      expect((await scan())[2].spent).toBe(true);
    });

    // A note the hook cannot record must not exist: the core's writes revert
    // with the failed `_record`.
    const NON_CANONICAL: Identifier = {
      is_left: true,
      left: bytes32('BOB-KEY'),
      right: { bytes: bytes32('CONTRACT') },
    };

    it('should create nothing when a mint names a non-canonical key arm', async () => {
      const before = await cells();

      await expectRejection(
        audited.mint(NON_CANONICAL, 10n, AUDIT_KEY, freshSeed(), freshSeed()),
        ERR.nonCanonicalOwner,
      );
      expect(await cells()).toStrictEqual(before);
    });

    it('should spend nothing when a transfer names a non-canonical key arm', async () => {
      const note = await audited.mint(
        ALICE,
        100n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const before = await cells();

      await expectRejection(
        transferAs(ALICE_SK, ALICE, NON_CANONICAL, 30n, note),
        ERR.nonCanonicalOwner,
      );
      expect(await cells()).toStrictEqual(before);
    });

    // Alice's key bytes as an address: the record alone cannot tell the arms
    // apart, the tree can.
    it('should record a mint, a transfer and a seize to a contract arm under its contract arm', async () => {
      const vault = contractArm(ALICE.left);
      const minted = await audited.mint(
        vault,
        100n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const note = await audited.mint(
        ALICE,
        50n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const [out, change] = await transferAs(ALICE_SK, ALICE, vault, 20n, note);
      const held = await audited.mint(
        BOB,
        10n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const seized = await audited.seize(
        BOB,
        vault,
        held,
        await audited.pathOf(held, BOB),
        AUDIT_KEY,
        freshSeed(),
      );

      expect(
        (await scan()).map(({ value, nonce, owner, committed }) => [
          value,
          nonce,
          owner,
          committed,
        ]),
      ).toStrictEqual([
        [seized.value, seized.nonce, vault, true],
        [held.value, held.nonce, BOB, true],
        [change.value, change.nonce, ALICE, true],
        [out.value, out.nonce, vault, true],
        [note.value, note.nonce, ALICE, true],
        [minted.value, minted.nonce, vault, true],
      ]);
    });

    it('should mint and record a note to the zero key', async () => {
      const zero = keyArm(ZERO);
      const note = await audited.mint(
        zero,
        10n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const [record] = await scan();

      expect(record).toMatchObject({ ...note, owner: zero, committed: true });
    });

    it('should record a mint to the key it names only', async () => {
      await audited._addAuditor(OTHER_KEY);
      const note = await audited.mint(
        ALICE,
        10n,
        OTHER_KEY,
        freshSeed(),
        freshSeed(),
      );

      expect(await audited.trailOf(AUDIT_KEY)).toStrictEqual([]);
      expect(await audited.trailOf(THIRD_KEY)).toStrictEqual([]);
      expect(await scan(OTHER_KEY, OTHER_SCALAR)).toMatchObject([
        { ...note, owner: ALICE, committed: true },
      ]);
    });

    it('should find no commitment path for a note never minted', async () => {
      await expect(
        audited.pathOf({ value: 1n, nonce: 1n }, ALICE),
      ).rejects.toThrow('pathOf: commitment not found in tree');
    });

    // The pads are malleable: a shifted ciphertext opens to a shifted plaintext
    // that passes the range filter. The commitment lookup drops it.
    it('should drop a tampered record at the commitment check', async () => {
      const note = await audited.mint(
        ALICE,
        100n,
        AUDIT_KEY,
        freshSeed(),
        freshSeed(),
      );
      const state = await audited.getPublicState();
      const [record] = await audited.trailOf(AUDIT_KEY);
      const isLeaf = (r: RecoveredRecord): boolean =>
        state.Core__commitments.findPathForLeaf(
          composed.commitOf(
            { value: r.value, nonce: r.nonce },
            ownerOf(r.ownerLo, r.ownerHi),
          ),
        ) !== undefined;
      const shifted = (ct: bigint): bigint => (ct + 1n) % U248;
      const genuine = composed.read(record, AUDIT_SCALAR);

      expect(isLeaf(genuine)).toBe(true);

      const value = composed.read(
        { ...record, valueCt: shifted(record.valueCt) },
        AUDIT_SCALAR,
      );
      expect(passesFilter(value)).toBe(true);
      expect(value.value).toBe(note.value + 1n);
      expect(isLeaf(value)).toBe(false);

      const owner = composed.read(
        { ...record, ownerLoCt: shifted(record.ownerLoCt) },
        AUDIT_SCALAR,
      );
      expect(passesFilter(owner)).toBe(true);
      expect(owner.ownerLo).toBe(genuine.ownerLo + 1n);
      expect(isLeaf(owner)).toBe(false);

      const ephemeral = composed.read(
        { ...record, ephemeralPk: ecMulGenerator(42n) },
        AUDIT_SCALAR,
      );
      expect(passesFilter(ephemeral)).toBe(false);
    });

    describe('a call naming an unregistered key', () => {
      let note: Note;

      beforeEach(async () => {
        note = await audited.mint(
          ALICE,
          100n,
          AUDIT_KEY,
          freshSeed(),
          freshSeed(),
        );
      });

      it('should not mint', async () => {
        const before = await cells();

        await expectRejection(
          audited.mint(BOB, 10n, THIRD_KEY, freshSeed(), freshSeed()),
          ERR.unknownAuditor,
        );
        expect(await cells()).toStrictEqual(before);
      });

      it('should not transfer', async () => {
        const path = await audited.pathOf(note, ALICE);
        const before = await cells();

        await expectRejection(
          audited.transfer(
            BOB,
            30n,
            note,
            path,
            THIRD_KEY,
            ALICE_SK,
            freshSeed(),
            freshSeed(),
            freshSeed(),
          ),
          ERR.unknownAuditor,
        );
        expect(await cells()).toStrictEqual(before);
      });

      it('should not burn', async () => {
        const path = await audited.pathOf(note, ALICE);
        const before = await cells();

        await expectRejection(
          audited.burn(
            30n,
            note,
            path,
            THIRD_KEY,
            ALICE_SK,
            freshSeed(),
            freshSeed(),
          ),
          ERR.unknownAuditor,
        );
        expect(await cells()).toStrictEqual(before);
      });

      it('should not seize', async () => {
        const path = await audited.pathOf(note, ALICE);
        const before = await cells();

        await expectRejection(
          audited.seize(ALICE, RECOVERY, note, path, THIRD_KEY, freshSeed()),
          ERR.unknownAuditor,
        );
        expect(await cells()).toStrictEqual(before);
      });

      it('should not spend with a key removed since the note was minted', async () => {
        await audited._addAuditor(OTHER_KEY);
        const minted = await audited.mint(
          ALICE,
          50n,
          OTHER_KEY,
          freshSeed(),
          freshSeed(),
        );
        await audited._removeAuditor(OTHER_KEY);
        const path = await audited.pathOf(minted, ALICE);
        const before = await cells();

        await expectRejection(
          audited.transfer(
            BOB,
            30n,
            minted,
            path,
            OTHER_KEY,
            ALICE_SK,
            freshSeed(),
            freshSeed(),
            freshSeed(),
          ),
          ERR.unknownAuditor,
        );
        expect(await cells()).toStrictEqual(before);
      });
    });
  },
);
