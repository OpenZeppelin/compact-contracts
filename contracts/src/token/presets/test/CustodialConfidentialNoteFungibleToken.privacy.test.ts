/**
 * Privacy claims for the CustodialConfidentialNoteFungibleToken preset, as
 * executable assertions.
 *
 * The probes drive the mock directly so every call keeps its `proofData`:
 *
 *   publicTranscript          the ledger operations the transaction publishes
 *   input                     the circuit arguments, which stay on the prover
 *
 * The issuer id is public by design, and the gate's transcript carries it as
 * the expected value of its read. The claims are that no secret reaches the
 * transcript, that the issuer's id never meets a holder's spend, and that the
 * issuer's note key, its account under the other salt, is never published
 * next to its id. What the core publishes per note is the core suite's claim.
 * Each allowlist check publishes one root and never the checked account or its
 * leaf: `mint` checks the recipient, `transfer` the caller and the recipient,
 * `burn` the caller, `seize` the recovery account. A spend reads the blocked
 * set only under its own nullifier. Every new note adds one encrypted record
 * under the audit key the caller passed, which is public, and no owner, value
 * or nonce in the clear. Every new note also adds one delivery entry, carrying
 * no owner, key, value or nonce in the clear.
 *
 * Everything above the published-transaction block runs dry. That block runs
 * live and scans the transaction as the indexer stored it.
 */

import { randomBytes } from 'node:crypto';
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
  ecMulGenerator,
  type JubjubPoint,
} from '@midnight-ntwrk/compact-runtime';
import {
  CircuitContextManager,
  isLiveBackend,
} from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  awaitPublishedTxs,
  indexerHead,
} from '#test-utils/harness/publishedTx.js';
import {
  type Ledger,
  ledger,
  Contract as MockCustodial,
  pureCircuits as preset,
} from '../../../../artifacts/token/presets/test/mocks/MockCustodialConfidentialNoteFungibleToken/contract/index.js';
import {
  AUDIT_KEY,
  CustodialConfidentialNoteFungibleTokenSimulator,
  ENC_PK,
  type Identifier,
  type Note,
  TOKEN_DECIMALS,
  TOKEN_NAME,
  TOKEN_SYMBOL,
} from './simulators/CustodialConfidentialNoteFungibleTokenSimulator.js';
import {
  ISSUER_SALT,
  NOTE_SALT,
} from './witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

// ---------------------------------------------------------------------------
// Probe: the mock driven directly, so `proofData` survives
// ---------------------------------------------------------------------------

const secretKey = (label: string): Uint8Array => {
  const sk = new Uint8Array(32);
  sk.set(new TextEncoder().encode(label));
  return sk;
};

const ISSUER_SK = secretKey('ISSUER');
const SUCCESSOR_SK = secretKey('SUCCESSOR');
const ALICE_SK = secretKey('ALICE');
const SUCCESSOR = preset.deriveIdentifier(ISSUER_SALT, SUCCESSOR_SK);
const ALICE = preset.deriveIdentifier(NOTE_SALT, ALICE_SK);
const BOB = preset.deriveIdentifier(NOTE_SALT, secretKey('BOB'));
const CAROL = preset.deriveIdentifier(NOTE_SALT, secretKey('CAROL'));
const RECOVERY = preset.deriveIdentifier(NOTE_SALT, secretKey('RECOVERY'));

/** A nullifier no note in these probes spends. */
const NULLIFIER = secretKey('NULLIFIER');

/** The key a probe delivers change to; `ENC_PK` takes every other note. */
const CALLER_ENC_PK = ecMulGenerator(777666555444333n);

// Planted so two probes derive byte-identical notes; the differential tests
// need every input equal except the one secret under study.
const SEED = secretKey('DIFFERENTIAL-SEED');

/** The mock declares no private state; every secret is a circuit argument. */
type PrivateState = Record<string, never>;

type Trace = {
  transcript: Op<AlignedValue>[];
  input: AlignedValue;
};

/** Block time the probes deploy at, pinned so two runs agree on every input. */
const PROBE_TIME = 0;

/**
 * The mock, deployed with the issuer behind `issuerSk`, `listed` allowed and
 * `AUDIT_KEY` registered.
 */
class Probe {
  private secretKey: Uint8Array;
  private readonly contract: MockCustodial<PrivateState>;
  private readonly manager: CircuitContextManager<PrivateState>;

  private constructor(issuerSk: Uint8Array) {
    this.secretKey = issuerSk;
    this.contract = new MockCustodial<PrivateState>({});
    this.manager = new CircuitContextManager<PrivateState>(
      this.contract,
      {},
      '0'.repeat(64),
      dummyContractAddress(),
      PROBE_TIME,
      preset.deriveIdentifier(ISSUER_SALT, issuerSk),
      ISSUER_SALT,
      NOTE_SALT,
      TOKEN_NAME,
      TOKEN_SYMBOL,
      TOKEN_DECIMALS,
      1n,
    );
  }

  static async create(
    issuerSk: Uint8Array = ISSUER_SK,
    listed: Identifier[] = [ALICE, BOB, RECOVERY],
  ): Promise<Probe> {
    const probe = new Probe(issuerSk);
    await probe.manager.init();
    for (const account of listed) await probe.allow(account);
    await probe.addAuditor(AUDIT_KEY);
    return probe;
  }

  /** Runs one circuit and keeps the root call's proof data. */
  private async run<T>(
    call: (
      context: CircuitContext<PrivateState>,
    ) => Promise<CircuitResults<PrivateState, T>>,
  ): Promise<[T, Trace]> {
    const { result, context } = await call(this.manager.getContext());
    this.manager.setContext(context);
    // One entry per call in the tree, depth-first, so the root circuit is last.
    const proofData = context.callProofDataTrace.at(-1);
    if (proofData === undefined) {
      throw new Error('probe: circuit produced no proof data');
    }
    return [
      result,
      {
        transcript: proofData.publicTranscript,
        input: proofData.input,
      },
    ];
  }

  actAs(sk: Uint8Array): void {
    this.secretKey = sk;
  }

  mint(recipientPk: Identifier, value: bigint): Promise<[Note, Trace]> {
    return this.run((ctx) =>
      this.contract.impureCircuits.mint(
        ctx,
        recipientPk,
        ENC_PK,
        value,
        this.allowPathOf(recipientPk),
        AUDIT_KEY,
        this.secretKey,
        SEED,
      ),
    );
  }

  transfer(
    recipientPk: Identifier,
    value: bigint,
    note: Note,
  ): Promise<[[Note, Note], Trace]> {
    return this.run((ctx) =>
      this.contract.impureCircuits.transfer(
        ctx,
        recipientPk,
        ENC_PK,
        CALLER_ENC_PK,
        value,
        note,
        this.pathOf(note),
        this.allowPathOf(recipientPk),
        this.allowPathOf(this.caller),
        AUDIT_KEY,
        this.secretKey,
        SEED,
      ),
    );
  }

