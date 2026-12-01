/**
 * Privacy claims for the core token composed with `AllowlistPrivate`, as
 * executable assertions.
 *
 * The probe drives the composed mock directly so every call keeps its
 * `proofData`:
 *
 *   publicTranscript          the ledger operations the transaction publishes
 *
 * The claims:
 *
 *   1. a composed `mint`, `transfer` or `burn` has one transcript shape and
 *      width for any member and any amount,
 *   2. the composed mock checks the policy accounts unconditionally.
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
import { dummyContractAddress } from '@midnight-ntwrk/compact-runtime';
import {
  CircuitContextManager,
  isLiveBackend,
} from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  type Ledger as ComposedLedger,
  pureCircuits as composed,
  ledger as composedLedger,
  Contract as MockAllowlisted,
} from '../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenAllowlisted/contract/index.js';
import {
  CustodialConfidentialNoteFungibleTokenWitnesses,
  type CustodialWallet,
  NOTE_SALT,
} from '../../presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';
import type {
  Identifier,
  Note,
} from './simulators/ConfidentialNoteFungibleTokenAllowlistedSimulator.js';

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

/** High-entropy 32 bytes from a label, so no encoding matches by chance. */
const digest32 = (label: string): Uint8Array =>
  new Uint8Array(createHash('sha256').update(label).digest());

// Planted so two probes derive byte-identical notes.
const SEED = digest32('DIFFERENTIAL-SEED');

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
// Probe: the composed mock
// ---------------------------------------------------------------------------

const secretOf = (label: string): Uint8Array => digest32(`sk:${label}`);
const HOLDERS = ['alice', 'bob', 'carol'] as const;
type Holder = (typeof HOLDERS)[number];
const accountOf = (holder: Holder): Identifier =>
  composed.deriveIdentifier(secretOf(holder), NOTE_SALT);

class TokenProbe {
  readonly wallet: CustodialWallet = {
    secretKey: secretOf('alice'),
    nonceSeed: SEED,
  };
  private readonly contract = new MockAllowlisted<PrivateState>(
    CustodialConfidentialNoteFungibleTokenWitnesses<
      ComposedLedger,
      PrivateState
    >(this.wallet),
  );
  private readonly manager = new CircuitContextManager<PrivateState>(
    this.contract,
    {},
    '0'.repeat(64),
    dummyContractAddress(),
    PROBE_TIME,
    NOTE_SALT,
  );

  /** A deployment listing the three holders. */
  static async create(): Promise<TokenProbe> {
    const probe = new TokenProbe();
    await probe.manager.init();
    for (const holder of HOLDERS) {
      await runOn(probe.manager, (ctx) =>
        probe.contract.impureCircuits._allow(ctx, accountOf(holder)),
      );
    }
    return probe;
  }

  /** A deployment where `holder` holds a note of `value`, acting as `holder`. */
  static async holding(
    holder: Holder,
    value: bigint,
  ): Promise<[TokenProbe, Note]> {
    const probe = await TokenProbe.create();
    const [note] = await probe.mint(accountOf(holder), value);
    probe.wallet.secretKey = secretOf(holder);
    return [probe, note];
  }

  mint(recipient: Identifier, value: bigint): Promise<[Note, Trace]> {
    const allowPath = this.allowPathOf(recipient);
    return runOn(this.manager, (ctx) =>
      this.contract.impureCircuits.mint(ctx, recipient, value, allowPath),
    );
  }

  transfer(
    owner: Holder,
    recipient: Holder,
    value: bigint,
    note: Note,
  ): Promise<[[Note, Note], Trace]> {
    const args = [
      accountOf(recipient),
      value,
      note,
      this.notePathOf(note, accountOf(owner)),
      this.allowPathOf(accountOf(owner)),
      this.allowPathOf(accountOf(recipient)),
    ] as const;
    return runOn(this.manager, (ctx) =>
      this.contract.impureCircuits.transfer(ctx, ...args),
    );
  }

  burn(owner: Holder, value: bigint, note: Note): Promise<[Note, Trace]> {
    const notePath = this.notePathOf(note, accountOf(owner));
    const allowPath = this.allowPathOf(accountOf(owner));
    return runOn(this.manager, (ctx) =>
      this.contract.impureCircuits.burn(ctx, value, note, notePath, allowPath),
    );
  }

  get state(): ComposedLedger {
    return composedLedger(
      this.manager.getContext().callContext.currentQueryContext.state.state,
    );
  }

  private allowPathOf(account: Identifier): MerkleTreePathEntry[] {
    const path = this.state.Allowlist__allowed.findPathForLeaf(
      composed.leafOf(account),
    );
    if (path === undefined) throw new Error('probe: account not listed');
    return path.path;
  }

