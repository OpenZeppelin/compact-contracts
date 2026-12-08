/**
 * Privacy claims for `AllowlistPrivate`, as executable assertions.
 *
 * The probe drives the mock directly so every call keeps its `proofData`:
 *
 *   publicTranscript          the ledger operations the transaction publishes
 *
 * The claims:
 *
 *   1. `assertAllowed` publishes one recognized root and nothing else, so two
 *      members under one root publish byte-identical transcripts,
 *   2. the root shows the list as it was when the path was built: a one-member
 *      root is computable from that member, and a reused old path publishes
 *      the same old root until a removal retires it,
 *   3. `_allow` publishes the leaf, `_disallow` the root, the leaf and its
 *      index (the stated leaks), both publish the leaf's revisions, and
 *      neither publishes the account,
 *   4. the disclose surface of the source is the reviewed one.
 *
 * Leaves are unsalted, so the leaf and the account are linkable by anyone who
 * holds a candidate account. That is a stated leak, not a claim tested here.
 *
 * Everything runs dry: the probe reads `proofData`, which the live backend
 * does not return.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type {
  AlignedValue,
  CircuitContext,
  CircuitResults,
  MerkleTreePathEntry,
  Op,
} from '@midnight-ntwrk/compact-runtime';
import {
  bigIntToValue,
  dummyContractAddress,
  leafHash,
} from '@midnight-ntwrk/compact-runtime';
import {
  CircuitContextManager,
  isLiveBackend,
} from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { codeLines } from '#test-utils/compiler/sourceLines.js';
import {
  pureCircuits as allowlist,
  Contract as MockAllowlistPrivate,
  ledger as standaloneLedger,
} from '../../../artifacts/security/test/mocks/MockAllowlistPrivate/contract/index.js';
import type { Identifier } from './simulators/AllowlistPrivateSimulator.js';

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

/** High-entropy 32 bytes from a label, so no encoding matches by chance. */
const digest32 = (label: string): Uint8Array =>
  new Uint8Array(createHash('sha256').update(label).digest());

const ZERO = new Uint8Array(32);

const keyAccount = (label: string): Identifier => ({
  is_left: true,
  left: digest32(label),
  right: { bytes: ZERO },
});

/** Six members, allowed in this order into slots 0 to 5. */
const MEMBERS = ['M0', 'M1', 'M2', 'M3', 'M4', 'M5'].map(keyAccount);

/** The mock declares no private state. */
type PrivateState = Record<string, never>;

type Trace = Op<AlignedValue>[];

/** Block time the probes deploy at, pinned so two runs agree on every input. */
const PROBE_TIME = 0;

/** Runs one circuit against `manager` and keeps the root call's transcript. */
const runOn = async <T>(
  manager: CircuitContextManager<PrivateState>,
  call: (
    context: CircuitContext<PrivateState>,
  ) => Promise<CircuitResults<PrivateState, T>>,
): Promise<[T, Trace]> => {
  const { result, context } = await call(manager.getContext());
  manager.setContext(context);
  // One entry per call in the tree, depth-first, so the root circuit is last.
  const proofData = context.callProofDataTrace.at(-1);
  if (proofData === undefined) {
    throw new Error('probe: circuit produced no proof data');
  }
  return [result, proofData.publicTranscript];
};

// ---------------------------------------------------------------------------
// Probe: the mock
// ---------------------------------------------------------------------------

class ListProbe {
  private readonly contract = new MockAllowlistPrivate<PrivateState>({});
  private readonly manager = new CircuitContextManager<PrivateState>(
    this.contract,
    {},
    '0'.repeat(64),
    dummyContractAddress(),
    PROBE_TIME,
  );

  /** A list holding `accounts`, allowed in order. */
  static async holding(accounts: Identifier[]): Promise<ListProbe> {
    const probe = new ListProbe();
    await probe.manager.init();
    for (const account of accounts) {
      await probe.allow(account);
    }
    return probe;
  }

  allow(account: Identifier): Promise<[[], Trace]> {
    return runOn(this.manager, (ctx) =>
      this.contract.impureCircuits._allow(ctx, account),
    );
  }

  check(account: Identifier): Promise<[[], Trace]> {
    return this.checkWith(account, this.pathOf(account));
  }

  checkWith(
    account: Identifier,
    path: MerkleTreePathEntry[],
  ): Promise<[[], Trace]> {
    return runOn(this.manager, (ctx) =>
      this.contract.impureCircuits.assertAllowed(ctx, account, path),
    );
  }

  disallow(account: Identifier): Promise<[[], Trace]> {
    const path = this.pathOf(account);
    return runOn(this.manager, (ctx) =>
      this.contract.impureCircuits._disallow(ctx, account, path),
    );
  }