  burn(value: bigint, note: Note): Promise<[Note, Trace]> {
    return this.run((ctx) =>
      this.contract.impureCircuits.burn(
        ctx,
        value,
        note,
        this.pathOf(note),
        this.allowPathOf(this.caller),
        CALLER_ENC_PK,
        AUDIT_KEY,
        this.secretKey,
        SEED,
      ),
    );
  }

  /** Seizes `note`, committed under the acting secret's note key, as the issuer. */
  seize(
    note: Note,
    recoveryPk: Identifier,
    issuerSk: Uint8Array = ISSUER_SK,
  ): Promise<[Note, Trace]> {
    const targetPk = preset.deriveIdentifier(NOTE_SALT, this.secretKey);
    const path = this.pathOf(note);
    this.actAs(issuerSk);
    return this.run((ctx) =>
      this.contract.impureCircuits.seize(
        ctx,
        targetPk,
        recoveryPk,
        ENC_PK,
        note,
        path,
        this.allowPathOf(recoveryPk),
        AUDIT_KEY,
        this.secretKey,
        SEED,
      ),
    );
  }

  addAuditor(key: JubjubPoint): Promise<[[], Trace]> {
    return this.run((ctx) =>
      this.contract.impureCircuits.addAuditor(ctx, key, this.secretKey),
    );
  }

  removeAuditor(key: JubjubPoint): Promise<[[], Trace]> {
    return this.run((ctx) =>
      this.contract.impureCircuits.removeAuditor(ctx, key, this.secretKey),
    );
  }

  transferOwnership(newOwner: Identifier): Promise<[[], Trace]> {
    return this.run((ctx) =>
      this.contract.impureCircuits.transferOwnership(
        ctx,
        newOwner,
        this.secretKey,
      ),
    );
  }

  allow(account: Identifier): Promise<[[], Trace]> {
    return this.run((ctx) =>
      this.contract.impureCircuits.allow(ctx, account, this.secretKey),
    );
  }

  disallow(account: Identifier): Promise<[[], Trace]> {
    return this.run((ctx) =>
      this.contract.impureCircuits.disallow(
        ctx,
        account,
        this.allowPathOf(account),
        this.secretKey,
      ),
    );
  }

  block(nullifier: Uint8Array): Promise<[[], Trace]> {
    return this.run((ctx) =>
      this.contract.impureCircuits.block(ctx, nullifier, this.secretKey),
    );
  }

  unblock(nullifier: Uint8Array): Promise<[[], Trace]> {
    return this.run((ctx) =>
      this.contract.impureCircuits.unblock(ctx, nullifier, this.secretKey),
    );
  }

  /** The allowlist path entries of `account`'s live leaf. */
  private allowPathOf(account: Identifier): MerkleTreePathEntry[] {
    const path = this.state.Token__allowed.findPathForLeaf(
      preset.leafOf(account),
    );
    if (path === undefined) {
      throw new Error('probe: account not listed');
    }
    return path.path;
  }

  /** The acting secret's note key. */
  get caller(): Identifier {
    return preset.deriveIdentifier(NOTE_SALT, this.secretKey);
  }

  /** The path entries of `note` under the acting secret's note key. */
  private pathOf(note: Note): MerkleTreePathEntry[] {
    const path = this.state.Token__commitments.findPathForLeaf(
      preset.commitOf(note, this.caller),
    );
    if (path === undefined) {
      throw new Error('probe: note not committed under the acting key');
    }
    return path.path;
  }

  get state(): Ledger {
    return ledger(
      this.manager.getContext().callContext.currentQueryContext.state.state,
    );
  }
}

/** A probe with a note of `amount` minted to alice, acting as alice. */
const aliceHolding = async (amount = 100n): Promise<[Probe, Note]> => {
  const probe = await Probe.create();
  const [note] = await probe.mint(ALICE, amount);
  probe.actAs(ALICE_SK);
  return [probe, note];
};

// ---------------------------------------------------------------------------
// Reading a transcript
// ---------------------------------------------------------------------------

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/**
 * The runtime stores byte values with trailing zeros stripped, so a 32-byte
 * value whose tail is padding appears in a transcript under its trimmed form.
 */
const encoded = (bytes: Uint8Array): string => {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return hex(bytes.subarray(0, end));
};

/** Both forms a 32-byte value can take in a transcript. */
const encodingsOfBytes = (bytes: Uint8Array): string[] => [
  ...new Set([hex(bytes), encoded(bytes)]),
];

/** The byte encodings an amount would be published as. */
const encodingsOfAmount = (value: bigint): string[] =>
  bigIntToValue(value).map(hex);

/** The atoms an account is published as: the flag, then each arm. */
const encodingsOfAccount = (account: Identifier): string[] => [
  account.is_left ? '01' : '',
  encoded(account.left),
  encoded(account.right.bytes),
];

/** Every byte string appearing anywhere in a transcript or aligned value. */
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
const shapeOf = (transcript: Op<AlignedValue>[]): string[] =>
  transcript.map(opKind);

/** The values pushed for storage, which is every value a write publishes. */
const storedOf = (transcript: Op<AlignedValue>[]): string[] =>
  transcript
    .filter(
      (op) =>
        opKind(op) === 'push' &&
        (op as { push: { storage: boolean } }).push.storage,
    )
    .flatMap((op) => bytesIn((op as { push: unknown }).push));

const insertsIn = (transcript: Op<AlignedValue>[]): number =>
  shapeOf(transcript).filter((kind) => kind === 'ins').length;

/** Whether a field value appears in `published` under any of its encodings. */
const fieldAppearsIn = (published: string[], value: bigint): boolean =>
  bigIntToValue(value)
    .map(hex)
    .some((encoding) => published.includes(encoding));

/** Bytes 0 to 15 and 16 to 31 of a key, each read little-endian. */
const limbsOf = (bytes: Uint8Array): bigint[] =>
  [bytes.subarray(0, 16), bytes.subarray(16, 32)].map((half) =>
    half.reduceRight((acc, byte) => (acc << 8n) | BigInt(byte), 0n),
  );

/**
 * The atoms a `_blocked` key publishes: `is_left` (true), the nullifier, then
 * the zero right arm, trimmed to empty.
 */
const blockedKey = (nullifier: Uint8Array): string[] => [
  '01',
  encoded(nullifier),
  '',
];

/** The path an `idx` op addresses, one `.`-joined index per level, or undefined. */
const cellOf = (op: Op<AlignedValue>): string | undefined =>
  opKind(op) === 'idx'
    ? (op as { idx: { path: unknown[] } }).idx.path
        .map((step) => bytesIn(step).join(''))
        .join('.')
    : undefined;

