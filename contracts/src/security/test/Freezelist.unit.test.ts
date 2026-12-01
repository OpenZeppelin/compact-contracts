import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import {
  FreezelistSimulator,
  type Identifier,
} from './simulators/FreezelistSimulator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A deterministic 32-byte value from a label; also Compact's `pad(32, label)`. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const ZERO = new Uint8Array(32);

/** A key-arm identifier: an account, or any 32-byte id. */
const keyId = (label: string): Identifier => ({
  is_left: true,
  left: bytes32(label),
  right: { bytes: ZERO },
});

/** A contract-arm identifier over the same 32 bytes as `keyId(label)`. */
const contractId = (label: string): Identifier => ({
  is_left: false,
  left: ZERO,
  right: { bytes: bytes32(label) },
});

const ALICE = keyId('ALICE');
const ALICE_CONTRACT = contractId('ALICE');
const BOB = keyId('BOB');

const ERR_FROZEN = 'Freezelist: frozen';

let freezelist: FreezelistSimulator;

/** The frozen set as stored, in insertion-independent order. */
const frozen = async (): Promise<Identifier[]> =>
  [...(await freezelist.getPublicState()).Freezelist__frozen].sort((a, b) =>
    Buffer.compare(
      Buffer.from([...(a.is_left ? [1] : [0]), ...a.left, ...a.right.bytes]),
      Buffer.from([...(b.is_left ? [1] : [0]), ...b.left, ...b.right.bytes]),
    ),
  );

describe('Freezelist', () => {
  beforeEach(async () => {
    freezelist = await FreezelistSimulator.create();
  });

  describe('default state', () => {
    it('should start with no frozen identifier', async () => {
      expect(await frozen()).toStrictEqual([]);
      expect(await freezelist.isFrozen(ALICE)).toBe(false);
      await freezelist.assertNotFrozen(ALICE);
    });
  });

  describe('_freeze', () => {
    it('should report a frozen identifier and leave the set unchanged', async () => {
      await freezelist._freeze(ALICE);
      const before = await frozen();

      expect(await freezelist.isFrozen(ALICE)).toBe(true);
      expect(await freezelist.isFrozen(BOB)).toBe(false);
      expect(await frozen()).toStrictEqual(before);
    });

    it('should reject an identifier once it is frozen', async () => {
      await freezelist._freeze(ALICE);

      await expectRejection(freezelist.assertNotFrozen(ALICE), ERR_FROZEN);
    });

    it('should not freeze another identifier', async () => {
      await freezelist._freeze(ALICE);

      await freezelist.assertNotFrozen(BOB);
      expect(await frozen()).toStrictEqual([ALICE]);
    });

    it('should hold one entry however often an identifier is frozen', async () => {
      await freezelist._freeze(ALICE);
      await freezelist._freeze(ALICE);

      expect(await frozen()).toStrictEqual([ALICE]);
    });

    it('should freeze a plain 32-byte id passed as left', async () => {
      const id = new Uint8Array(32).fill(0xab);
      const asLeft: Identifier = {
        is_left: true,
        left: id,
        right: { bytes: ZERO },
      };

      await freezelist._freeze(asLeft);

      expect(await frozen()).toStrictEqual([asLeft]);
      await expectRejection(freezelist.assertNotFrozen(asLeft), ERR_FROZEN);
    });
  });

  describe('_unfreeze', () => {
    it('should accept the identifier again after _unfreeze', async () => {
      await freezelist._freeze(ALICE);
      await freezelist._unfreeze(ALICE);

      await freezelist.assertNotFrozen(ALICE);
      expect(await freezelist.isFrozen(ALICE)).toBe(false);
    });

    it('should unfreeze a twice-frozen identifier with one _unfreeze', async () => {
      await freezelist._freeze(ALICE);
      await freezelist._freeze(ALICE);
      await freezelist._unfreeze(ALICE);

      expect(await frozen()).toStrictEqual([]);
      await freezelist.assertNotFrozen(ALICE);
    });

    it('should accept _unfreeze of an identifier that is not frozen', async () => {
      await freezelist._freeze(BOB);

      await freezelist._unfreeze(ALICE);

      expect(await frozen()).toStrictEqual([BOB]);
    });

    it('should unfreeze one identifier and keep another frozen', async () => {
      await freezelist._freeze(ALICE);
      await freezelist._freeze(BOB);

      await freezelist._unfreeze(ALICE);

      expect(await frozen()).toStrictEqual([BOB]);
      await freezelist.assertNotFrozen(ALICE);
      await expectRejection(freezelist.assertNotFrozen(BOB), ERR_FROZEN);
    });

    it('should freeze an identifier again after _unfreeze', async () => {
      await freezelist._freeze(ALICE);
      await freezelist._unfreeze(ALICE);
      await freezelist._freeze(ALICE);

      expect(await freezelist.isFrozen(ALICE)).toBe(true);
    });
  });

  describe('contract identifiers', () => {
    it('should freeze and unfreeze a contract identifier', async () => {
      await freezelist._freeze(ALICE_CONTRACT);

      expect(await frozen()).toStrictEqual([ALICE_CONTRACT]);
      await expectRejection(
        freezelist.assertNotFrozen(ALICE_CONTRACT),
        ERR_FROZEN,
      );

      await freezelist._unfreeze(ALICE_CONTRACT);

      expect(await freezelist.isFrozen(ALICE_CONTRACT)).toBe(false);
    });

    it('should keep a key and a contract identifier with the same bytes as two entries', async () => {
      await freezelist._freeze(ALICE);
      expect(await freezelist.isFrozen(ALICE_CONTRACT)).toBe(false);

      await freezelist._freeze(ALICE_CONTRACT);
      await freezelist._unfreeze(ALICE);

      expect(await freezelist.isFrozen(ALICE)).toBe(false);
      expect(await frozen()).toStrictEqual([ALICE_CONTRACT]);
    });
  });

  describe('inactive arm', () => {
    const ALICE_PADDED: Identifier = { ...ALICE, right: { bytes: BOB.left } };
    const CONTRACT_PADDED: Identifier = { ...ALICE_CONTRACT, left: BOB.left };

    it('should read an identifier by its active arm only', async () => {
      await freezelist._freeze(ALICE);
      await freezelist._freeze(ALICE_CONTRACT);

      expect(await freezelist.isFrozen(ALICE_PADDED)).toBe(true);
      expect(await freezelist.isFrozen(CONTRACT_PADDED)).toBe(true);
      await expectRejection(
        freezelist.assertNotFrozen(ALICE_PADDED),
        ERR_FROZEN,
      );
    });

    it('should write an identifier by its active arm only', async () => {
      await freezelist._freeze(ALICE_PADDED);
      await freezelist._freeze(CONTRACT_PADDED);

      expect(await frozen()).toStrictEqual([ALICE_CONTRACT, ALICE]);

      await freezelist._unfreeze(ALICE_PADDED);
      await freezelist._unfreeze(CONTRACT_PADDED);

      expect(await frozen()).toStrictEqual([]);
    });
  });
});