  get state() {
    return standaloneLedger(
      this.manager.getContext().callContext.currentQueryContext.state.state,
    );
  }

  pathOf(account: Identifier): MerkleTreePathEntry[] {
    const path = this.state.AllowlistPrivate__allowed.findPathForLeaf(
      allowlist.leafOf(account),
    );
    if (path === undefined) throw new Error('probe: account not listed');
    return path.path;
  }
}

// ---------------------------------------------------------------------------
// Reading a transcript
// ---------------------------------------------------------------------------

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** The runtime stores byte values with trailing zeros stripped. */
const encoded = (bytes: Uint8Array): string => {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return hex(bytes.subarray(0, end));
};

/** Every byte string appearing anywhere in a transcript. */
const bytesIn = (node: unknown, found: string[] = []): string[] => {
  if (node instanceof Uint8Array) {
    found.push(hex(node));
  } else if (Array.isArray(node)) {
    for (const child of node) bytesIn(child, found);
  } else if (node !== null && typeof node === 'object') {
    for (const child of Object.values(node)) bytesIn(child, found);
  }
  return found;
};

const opKind = (op: Op<AlignedValue>): string =>
  typeof op === 'string' ? op : (Object.keys(op as object)[0] ?? '?');

/** The operation sequence with every operand stripped: the public shape. */
const shapeOf = (transcript: Trace): string[] => transcript.map(opKind);

/** Encodings a field value can take in a transcript. */
const encodingsOf = (value: bigint): string[] => bigIntToValue(value).map(hex);

const appearsIn = (published: string[], value: bigint): boolean =>
  encodingsOf(value).some((encoding) => published.includes(encoding));

/** The atoms an account is published as, beyond its flag. */
const accountAtoms = (account: Identifier): string[] =>
  [encoded(account.left), encoded(account.right.bytes)].filter(
    (atom) => atom !== '',
  );

const expectAccountAbsent = (trace: Trace, account: Identifier): void => {
  const published = bytesIn(trace);
  for (const atom of accountAtoms(account)) {
    expect(published).not.toContain(atom);
  }
};

/** The byte strings that move between two runs of equal length. */
const drift = (a: Trace, b: Trace): string[] => {
  const left = bytesIn(a);
  const right = bytesIn(b);
  expect(left).toHaveLength(right.length);
  return left.filter((value, i) => value !== right[i]);
};

/** The hash `_allowed` stores for `leaf`. */
const treeEntryOf = (leaf: Uint8Array): string =>
  hex(
    leafHash({
      value: [leaf],
      alignment: [{ tag: 'atom', value: { tag: 'bytes', length: 32 } }],
    }).value[0],
  );

/** `_revisions` is ledger field 2. */
const REVISIONS_FIELD = '02';

/** The value after each `_revisions` access to `leaf`, in transcript order. */
const revisionOps = (trace: Trace, leaf: Uint8Array): string[] => {
  const published = bytesIn(trace);
  return published.flatMap((value, i) =>
    value === REVISIONS_FIELD && published[i + 1] === hex(leaf)
      ? [published[i + 2]]
      : [],
  );
};

const sourceOf = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8');

const MODULE_SOURCE = sourceOf('../AllowlistPrivate.compact');

// ---------------------------------------------------------------------------
// The membership check
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'AllowlistPrivate privacy: the membership check',
  () => {
    it('should publish the root it proves against', async () => {
      const probe = await ListProbe.holding(MEMBERS);
      const root = probe.state.AllowlistPrivate__allowed.root().field;
      const [, trace] = await probe.check(MEMBERS[3]);

      expect(appearsIn(bytesIn(trace), root)).toBe(true);
    });

    it('should not publish the account or its leaf', async () => {
      const probe = await ListProbe.holding(MEMBERS);
      const [, trace] = await probe.check(MEMBERS[3]);

      expectAccountAbsent(trace, MEMBERS[3]);
      expect(bytesIn(trace)).not.toContain(hex(allowlist.leafOf(MEMBERS[3])));
      expect(bytesIn(trace)).not.toContain(
        encoded(allowlist.leafOf(MEMBERS[3])),
      );
    });

    it('should write nothing', async () => {
      const probe = await ListProbe.holding(MEMBERS);
      const [, trace] = await probe.check(MEMBERS[3]);

      expect(shapeOf(trace)).not.toContain('ins');
    });

    // The slot is the position the proof hides: members at 1 and 4 differ in
    // every bit the fold reads, and still publish the same bytes.
    it('should publish byte-identical transcripts for the members at slots 1 and 4', async () => {
      const probe = await ListProbe.holding(MEMBERS);
      const [, first] = await probe.check(MEMBERS[1]);
      const [, second] = await probe.check(MEMBERS[4]);

      expect(first).toStrictEqual(second);
    });

    it('should publish byte-identical transcripts for any two members under one root', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.uniqueArray(fc.string({ minLength: 1, maxLength: 8 }), {
            minLength: 3,
            maxLength: 7,
          }),
          fc.nat(),
          fc.nat(),
          async (labels, i, j) => {
            const members = labels.map(keyAccount);
            const probe = await ListProbe.holding(members);
            const [, first] = await probe.check(members[i % members.length]);
            const [, second] = await probe.check(members[j % members.length]);

            expect(first).toStrictEqual(second);
          },
        ),
        { numRuns: 10 },
      );
    }, 120_000);
  },
);