/** Whether `op` pushes a key to look up, not a value to store. */
const isKeyPush = (op: Op<AlignedValue> | undefined): boolean =>
  op !== undefined &&
  opKind(op) === 'push' &&
  !(op as { push: { storage: boolean } }).push.storage;

/** The key below `cell` of each `idx` that descends past it, as published. */
const nestedUnder = (transcript: Op<AlignedValue>[], cell: string): string[] =>
  transcript.flatMap((op) => {
    const path = cellOf(op);
    return path?.startsWith(`${cell}.`) ? [path.slice(cell.length + 1)] : [];
  });

/**
 * The values each keyed access to `cell` publishes: the key pushed after the
 * `idx`, then the result its `popeq` pins. Inserts push no result.
 */
const accessesOf = (transcript: Op<AlignedValue>[], cell: string): string[][] =>
  transcript.flatMap((op, i) => {
    const following = transcript.slice(i + 1, i + 4);
    if (cellOf(op) !== cell || !isKeyPush(following[0])) return [];
    const popeq = following.find((next) => opKind(next) === 'popeq');
    return [
      [
        ...bytesIn(following[0]),
        ...(following[1] === 'member' && popeq !== undefined
          ? bytesIn(popeq)
          : []),
      ],
    ];
  });

/**
 * Indices of the mock's nineteen slots, as published. The ledger nests: group
 * `''` holds the preset's salts and its block and auditor revisions, group
 * `01` the other fifteen.
 */
const CELL_INDICES = [
  '',
  '01',
  '02',
  '03',
  '04',
  '05',
  '06',
  '07',
  '08',
  '09',
  '0a',
  '0b',
  '0c',
  '0d',
  '0e',
];

/** The published path of `Blocklist`'s `_blocked`. */
const BLOCKED_CELL = '01.0c';

/** The published path of the audit module's `_auditTrails`. */
const AUDIT_CELL = '01.0d';

/** The published path of the delivery module's `_deliveries`, the last slot. */
const DELIVERY_CELL = '01.0e';

/** The atoms an audit key is published as: `x`, then `y`. */
const encodingsOfPoint = (point: JubjubPoint): string[] => [
  ...bigIntToValue(point.x).map(hex),
  ...bigIntToValue(point.y).map(hex),
];

/**
 * What a handover may publish on its own account: the cell indices and the
 * preset and `Ownable` values the ledger held before the call.
 */
const publicBefore = (state: Ledger): string[] => [
  ...CELL_INDICES,
  encoded(state.Token__issuerSalt),
  encoded(state.Token__noteSalt),
  state.Token__isInitialized ? '01' : '',
  ...encodingsOfAccount(state.Token__owner),
  ...encodingsOfAmount(state.Token__ownerRevision),
];

/** Published values the allowed set does not account for. */
const unaccounted = (trace: Trace, allowed: string[]): string[] =>
  bytesIn(trace.transcript).filter((value) => !allowed.includes(value));

/** Asserts neither `secret` nor its note key was published. */
const expectSecretAbsent = (trace: Trace, secret: Uint8Array): void => {
  const published = bytesIn(trace.transcript);
  for (const form of [
    ...encodingsOfBytes(secret),
    encoded(preset.deriveIdentifier(NOTE_SALT, secret).left),
  ]) {
    expect(published).not.toContain(form);
  }
};

/** The preset's and `Ownable`'s cells, in a form `toStrictEqual` compares. */
const cellsOf = (state: Ledger) => ({
  issuerSalt: hex(state.Token__issuerSalt),
  noteSalt: hex(state.Token__noteSalt),
  initialized: state.Token__isInitialized,
  owner: state.Token__owner,
  ownerRevision: state.Token__ownerRevision,
  auditorRevision: state.Token__auditorRevision,
  blockRevisions: [...state.Token__blockRevisions].map(
    ([nullifier, revision]) => [hex(nullifier), revision] as const,
  ),
});

/**
 * Digest-width values a transcript publishes. Not an exact 32 bytes: the
 * runtime zero-trims, so a key whose edge byte is zero arrives a byte short.
 */
const DIGEST_MIN_HEX = 56;

/** A published value's width, with every digest counted alike. */
const widthOf = (bytes: string): number =>
  bytes.length >= DIGEST_MIN_HEX ? DIGEST_MIN_HEX : bytes.length;

/** The byte strings that move between two otherwise identical runs. */
const drift = (a: Trace, b: Trace): string[] => {
  const left = bytesIn(a.transcript);
  const right = bytesIn(b.transcript);
  expect(left).toHaveLength(right.length);
  return left.filter((value, i) => value !== right[i]);
};

const anySecret = () =>
  fc
    .uint8Array({ minLength: 32, maxLength: 32 })
    .filter((sk) => sk.some((byte) => byte !== 0));