  private notePathOf(note: Note, owner: Identifier): MerkleTreePathEntry[] {
    const path = this.state.Core__commitments.findPathForLeaf(
      composed.commitOf(note, owner),
    );
    if (path === undefined) throw new Error('probe: note not committed');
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
/**
 * Digest-width values a transcript publishes. Not an exact 32 bytes: the
 * runtime zero-trims, so a digest ending in `0x00` arrives a byte short.
 */
const DIGEST_MIN_HEX = 56;

const widthOf = (bytes: string): number =>
  Math.min(bytes.length, DIGEST_MIN_HEX);

const expectSameShape = (left: Trace, right: Trace): void => {
  expect(shapeOf(left)).toStrictEqual(shapeOf(right));
  expect(bytesIn(left).map(widthOf)).toStrictEqual(bytesIn(right).map(widthOf));
};

const sourceOf = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), 'utf8');

const COMPOSED_SOURCE = sourceOf(
  './mocks/MockConfidentialNoteFungibleTokenAllowlisted.compact',
);

/** Source lines with doc and line comments dropped. */
const codeLines = (source: string): string[] =>
  source
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        !line.startsWith('*') &&
        !line.startsWith('/*') &&
        !line.startsWith('//'),
    );

// ---------------------------------------------------------------------------
// Composed with the core: the shape does not depend on the member or amount
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAllowlisted privacy: composed with the core',
  () => {
    const holder = () => fc.constantFrom(...HOLDERS);
    const amount = () => fc.bigInt({ min: 0n, max: (1n << 128n) - 1n });
    const payable = () => fc.bigInt({ min: 0n, max: 100n });

    it('should mint with the same transcript shape and widths for any member and amount', async () => {
      await fc.assert(
        fc.asyncProperty(
          holder(),
          amount(),
          holder(),
          amount(),
          async (a, x, b, y) => {
            const [, left] = await (await TokenProbe.create()).mint(
              accountOf(a),
              x,
            );
            const [, right] = await (await TokenProbe.create()).mint(
              accountOf(b),
              y,
            );

            expectSameShape(left, right);
          },
        ),
        { numRuns: 8 },
      );
    }, 120_000);

    it('should transfer with the same transcript shape and widths for any members and amount', async () => {
      await fc.assert(
        fc.asyncProperty(
          holder(),
          holder(),
          payable(),
          holder(),
          holder(),
          payable(),
          async (fromA, toA, x, fromB, toB, y) => {
            const [probeA, noteA] = await TokenProbe.holding(fromA, 100n);
            const [, left] = await probeA.transfer(fromA, toA, x, noteA);
            const [probeB, noteB] = await TokenProbe.holding(fromB, 100n);
            const [, right] = await probeB.transfer(fromB, toB, y, noteB);

            expectSameShape(left, right);
          },
        ),
        { numRuns: 8 },
      );
    }, 120_000);

    it('should burn with the same transcript shape and widths for any member and amount', async () => {
      await fc.assert(
        fc.asyncProperty(
          holder(),
          payable(),
          holder(),
          payable(),
          async (a, x, b, y) => {
            const [probeA, noteA] = await TokenProbe.holding(a, 100n);
            const [, left] = await probeA.burn(a, x, noteA);
            const [probeB, noteB] = await TokenProbe.holding(b, 100n);
            const [, right] = await probeB.burn(b, y, noteB);

            expectSameShape(left, right);
          },
        ),
        { numRuns: 8 },
      );
    }, 120_000);

    it("should not publish the spender's or the recipient's account or leaf in a transfer", async () => {
      const [probe, note] = await TokenProbe.holding('alice', 100n);
      const [, trace] = await probe.transfer('alice', 'bob', 30n, note);
      const published = bytesIn(trace);

      for (const holderName of ['alice', 'bob'] as const) {
        const account = accountOf(holderName);
        expectAccountAbsent(trace, account);
        expect(published).not.toContain(hex(composed.leafOf(account)));
      }
      expect(published).not.toContain(encoded(secretOf('alice')));
    });
  },
);

// ---------------------------------------------------------------------------
// The disclose surface
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAllowlisted privacy: the disclose surface',
  () => {
    it('should keep the composed mock free of branches and loops', () => {
      const branching = codeLines(COMPOSED_SOURCE).filter(
        (line) => /\bif\s*\(/.test(line) || /\bfor\s*\(/.test(line),
      );

      expect(branching).toStrictEqual([]);
    });

    it('should check the policy accounts unconditionally in the composed mock', () => {
      const checks = codeLines(COMPOSED_SOURCE).filter((line) =>
        line.includes('Allowlist_assertAllowed('),
      );

      expect(checks).toStrictEqual([
        'Allowlist_assertAllowed(recipientPk, recipientAllowPath);',
        'Allowlist_assertAllowed(caller.identifier, spenderAllowPath);',
        'Allowlist_assertAllowed(recipientPk, recipientAllowPath);',
        'Allowlist_assertAllowed(caller.identifier, spenderAllowPath);',
      ]);
    });
  },
);