// ---------------------------------------------------------------------------
// The age of the root
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'AllowlistPrivate privacy: the age of the root',
  () => {
    it('should publish, for a one-member list, the root of a fresh list holding only that member', async () => {
      const probe = await ListProbe.holding([MEMBERS[0]]);
      const [, trace] = await probe.check(MEMBERS[0]);
      const recomputed = (await ListProbe.holding([MEMBERS[0]])).state
        .AllowlistPrivate__allowed;

      expect(recomputed.firstFree()).toBe(1n);
      expect(appearsIn(bytesIn(trace), recomputed.root().field)).toBe(true);
    });

    it('should publish the old root with a path built before a later addition', async () => {
      const probe = await ListProbe.holding([MEMBERS[0]]);
      const oldRoot = probe.state.AllowlistPrivate__allowed.root().field;
      const oldPath = probe.pathOf(MEMBERS[0]);
      await probe.allow(MEMBERS[1]);
      const currentRoot = probe.state.AllowlistPrivate__allowed.root().field;

      const [, first] = await probe.checkWith(MEMBERS[0], oldPath);
      const [, second] = await probe.checkWith(MEMBERS[0], oldPath);

      expect(currentRoot).not.toBe(oldRoot);
      expect(appearsIn(bytesIn(first), oldRoot)).toBe(true);
      expect(appearsIn(bytesIn(first), currentRoot)).toBe(false);
      expect(first).toStrictEqual(second);
    });

    it('should publish the current root with a path fetched after the addition', async () => {
      const probe = await ListProbe.holding([MEMBERS[0]]);
      const oldRoot = probe.state.AllowlistPrivate__allowed.root().field;
      await probe.allow(MEMBERS[1]);
      const currentRoot = probe.state.AllowlistPrivate__allowed.root().field;

      const [, trace] = await probe.check(MEMBERS[0]);

      expect(appearsIn(bytesIn(trace), currentRoot)).toBe(true);
      expect(appearsIn(bytesIn(trace), oldRoot)).toBe(false);
    });

    it('should retire the old root once a placeholder is allowed and removed', async () => {
      const placeholder = keyAccount('PLACEHOLDER');
      const probe = await ListProbe.holding([MEMBERS[0]]);
      const oldPath = probe.pathOf(MEMBERS[0]);
      await probe.allow(placeholder);
      await probe.disallow(placeholder);

      await expect(probe.checkWith(MEMBERS[0], oldPath)).rejects.toThrow(
        'AllowlistPrivate: account not allowed',
      );
      await probe.check(MEMBERS[0]);
    });
  },
);