const PRESET_SOURCE = readFileSync(
  new URL('../CustodialConfidentialNoteFungibleToken.compact', import.meta.url),
  'utf8',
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
// What reaches the public transcript
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'CustodialConfidentialNoteFungibleToken privacy: the public transcript',
  () => {
    // The positive control is the issuer id: the gate reads it, so it must be
    // findable where the secret was not.
    it('should not carry the issuer secret through a gated mint', async () => {
      const probe = await Probe.create();
      const [, trace] = await probe.mint(ALICE, 100n);

      expectSecretAbsent(trace, ISSUER_SK);
      expect(bytesIn(trace.transcript)).toContain(
        encoded(preset.deriveIdentifier(ISSUER_SALT, ISSUER_SK).left),
      );
      expect(bytesIn(trace.input)).toContain(encoded(ISSUER_SK));
    });

    it('should publish nothing from the issuer secret on a mint, for any secret', async () => {
      await fc.assert(
        fc.asyncProperty(anySecret(), async (secret) => {
          const probe = await Probe.create(secret, [ALICE]);
          const [, trace] = await probe.mint(ALICE, 100n);

          expectSecretAbsent(trace, secret);
        }),
        { numRuns: 10 },
      );
    }, 60_000);

    // The issuer's note key is its account under the note salt. A mint to it
    // publishes the issuer id and still leaves the note key off the wire.
    it('should not publish the issuer note key when the issuer mints to itself', async () => {
      const noteKey = preset.deriveIdentifier(NOTE_SALT, ISSUER_SK);
      const probe = await Probe.create(ISSUER_SK, [noteKey]);
      const [, trace] = await probe.mint(noteKey, 100n);

      expectSecretAbsent(trace, ISSUER_SK);
    });

    it('should publish only the new owner and owner revision beyond the prior ledger on handover', async () => {
      await fc.assert(
        fc.asyncProperty(anySecret(), anySecret(), async (secret, next) => {
          const probe = await Probe.create(secret, []);
          const before = probe.state;
          const newOwner = preset.deriveIdentifier(ISSUER_SALT, next);
          const [, trace] = await probe.transferOwnership(newOwner);
          const revision = encodingsOfAmount(before.Token__ownerRevision + 1n);

          expect(storedOf(trace.transcript)).toStrictEqual([
            ...revision,
            ...encodingsOfAccount(newOwner),
          ]);
          expect(
            unaccounted(trace, [
              ...publicBefore(before),
              ...revision,
              ...encodingsOfAccount(newOwner),
            ]),
          ).toStrictEqual([]);
          expectSecretAbsent(trace, secret);
          expectSecretAbsent(trace, next);
        }),
        { numRuns: 10 },
      );
    });

    // Multi-byte amounts: a one-byte amount could match a cell index.
    it('should not carry the minted amount', async () => {
      const probe = await Probe.create();
      const [, trace] = await probe.mint(ALICE, 1000n);
      const published = bytesIn(trace.transcript);

      for (const encoding of encodingsOfAmount(1000n)) {
        expect(published).not.toContain(encoding);
      }
    });

    it('should not carry the input, transferred or change amount', async () => {
      const probe = await Probe.create();
      const [note] = await probe.mint(ALICE, 1000n);
      probe.actAs(ALICE_SK);
      const [, trace] = await probe.transfer(BOB, 300n, note);
      const published = bytesIn(trace.transcript);

      for (const amount of [1000n, 300n, 700n]) {
        for (const encoding of encodingsOfAmount(amount)) {
          expect(published).not.toContain(encoding);
        }
      }
    });

    it.each([
      {
        circuit: 'transfer',
        spend: (probe: Probe, note: Note) => probe.transfer(BOB, 30n, note),
      },
      {
        circuit: 'burn',
        spend: (probe: Probe, note: Note) => probe.burn(30n, note),
      },
    ])(
      'should not read the issuer id or the issuer salt in a $circuit',
      async ({ spend }) => {
        const [probe, note] = await aliceHolding();
        const [, trace] = await spend(probe, note);
        const published = bytesIn(trace.transcript);

        expect(published).toContain(encoded(NOTE_SALT));
        expect(published).not.toContain(encoded(ISSUER_SALT));
        expect(published).not.toContain(
          encoded(preset.deriveIdentifier(ISSUER_SALT, ISSUER_SK).left),
        );
      },
    );

    it.each([
      {
        circuit: 'transfer',
        spend: (probe: Probe, note: Note) => probe.transfer(BOB, 30n, note),
      },
      {
        circuit: 'burn',
        spend: (probe: Probe, note: Note) => probe.burn(30n, note),
      },
    ])(
      "should carry the holder's secret on the private side only in a $circuit",
      async ({ spend }) => {
        const [probe, note] = await aliceHolding();
        const [, trace] = await spend(probe, note);

        expectSecretAbsent(trace, ALICE_SK);
        expect(bytesIn(trace.transcript)).not.toContain(encoded(BOB.left));
        expect(bytesIn(trace.input)).toContain(encoded(ALICE_SK));
      },
    );
  },
);

// ---------------------------------------------------------------------------
// What a call writes
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'CustodialConfidentialNoteFungibleToken privacy: what a call writes',
  () => {
    it('should write two cells, the owner revision and the owner, on handover', async () => {
      const probe = await Probe.create();
      const before = cellsOf(probe.state);
      const [, trace] = await probe.transferOwnership(SUCCESSOR);

      // Both sit in the second slot group: each is one insert into the group
      // and one of the group into the root.
      expect(insertsIn(trace.transcript)).toBe(4);
      expect(cellsOf(probe.state)).toStrictEqual({
        ...before,
        owner: SUCCESSOR,
        ownerRevision: 1n,
      });
    });

    it.each([
      {
        circuit: 'addAuditor',
        call: (probe: Probe) => probe.addAuditor(CALLER_ENC_PK),
        changed: { auditorRevision: 2n },
      },
      {
        circuit: 'removeAuditor',
        call: (probe: Probe) => probe.removeAuditor(AUDIT_KEY),
        changed: { auditorRevision: 2n },
      },
      {
        circuit: 'block',
        call: (probe: Probe) => probe.block(NULLIFIER),
        changed: { blockRevisions: [[hex(NULLIFIER), 1n] as const] },
      },
      {
        circuit: 'unblock',
        call: (probe: Probe) => probe.unblock(NULLIFIER),
        changed: { blockRevisions: [[hex(NULLIFIER), 1n] as const] },
      },
    ])(
      'should write only its own revision among the preset cells on $circuit',
      async ({ call, changed }) => {
        const probe = await Probe.create();
        const before = cellsOf(probe.state);

        await call(probe);

        expect(cellsOf(probe.state)).toStrictEqual({ ...before, ...changed });
      },
    );

    it('should leave the salts, the owner and the revisions untouched on mint, transfer, burn, seize, allow and disallow', async () => {
      const [probe, note] = await aliceHolding();
      const before = cellsOf(probe.state);

      const [[out, change]] = await probe.transfer(BOB, 30n, note);
      await probe.seize(change, RECOVERY);
      probe.actAs(secretKey('BOB'));
      await probe.burn(10n, out);
      probe.actAs(ISSUER_SK);
      await probe.mint(BOB, 5n);
      await probe.allow(CAROL);
      await probe.disallow(CAROL);

      expect(cellsOf(probe.state)).toStrictEqual(before);
    });
  },
);

// ---------------------------------------------------------------------------
// The allowlist and the blocklist
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'CustodialConfidentialNoteFungibleToken privacy: the allowlist and the blocklist',
  () => {
    it.each([
      {
        circuit: 'mint',
        call: async (): Promise<[Probe, Trace]> => {
          const probe = await Probe.create();
          return [probe, (await probe.mint(BOB, 5n))[1]];
        },
      },
      {
        circuit: 'transfer',
        call: async (): Promise<[Probe, Trace]> => {
          const [probe, note] = await aliceHolding();
          return [probe, (await probe.transfer(BOB, 30n, note))[1]];
        },
      },
      {
        circuit: 'seize',
        call: async (): Promise<[Probe, Trace]> => {
          const [probe, note] = await aliceHolding();
          return [probe, (await probe.seize(note, BOB))[1]];
        },
      },
    ])(
      'should publish an allowlist root and neither the recipient nor its leaf in a $circuit',
      async ({ call }) => {
        const [probe, trace] = await call();
        const published = bytesIn(trace.transcript);
        const leaf = preset.leafOf(BOB);

        expect(
          fieldAppearsIn(published, probe.state.Token__allowed.root().field),
        ).toBe(true);
        expect(published).not.toContain(encoded(BOB.left));
        expect(published).not.toContain(hex(leaf));
        expect(published).not.toContain(encoded(leaf));
      },
    );

    it.each([
      {
        circuit: 'transfer',
        spend: (probe: Probe, note: Note) => probe.transfer(BOB, 30n, note),
      },
      {
        circuit: 'burn',
        spend: (probe: Probe, note: Note) => probe.burn(30n, note),
      },
    ])(
      'should publish an allowlist root and neither the caller nor its leaf in a $circuit',
      async ({ spend }) => {
        const [probe, note] = await aliceHolding();
        const [, trace] = await spend(probe, note);
        const published = bytesIn(trace.transcript);
        const leaf = preset.leafOf(ALICE);

        expect(
          fieldAppearsIn(published, probe.state.Token__allowed.root().field),
        ).toBe(true);
        expect(published).not.toContain(encoded(ALICE.left));
        expect(published).not.toContain(hex(leaf));
        expect(published).not.toContain(encoded(leaf));
      },
    );

    // A transfer fetches both paths from one state, so it shows one root twice.
    it.each([
      {
        circuit: 'mint',
        reads: 1,
        times: 'once',
        call: async (): Promise<[Probe, Trace]> => {
          const probe = await Probe.create();
          return [probe, (await probe.mint(BOB, 5n))[1]];
        },
      },
      {
        circuit: 'transfer',
        reads: 2,
        times: 'twice',
        call: async (): Promise<[Probe, Trace]> => {
          const [probe, note] = await aliceHolding();
          return [probe, (await probe.transfer(BOB, 30n, note))[1]];
        },
      },
      {
        circuit: 'burn',
        reads: 1,
        times: 'once',
        call: async (): Promise<[Probe, Trace]> => {
          const [probe, note] = await aliceHolding();
          return [probe, (await probe.burn(30n, note))[1]];
        },
      },
      {
        circuit: 'seize',
        reads: 1,
        times: 'once',
        call: async (): Promise<[Probe, Trace]> => {
          const [probe, note] = await aliceHolding();
          return [probe, (await probe.seize(note, BOB))[1]];
        },
      },
    ])(
      'should publish the current allowlist root $times in a $circuit',
      async ({ call, reads }) => {
        const [probe, trace] = await call();
        const root = bigIntToValue(probe.state.Token__allowed.root().field).map(
          hex,
        );

        expect(
          bytesIn(trace.transcript).filter((value) => root.includes(value)),
        ).toHaveLength(reads);
      },
    );

    it.each([
      {
        circuit: 'transfer',
        spend: (probe: Probe, note: Note) => probe.transfer(BOB, 30n, note),
      },
      {
        circuit: 'burn',
        spend: (probe: Probe, note: Note) => probe.burn(30n, note),
      },
    ])(
      "should read the blocked set only under the note's nullifier in a $circuit",
      async ({ spend }) => {
        const [probe, note] = await aliceHolding();
        const [, trace] = await spend(probe, note);

        // One lookup: the nullifier's key, then "not blocked" (false, trimmed
        // to empty).
        expect(accessesOf(trace.transcript, BLOCKED_CELL)).toStrictEqual([
          [...blockedKey(preset.nullifierOf(note)), ''],
        ]);
      },
    );

    it('should publish the leaf and not the account on allow', async () => {
      const probe = await Probe.create();
      const [, trace] = await probe.allow(CAROL);
      const published = bytesIn(trace.transcript);

      expect(published).toContain(hex(preset.leafOf(CAROL)));
      expect(published).not.toContain(encoded(CAROL.left));
    });

    it('should publish the nullifier on block', async () => {
      const [probe, note] = await aliceHolding();
      probe.actAs(ISSUER_SK);
      const nullifier = preset.nullifierOf(note);

      const [, trace] = await probe.block(nullifier);

      expect(accessesOf(trace.transcript, BLOCKED_CELL)).toStrictEqual([
        blockedKey(nullifier),
      ]);
    });
  },
);