// ---------------------------------------------------------------------------
// The stated leaks of the list edits
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'AllowlistPrivate privacy: the list edits',
  () => {
    it('should publish the leaf and not the account on _allow', async () => {
      const probe = await ListProbe.holding(MEMBERS.slice(0, 2));
      const [, trace] = await probe.allow(MEMBERS[2]);

      expect(bytesIn(trace)).toContain(hex(allowlist.leafOf(MEMBERS[2])));
      expectAccountAbsent(trace, MEMBERS[2]);
    });

    it('should publish the root, the leaf and the slot and not the account on _disallow', async () => {
      const probe = await ListProbe.holding(MEMBERS);
      const root = probe.state.AllowlistPrivate__allowed.root().field;
      const [, trace] = await probe.disallow(MEMBERS[4]);
      const published = bytesIn(trace);

      expect(appearsIn(published, root)).toBe(true);
      expect(published).toContain(hex(allowlist.leafOf(MEMBERS[4])));
      expect(published).toContain('04');
      expectAccountAbsent(trace, MEMBERS[4]);
    });

    // Same list, so the root and the tombstone are equal: what moves is the
    // leaf and the slot, nothing else.
    it('should move only the leaf and the slot between two removals', async () => {
      const [, atOne] = await (await ListProbe.holding(MEMBERS)).disallow(
        MEMBERS[1],
      );
      const [, atFour] = await (await ListProbe.holding(MEMBERS)).disallow(
        MEMBERS[4],
      );
      const leafOne = hex(allowlist.leafOf(MEMBERS[1]));

      const moved = drift(atOne, atFour);
      expect(moved.length).toBeGreaterThan(0);
      for (const value of moved) {
        expect([leafOne, '01']).toContain(value);
      }
      expect(moved).toContain(leafOne);
      expect(moved).toContain('01');
    });

    it('should move only the leaf and its tree entry between two additions', async () => {
      const [, atThree] = await (
        await ListProbe.holding(MEMBERS.slice(0, 3))
      ).allow(MEMBERS[3]);
      const [, atFour] = await (
        await ListProbe.holding(MEMBERS.slice(0, 3))
      ).allow(MEMBERS[4]);

      const leaf = allowlist.leafOf(MEMBERS[3]);
      expect(drift(atThree, atFour)).toStrictEqual([
        ...Array(4).fill(hex(leaf)),
        treeEntryOf(leaf),
      ]);
    });

    // Each `_revisions` access publishes the leaf and one value: whether the
    // entry exists, the revision read, or the revision written.
    it('should publish the revision it reads and the next one on _allow and _disallow', async () => {
      const account = MEMBERS[3];
      const leaf = allowlist.leafOf(account);
      const probe = await ListProbe.holding(MEMBERS.slice(0, 3));

      const [, first] = await probe.allow(account);
      const [, removal] = await probe.disallow(account);
      const [, again] = await probe.allow(account);

      expect(revisionOps(first, leaf)).toStrictEqual(['', '01']);
      expect(revisionOps(removal, leaf)).toStrictEqual(['01', '01', '02']);
      expect(revisionOps(again, leaf)).toStrictEqual(['01', '02', '03']);
      expect(probe.state.AllowlistPrivate__revisions.lookup(leaf)).toBe(3n);
    });
  },
);

// ---------------------------------------------------------------------------
// The disclose surface
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'AllowlistPrivate privacy: the disclose surface',
  () => {
    // The root twice, the leaf six times, the slot once.
    it('should disclose only at the reviewed sites', () => {
      const sites = codeLines(MODULE_SOURCE).filter((line) =>
        line.includes('disclose('),
      );

      expect(sites).toStrictEqual([
        'assert(_allowed.checkRoot(disclose(rootOf(leafOf(account), path))),',
        'assert(!_members.member(disclose(leaf)),',
        'bumpRevision(disclose(leaf));',
        '_members.insert(disclose(leaf));',
        '_allowed.insert(disclose(leaf));',
        'assert(_allowed.checkRoot(disclose(rootOf(leaf, path))),',
        '_allowed.insertIndexDefault(disclose(index));',
        '_members.remove(disclose(leaf));',
        'bumpRevision(disclose(leaf));',
      ]);
    });

    it('should not disclose a witness value directly', () => {
      expect(MODULE_SOURCE).not.toMatch(/disclose\(\s*wit_/);
    });

    it('should assert only the reviewed reasons', () => {
      const reasons = [
        ...MODULE_SOURCE.matchAll(/"AllowlistPrivate: ([^"]+)"/g),
      ].map(([, reason]) => reason);

      expect(reasons).toStrictEqual([
        'account not allowed',
        'zero account',
        'account already allowed',
        'account not allowed',
      ]);
    });

    it('should write no public state outside the tree, the member set and the revisions', () => {
      const ledgerFields = codeLines(MODULE_SOURCE).filter((line) =>
        /^(export\s+)?(sealed\s+)?ledger\s/.test(line),
      );

      expect(ledgerFields).toStrictEqual([
        'export ledger _allowed: HistoricMerkleTree<depth, Bytes<32>>;',
        'export ledger _members: Set<Bytes<32>>;',
        'export ledger _revisions: Map<Bytes<32>, Uint<64>>;',
      ]);
    });

    // The `?:` in `bumpRevision` is the one ledger branch: it reads
    // `_revisions` only when the leaf has an entry, which the map shows. The
    // fold's `?:` arms are `Field` arithmetic.
    it('should keep the module free of if statements and loops', () => {
      const branching = codeLines(MODULE_SOURCE).filter(
        (line) => /\bif\s*\(/.test(line) || /\bfor\s*\(/.test(line),
      );

      expect(branching).toStrictEqual([]);
    });

    // Tombstone first: a reset that ran first would keep the pre-removal root.
    it('should tombstone the slot before resetting the history', () => {
      const lines = codeLines(MODULE_SOURCE);
      const tombstone = lines.indexOf(
        '_allowed.insertIndexDefault(disclose(index));',
      );
      const reset = lines.indexOf('_allowed.resetHistory();');

      expect(tombstone).toBeGreaterThan(-1);
      expect(reset).toBe(tombstone + 1);
    });
  },
);