// ---------------------------------------------------------------------------
// The audit records and seize
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'CustodialConfidentialNoteFungibleToken privacy: the audit records and seize',
  () => {
    // Above 2^64, so no cell index, tree index or counter shares an encoding.
    const HELD = 10n ** 21n + 1n;
    const SENT = 3n * 10n ** 20n;

    /** Each note-creating circuit with the owners of the notes it creates. */
    const CREATING: ReadonlyArray<{
      circuit: string;
      call: () => Promise<[Probe, Trace, Note[]]>;
      owners: Identifier[];
      /** Records written before the call: the opening mint of `aliceHolding`. */
      armed: number;
    }> = [
      {
        circuit: 'mint',
        call: async () => {
          const probe = await Probe.create();
          const [note, trace] = await probe.mint(BOB, HELD);
          return [probe, trace, [note]];
        },
        owners: [BOB],
        armed: 0,
      },
      {
        circuit: 'transfer',
        call: async () => {
          const [probe, note] = await aliceHolding(HELD);
          const [[out, change], trace] = await probe.transfer(BOB, SENT, note);
          return [probe, trace, [out, change]];
        },
        owners: [BOB, ALICE],
        armed: 1,
      },
      {
        circuit: 'burn',
        call: async () => {
          const [probe, note] = await aliceHolding(HELD);
          const [change, trace] = await probe.burn(SENT, note);
          return [probe, trace, [change]];
        },
        owners: [ALICE],
        armed: 1,
      },
      {
        circuit: 'seize',
        call: async () => {
          const [probe, note] = await aliceHolding(HELD);
          const [seized, trace] = await probe.seize(note, RECOVERY);
          return [probe, trace, [seized]];
        },
        owners: [RECOVERY],
        armed: 1,
      },
    ];

    // One `member` read per record, each under the passed key and pinning
    // "registered" (true), then one push to that key's list.
    it.each(CREATING)(
      'should read the auditor registry only under the passed key in a $circuit',
      async ({ call, owners }) => {
        const [, trace] = await call();

        expect(accessesOf(trace.transcript, AUDIT_CELL)).toStrictEqual(
          owners.map(() => [...encodingsOfPoint(AUDIT_KEY), '01']),
        );
        expect(nestedUnder(trace.transcript, AUDIT_CELL)).toStrictEqual(
          owners.map(() => encodingsOfPoint(AUDIT_KEY).join('')),
        );
      },
    );

    it.each(CREATING)(
      'should add one record per new note and publish no owner, value or nonce in a $circuit',
      async ({ call, owners, armed }) => {
        const [probe, trace, notes] = await call();
        const published = bytesIn(trace.transcript);
        const records = [...probe.state.Token__auditTrails.lookup(AUDIT_KEY)];

        expect(records).toHaveLength(armed + notes.length);
        for (const record of records.slice(0, notes.length)) {
          expect(fieldAppearsIn(published, record.valueCt)).toBe(true);
          expect(fieldAppearsIn(published, record.ownerHiCt)).toBe(true);
        }
        for (const owner of owners) {
          expect(published).not.toContain(encoded(owner.left));
          for (const limb of limbsOf(owner.left)) {
            expect(fieldAppearsIn(published, limb)).toBe(false);
          }
        }
        for (const note of notes) {
          expect(fieldAppearsIn(published, note.value)).toBe(false);
          expect(fieldAppearsIn(published, note.nonce)).toBe(false);
        }
      },
    );

    it('should publish the seized nullifier and neither the target nor the recovery account', async () => {
      const [probe, note] = await aliceHolding();
      const [, trace] = await probe.seize(note, RECOVERY);
      const published = bytesIn(trace.transcript);

      expect(published).toContain(encoded(preset.nullifierOf(note)));
      for (const account of [ALICE, RECOVERY]) {
        expect(published).not.toContain(encoded(account.left));
        for (const limb of limbsOf(account.left)) {
          expect(fieldAppearsIn(published, limb)).toBe(false);
        }
      }
      expectSecretAbsent(trace, ISSUER_SK);
    });

    it.each([
      {
        circuit: 'addAuditor',
        call: (probe: Probe, key: JubjubPoint) => probe.addAuditor(key),
      },
      {
        circuit: 'removeAuditor',
        call: (probe: Probe, key: JubjubPoint) => probe.removeAuditor(key),
      },
    ])('should publish the key on $circuit', async ({ circuit, call }) => {
      const probe = await Probe.create();
      const key = ecMulGenerator(999888777666555n);
      if (circuit === 'removeAuditor') await probe.addAuditor(key);

      const [, trace] = await call(probe, key);
      const published = bytesIn(trace.transcript);

      for (const atom of encodingsOfPoint(key)) {
        expect(published).toContain(atom);
      }
      expectSecretAbsent(trace, ISSUER_SK);
    });

    it('should leave the auditor registry untouched on mint, transfer, burn and seize', async () => {
      const [probe, note] = await aliceHolding();
      const registry = () => ({
        size: probe.state.Token__auditTrails.size(),
        member: probe.state.Token__auditTrails.member(AUDIT_KEY),
      });
      const before = registry();

      const [[out, change]] = await probe.transfer(BOB, 30n, note);
      expect(registry()).toStrictEqual(before);
      probe.actAs(secretKey('BOB'));
      await probe.burn(10n, out);
      expect(registry()).toStrictEqual(before);
      probe.actAs(ALICE_SK);
      await probe.seize(change, RECOVERY);
      expect(registry()).toStrictEqual(before);
      await probe.mint(BOB, 5n);
      expect(registry()).toStrictEqual(before);
    });
  },
);

// ---------------------------------------------------------------------------
// The delivery feed
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'CustodialConfidentialNoteFungibleToken privacy: the delivery feed',
  () => {
    // Above 2^64, so no cell index, tree index or counter shares an encoding.
    const HELD = 10n ** 21n + 1n;
    const SENT = 3n * 10n ** 20n;

    /** Each note-creating circuit, with the owner and key of each new note. */
    const CREATING: ReadonlyArray<{
      circuit: string;
      call: () => Promise<[Probe, Trace, Note[]]>;
      owners: Identifier[];
      keys: JubjubPoint[];
      /** Entries written before the call: the opening mint of `aliceHolding`. */
      armed: bigint;
    }> = [
      {
        circuit: 'mint',
        call: async () => {
          const probe = await Probe.create();
          const [note, trace] = await probe.mint(BOB, HELD);
          return [probe, trace, [note]];
        },
        owners: [BOB],
        keys: [ENC_PK],
        armed: 0n,
      },
      {
        circuit: 'transfer',
        call: async () => {
          const [probe, note] = await aliceHolding(HELD);
          const [[out, change], trace] = await probe.transfer(BOB, SENT, note);
          return [probe, trace, [out, change]];
        },
        owners: [BOB, ALICE],
        keys: [ENC_PK, CALLER_ENC_PK],
        armed: 1n,
      },
      {
        circuit: 'burn',
        call: async () => {
          const [probe, note] = await aliceHolding(HELD);
          const [change, trace] = await probe.burn(SENT, note);
          return [probe, trace, [change]];
        },
        owners: [ALICE],
        keys: [CALLER_ENC_PK],
        armed: 1n,
      },
      {
        circuit: 'seize',
        call: async () => {
          const [probe, note] = await aliceHolding(HELD);
          const [seized, trace] = await probe.seize(note, RECOVERY);
          return [probe, trace, [seized]];
        },
        owners: [RECOVERY],
        keys: [ENC_PK],
        armed: 1n,
      },
    ];

    it.each(CREATING)(
      'should add one entry per new note in a $circuit',
      async ({ call, armed }) => {
        const [probe, trace, notes] = await call();

        expect(
          trace.transcript.some((op) => cellOf(op) === DELIVERY_CELL),
        ).toBe(true);
        expect(probe.state.Token__deliveries.length()).toBe(
          armed + BigInt(notes.length),
        );
      },
    );

    it.each(CREATING)(
      'should publish each entry and no owner, key, value or nonce in a $circuit',
      async ({ call, owners, keys }) => {
        const [probe, trace, notes] = await call();
        const published = bytesIn(trace.transcript);
        const entryAtoms = [...probe.state.Token__deliveries]
          .slice(0, notes.length)
          .flatMap((entry) => [
            entry.ephemeralPk.x,
            entry.ephemeralPk.y,
            entry.valueCt,
            entry.nonceCt,
          ]);

        for (const atom of entryAtoms) {
          expect(fieldAppearsIn(published, atom)).toBe(true);
        }
        for (const owner of owners) {
          expect(published).not.toContain(encoded(owner.left));
        }
        for (const key of keys) {
          for (const atom of encodingsOfPoint(key)) {
            expect(published).not.toContain(atom);
          }
          expect(entryAtoms).not.toContain(key.x);
          expect(entryAtoms).not.toContain(key.y);
        }
        for (const note of notes) {
          expect(fieldAppearsIn(published, note.value)).toBe(false);
          expect(fieldAppearsIn(published, note.nonce)).toBe(false);
          expect(entryAtoms).not.toContain(note.value);
          expect(entryAtoms).not.toContain(note.nonce);
        }
      },
    );
  },
);

// ---------------------------------------------------------------------------
// Indistinguishability: the shape does not depend on the secrets
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'CustodialConfidentialNoteFungibleToken privacy: indistinguishability',
  () => {
    const mintTrace = async (issuer: Uint8Array): Promise<Trace> =>
      (await (await Probe.create(issuer, [ALICE])).mint(ALICE, 100n))[1];

    const handoverTrace = async (
      issuer: Uint8Array,
      next: Uint8Array,
    ): Promise<Trace> =>
      (
        await (
          await Probe.create(issuer, [])
        ).transferOwnership(preset.deriveIdentifier(ISSUER_SALT, next))
      )[1];

    const transferTrace = async (holder: Uint8Array): Promise<Trace> => {
      const holderKey = preset.deriveIdentifier(NOTE_SALT, holder);
      const probe = await Probe.create(ISSUER_SK, [holderKey, BOB]);
      const [note] = await probe.mint(holderKey, 100n);
      probe.actAs(holder);
      return (await probe.transfer(BOB, 30n, note))[1];
    };

    /** A mint of `value` to the listed `recipientPk` on a fresh deployment. */
    const mintTraceTo = async (
      recipientPk: Identifier,
      value: bigint,
    ): Promise<Trace> =>
      (
        await (
          await Probe.create(ISSUER_SK, [recipientPk])
        ).mint(recipientPk, value)
      )[1];

    /** A transfer of `value` to the listed `recipientPk` out of an identical 1000 note. */
    const transferTraceTo = async (
      recipientPk: Identifier,
      value: bigint,
    ): Promise<Trace> => {
      const probe = await Probe.create(ISSUER_SK, [ALICE, recipientPk]);
      const [note] = await probe.mint(ALICE, 1000n);
      probe.actAs(ALICE_SK);
      return (await probe.transfer(recipientPk, value, note))[1];
    };

    /** Any `Uint<128>`, so the generated values straddle encoding widths. */
    const anyAmount = () => fc.bigInt({ min: 0n, max: (1n << 128n) - 1n });

    /** An amount the 1000 input note can pay. */
    const payableAmount = () => fc.bigInt({ min: 0n, max: 1000n });

    const anyNoteKey = () =>
      anySecret().map((sk) => preset.deriveIdentifier(NOTE_SALT, sk));

    const expectSameShape = (left: Trace, right: Trace): void => {
      expect(shapeOf(left.transcript)).toStrictEqual(shapeOf(right.transcript));
      expect(bytesIn(left.transcript).map(widthOf)).toStrictEqual(
        bytesIn(right.transcript).map(widthOf),
      );
    };

    it('should mint with the same transcript shape and widths for any issuer', async () => {
      await fc.assert(
        fc.asyncProperty(anySecret(), anySecret(), async (a, b) => {
          expectSameShape(await mintTrace(a), await mintTrace(b));
        }),
        { numRuns: 10 },
      );
    }, 60_000);

    // Same seed, recipient and value, so the note is byte-identical: what moves
    // is the gate's two reads of the owner.
    it('should move only the owner reads between two issuers', async () => {
      await fc.assert(
        fc.asyncProperty(anySecret(), anySecret(), async (a, b) => {
          fc.pre(hex(a) !== hex(b));

          const moved = drift(await mintTrace(a), await mintTrace(b));
          const owner = encoded(preset.deriveIdentifier(ISSUER_SALT, a).left);

          expect(moved).toStrictEqual([owner, owner]);
        }),
        { numRuns: 10 },
      );
    }, 60_000);

    it('should hand over with the same transcript shape and widths for any secrets', async () => {
      await fc.assert(
        fc.asyncProperty(
          anySecret(),
          anySecret(),
          anySecret(),
          anySecret(),
          async (a, nextA, b, nextB) => {
            expectSameShape(
              await handoverTrace(a, nextA),
              await handoverTrace(b, nextB),
            );
          },
        ),
        { numRuns: 10 },
      );
    }, 60_000);

    it('should move only the owner reads and the new owner between two handovers', async () => {
      await fc.assert(
        fc.asyncProperty(
          anySecret(),
          anySecret(),
          anySecret(),
          anySecret(),
          async (a, nextA, b, nextB) => {
            fc.pre(hex(a) !== hex(b) && hex(nextA) !== hex(nextB));

            const moved = drift(
              await handoverTrace(a, nextA),
              await handoverTrace(b, nextB),
            );
            const owner = encoded(preset.deriveIdentifier(ISSUER_SALT, a).left);

            expect(moved).toStrictEqual([
              owner,
              owner,
              encoded(preset.deriveIdentifier(ISSUER_SALT, nextA).left),
            ]);
          },
        ),
        { numRuns: 10 },
      );
    }, 60_000);

    it('should transfer with the same transcript shape and widths for any holder', async () => {
      await fc.assert(
        fc.asyncProperty(anySecret(), anySecret(), async (a, b) => {
          expectSameShape(await transferTrace(a), await transferTrace(b));
        }),
        { numRuns: 10 },
      );
    }, 60_000);

    it('should mint with the same transcript shape and widths for any amount', async () => {
      await fc.assert(
        fc.asyncProperty(anyAmount(), anyAmount(), async (a, b) => {
          expectSameShape(
            await mintTraceTo(ALICE, a),
            await mintTraceTo(ALICE, b),
          );
        }),
        { numRuns: 10 },
      );
    }, 60_000);

    it('should mint with the same transcript shape and widths for any recipient', async () => {
      await fc.assert(
        fc.asyncProperty(anyNoteKey(), anyNoteKey(), async (a, b) => {
          expectSameShape(
            await mintTraceTo(a, 1000n),
            await mintTraceTo(b, 1000n),
          );
        }),
        { numRuns: 10 },
      );
    }, 60_000);

    it('should transfer with the same transcript shape and widths for any amount', async () => {
      await fc.assert(
        fc.asyncProperty(payableAmount(), payableAmount(), async (a, b) => {
          expectSameShape(
            await transferTraceTo(BOB, a),
            await transferTraceTo(BOB, b),
          );
        }),
        { numRuns: 10 },
      );
    }, 60_000);

    it('should transfer with the same transcript shape and widths for any recipient', async () => {
      await fc.assert(
        fc.asyncProperty(anyNoteKey(), anyNoteKey(), async (a, b) => {
          expectSameShape(
            await transferTraceTo(a, 300n),
            await transferTraceTo(b, 300n),
          );
        }),
        { numRuns: 10 },
      );
    }, 60_000);
  },
);

// ---------------------------------------------------------------------------
// The disclose surface
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'CustodialConfidentialNoteFungibleToken privacy: the disclose surface',
  () => {
    // Every crossing of the privacy boundary is one `disclose()`. Pinning the
    // exact set means a new one fails a test instead of relying on review.
    it('should disclose only at the reviewed sites', () => {
      const sites = codeLines(PRESET_SOURCE).filter((line) =>
        line.includes('disclose('),
      );

      expect(sites).toStrictEqual([
        '_issuerSalt = disclose(issuerSalt);',
        '_noteSalt = disclose(noteSalt);',
        'const key = disclose(nullifier);',
      ]);
    });

    it('should not disclose a witness value directly', () => {
      expect(PRESET_SOURCE).not.toMatch(/disclose\(\s*wit_/);
    });

    // Every assert spans two lines, so the scan joins the code into one string.
    it('should fail every assert with a fixed message under the module prefix', () => {
      const code = codeLines(PRESET_SOURCE).join('\n');
      const calls = code.match(/\bassert\(/g) ?? [];
      const messages = [
        ...code.matchAll(/\bassert\([^;]*?,\s*"([^"]*)"\s*\);/g),
      ].map(([, message]) => message);

      expect(calls).toHaveLength(13);
      expect(messages).toStrictEqual([
        'CustodialConfidentialNoteFungibleToken: issuer salt must not be zero',
        'CustodialConfidentialNoteFungibleToken: note salt must not be zero',
        'CustodialConfidentialNoteFungibleToken: salts must differ',
        'CustodialConfidentialNoteFungibleToken: contract recipients not supported',
        'CustodialConfidentialNoteFungibleToken: invalid recipient',
        'CustodialConfidentialNoteFungibleToken: contract recipients not supported',
        'CustodialConfidentialNoteFungibleToken: invalid recipient',
        'CustodialConfidentialNoteFungibleToken: contract not initialized',
        'CustodialConfidentialNoteFungibleToken: note blocked',
        'CustodialConfidentialNoteFungibleToken: contract not initialized',
        'CustodialConfidentialNoteFungibleToken: note blocked',
        'CustodialConfidentialNoteFungibleToken: contract recipients not supported',
        'CustodialConfidentialNoteFungibleToken: invalid recipient',
      ]);
    });

    // The slot is hashed into each record's ephemeral: one distinct slot per
    // new note, in source order.
    it('should record each new note under its own slot', () => {
      const slots = [
        ...codeLines(PRESET_SOURCE)
          .join(' ')
          .matchAll(
            /Audit__record\([^;]*?pad\(32, "([^"]+)"\),\s*secretSeed\);/g,
          ),
      ].map(([, slot]) => slot);

      expect(slots).toStrictEqual([
        'Custodial:mint',
        'Custodial:transfer:out',
        'Custodial:transfer:change',
        'Custodial:burn:change',
        'Custodial:seize',
      ]);
    });

    // One unconditional delivery per new note, under a slot no record uses.
    it('should deliver each new note under its own slot', () => {
      const code = codeLines(PRESET_SOURCE).join(' ');
      const slotsOf = (call: string): string[] =>
        [
          ...code.matchAll(
            new RegExp(
              `${call}\\([^;]*?pad\\(32, "([^"]+)"\\),\\s*secretSeed\\);`,
              'g',
            ),
          ),
        ].map(([, slot]) => slot);

      expect(slotsOf('Delivery__deliver')).toStrictEqual([
        'Custodial:delivery:mint',
        'Custodial:delivery:out',
        'Custodial:delivery:change',
        'Custodial:delivery:burn:change',
        'Custodial:delivery:seize',
      ]);
      expect(
        slotsOf('Delivery__deliver').filter((slot) =>
          slotsOf('Audit__record').includes(slot),
        ),
      ).toStrictEqual([]);
    });

    // A conditional write would make the presence of a write a private
    // predicate's shadow. The one branch reads public state under a disclosed
    // key and gates no write.
    it('should branch only on whether a nullifier has a block revision, and never loop', () => {
      const branching = codeLines(PRESET_SOURCE).filter(
        (line) =>
          /\bif\s*\(/.test(line) ||
          /\bfor\s*\(/.test(line) ||
          /\?[^?]*:/.test(line),
      );

      expect(branching).toStrictEqual([
        'const revision = _blockRevisions.member(key) ? _blockRevisions.lookup(key) : 0;',
      ]);
    });
  },
);

// ---------------------------------------------------------------------------
// Ground truth: the transaction as the chain stored it
// ---------------------------------------------------------------------------

/**
 * Secrets are high-entropy so a short encoding cannot match proof bytes by
 * chance, and there is no differential layer: two real transactions differ in
 * proofs, fees and wallet nonces whatever the circuit does. Run single-worker
 * (`MIDNIGHT_LIVE_WORKERS=1`).
 */
describe.runIf(isLiveBackend())(
  'CustodialConfidentialNoteFungibleToken privacy: the published transaction',
  () => {
    const liveSecret = (): Uint8Array => new Uint8Array(randomBytes(32));

    const wireOf = async (
      token: CustodialConfidentialNoteFungibleTokenSimulator,
      from: number,
      entryPoint: string,
    ): Promise<string> => {
      const published = await awaitPublishedTxs(from, token.contractAddress, {
        entryPoint,
      });
      expect(published.length).toBeGreaterThan(0);
      return published.map((tx) => tx.raw.toLowerCase()).join('');
    };

    const expectNotOnWire = (wire: string, secret: Uint8Array): void => {
      for (const form of [
        ...encodingsOfBytes(secret),
        encoded(preset.deriveIdentifier(NOTE_SALT, secret).left),
      ]) {
        expect(wire).not.toContain(form);
      }
    };

    it('should not publish the issuer secret or its note key on a mint', async () => {
      const secret = liveSecret();
      const token =
        await CustodialConfidentialNoteFungibleTokenSimulator.create({
          secretKey: secret,
        });
      await token.allow(ALICE, secret);
      await token.addAuditor(AUDIT_KEY, secret);

      const from = await indexerHead();
      await token.mint(
        ALICE,
        ENC_PK,
        100n,
        await token.allowPathOf(ALICE),
        AUDIT_KEY,
        secret,
        liveSecret(),
      );
      const wire = await wireOf(token, from, 'mint');

      expectNotOnWire(wire, secret);
      // The positive control: the issuer id is public by design.
      const id = preset.deriveIdentifier(ISSUER_SALT, secret).left;
      expect(wire).toContain(encoded(id));
    });

    it('should not publish either secret on handover', async () => {
      const secret = liveSecret();
      const next = liveSecret();
      const token =
        await CustodialConfidentialNoteFungibleTokenSimulator.create({
          secretKey: secret,
        });

      const from = await indexerHead();
      await token.transferOwnership(
        preset.deriveIdentifier(ISSUER_SALT, next),
        secret,
      );
      const wire = await wireOf(token, from, 'transferOwnership');

      expectNotOnWire(wire, secret);
      expectNotOnWire(wire, next);
    });
  },
);
