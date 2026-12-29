/**
 * What `deposit` and `rotateEpoch` publish, as executable assertions.
 *
 * The probe drives the compiled mock directly so every call keeps its
 * `proofData`. `publicTranscript` is what the transaction publishes; `input`
 * stays on the prover. Which ledger field a call reads or writes is derived
 * from the transcript ops by replaying the stack, as in
 * `ForwarderPrivate.privacy.test.ts`.
 *
 * Dry only. The Zswap half of a transaction (the coin commitment and its
 * ciphertext) is built outside the transcript and is not scanned here.
 */

import type {
  AlignedValue,
  CircuitContext,
  CircuitResults,
  Op,
} from '@midnightntwrk/compact-runtime-v1';
import {
  bigIntToValue,
  copyCircuitContext,
  ecMulGenerator,
  emptyZswapLocalState,
} from '@midnightntwrk/compact-runtime-v1';
import {
  CircuitContextManager,
  isLiveBackend,
} from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { toHexPadded } from '#test-utils/fixtures/address.js';
import {
  type EcdsaSignature,
  sign,
  signerFromLabel,
} from '#test-utils/fixtures/ecdsa.js';
import {
  type NativeShieldedStatelessTreasury_EncryptedDeposit as EncryptedDeposit,
  ledger,
  Contract as MockTreasury,
  pureCircuits,
  type ShieldedCoinInfo,
} from '../../../../artifacts/multisig/presets/test/mocks/MockNativeShieldedStatelessTreasury_2To3/contract/index.js';
import { rotateEpochMsgHash } from '../../test/EcdsaTestUtils.js';
import {
  EmptyPrivateState,
  emptyWitnesses,
} from '../../test/EmptyWitnesses.js';

// ---------------------------------------------------------------------------
// Probe: the contract driven directly, so `proofData` survives the call
// ---------------------------------------------------------------------------

const b32 = (label: string): Uint8Array => {
  const u = new Uint8Array(32);
  u.set(new TextEncoder().encode(label).slice(0, 32));
  return u;
};

const CALLER = toHexPadded('DEPOSITOR');
const TREASURY_ADDRESS = '3e'.repeat(32);
const INSTANCE_SALT = new Uint8Array(32).fill(0xaa);
const DEPOSIT_SCALAR = 0x5eed_1234_5678n;
const DEPOSIT_KEY = ecMulGenerator(DEPOSIT_SCALAR);

const S1 = signerFromLabel('v2-signer-1');
const S2 = signerFromLabel('v2-signer-2');
const S3 = signerFromLabel('v2-signer-3');
const SIGNER_COMMITMENTS = [S1, S2, S3].map((s) =>
  pureCircuits._calculateSignerId(s.publicKey, INSTANCE_SALT),
);

const COIN: ShieldedCoinInfo = {
  nonce: b32('deposit-coin-nonce'),
  color: b32('deposit-coin-color'),
  value: 0x0123_4567n,
};
const OTHER_COIN: ShieldedCoinInfo = {
  nonce: b32('another-coin-nonce'),
  color: b32('another-coin-color'),
  value: 0x0fed_cba9_8765n,
};
const SEED = b32('deposit-seed');
const OTHER_SEED = b32('another-seed');
const NEW_EPOCH = new Uint8Array(32).fill(0xe5);

/** One call's proof data. The transaction publishes `transcript`. */
type Trace = {
  transcript: Op<AlignedValue>[];
  input: AlignedValue;
};

class Probe {
  private constructor(
    private readonly contract: MockTreasury<EmptyPrivateState>,
    private readonly manager: CircuitContextManager<EmptyPrivateState>,
  ) {}

  static async create(): Promise<Probe> {
    const contract = new MockTreasury<EmptyPrivateState>(emptyWitnesses());
    const manager = new CircuitContextManager<EmptyPrivateState>(
      contract,
      EmptyPrivateState,
      CALLER,
      TREASURY_ADDRESS,
      0,
      INSTANCE_SALT,
      SIGNER_COMMITMENTS,
      DEPOSIT_KEY,
      true,
    );
    await manager.init();
    return new Probe(contract, manager);
  }

  get state() {
    return ledger(
      this.manager.getContext().callContext.currentQueryContext.state,
    );
  }

  private async run<T>(
    call: (
      context: CircuitContext<EmptyPrivateState>,
    ) => Promise<CircuitResults<EmptyPrivateState, T>>,
  ): Promise<Trace> {
    const ctx = copyCircuitContext(this.manager.getContext());
    ctx.callContext.currentZswapLocalState = emptyZswapLocalState(CALLER);
    const { context } = await call(ctx);
    this.manager.setContext(context);
    const proofData = context.callProofDataTrace.at(-1);
    if (proofData === undefined) {
      throw new Error('probe: circuit produced no proof data');
    }
    return { transcript: proofData.publicTranscript, input: proofData.input };
  }

  deposit(coin: ShieldedCoinInfo, seed: Uint8Array): Promise<Trace> {
    return this.run((context) =>
      this.contract.impureCircuits.deposit(context, coin, seed),
    );
  }

  rotateEpoch(
    newEpoch: Uint8Array,
    signatures: EcdsaSignature[],
  ): Promise<Trace> {
    return this.run((context) =>
      this.contract.impureCircuits.rotateEpoch(
        context,
        newEpoch,
        [S1.publicKey, S2.publicKey],
        signatures,
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Reading a transcript
// ---------------------------------------------------------------------------

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** Byte values are published with trailing zeros stripped. */
const encoded = (bytes: Uint8Array): string => {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return hex(bytes.subarray(0, end));
};

const encodingsOfBytes = (bytes: Uint8Array): string[] => [
  ...new Set([hex(bytes), encoded(bytes)]),
];

const encodingsOfUint = (value: bigint): string[] =>
  bigIntToValue(value).map(hex);

/** A secp256k1 word in either byte order: it does not fit the field. */
const encodingsOfWord = (value: bigint): string[] => {
  const be = value.toString(16).padStart(64, '0');
  const le = Buffer.from(be, 'hex').reverse().toString('hex');
  return [be, le];
};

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

const expectAbsent = (published: string[], secrets: string[]): void => {
  for (const secret of secrets) {
    expect(secret).not.toBe('');
    for (const value of published) {
      expect(value.includes(secret)).toBe(false);
    }
  }
};

/** Short values would collide inside a digest, so only a whole value counts. */
const expectNoWholeValue = (published: string[], secrets: string[]): void => {
  for (const secret of secrets) {
    expect(secret).not.toBe('');
    expect(published).not.toContain(secret);
  }
};

const opKind = (op: Op<AlignedValue>): string =>
  typeof op === 'string' ? op : (Object.keys(op as object)[0] ?? '?');

const shapeOf = (transcript: Op<AlignedValue>[]): string[] =>
  transcript.map(opKind);

/** Little-endian `Uint` of `bytes`, as the preset packs its limbs. */
const uintOf = (bytes: Uint8Array): bigint =>
  bytes.reduceRight((acc, byte) => (acc << 8n) | BigInt(byte), 0n);

/** The three plaintext limbs `deposit` pads. */
const limbsOf = (coin: ShieldedCoinInfo): bigint[] => [
  uintOf(coin.nonce.subarray(0, 31)),
  uintOf(coin.color.subarray(0, 31)),
  BigInt(coin.nonce[31] ?? 0) +
    (BigInt(coin.color[31] ?? 0) << 8n) +
    (coin.value << 16n),
];

// ---------------------------------------------------------------------------
// Replaying the stack: which field a read or an `ins` lands in
// ---------------------------------------------------------------------------

/** Ledger fields by state index, in the layout the slot test pins. */
const LEDGER_FIELDS = [
  '_nonce',
  '_domainSeparator',
  '_epoch',
  '_rotations',
  '_depositKey',
  '_deposits',
  '_instanceSalt',
  '_signers',
  '_signerCount',
  '_threshold',
] as const;

const EFFECTS_FIELDS = [
  'claimedNullifiers',
  'claimedShieldedReceives',
  'claimedShieldedSpends',
] as const;

type Root = 'state' | 'effects' | 'context' | 'value';
type Slot = { root: Root; field?: number; literal?: string };
type PathElement = { tag: 'value'; value: AlignedValue } | { tag: 'stack' };

const FIXED_ARITY: Record<string, [pops: number, pushes: number]> = {
  noop: [0, 0],
  lt: [2, 1],
  eq: [2, 1],
  type: [1, 1],
  size: [1, 1],
  new: [0, 1],
  and: [2, 1],
  or: [2, 1],
  neg: [1, 1],
  log: [1, 0],
  root: [1, 1],
  pop: [1, 0],
  popeq: [1, 0],
  popeqc: [1, 0],
  addi: [1, 1],
  subi: [1, 1],
  push: [0, 1],
  pushs: [0, 1],
  branch: [1, 0],
  jmp: [0, 0],
  add: [2, 1],
  sub: [2, 1],
  concat: [2, 1],
  member: [2, 1],
  rem: [2, 1],
  ckpt: [0, 0],
};

const fieldOf = (value: AlignedValue): number => {
  const key = value.value[0];
  if (!(key instanceof Uint8Array) || key.length > 1) {
    throw new Error('replay: expected a one-byte field index');
  }
  return key.length === 0 ? 0 : key[0];
};

const fieldOfLiteral = (content: AlignedValue): number | undefined => {
  const value = content.value?.[0];
  return value instanceof Uint8Array && value.length <= 1
    ? fieldOf(content)
    : undefined;
};

type Replay = {
  reads: { root: Root; field: number; value: string }[];
  /** `member` is the key inserted, a set member for the Zswap effects. */
  writes: { root: Root; field: number; member?: string }[];
};

/** Replays the transcript over a symbolic stack, `[state, effects, context]`. */
const replay = (transcript: Op<AlignedValue>[]): Replay => {
  const stack: Slot[] = [
    { root: 'context' },
    { root: 'effects' },
    { root: 'state' },
  ];
  const reads: Replay['reads'] = [];
  const writes: Replay['writes'] = [];
  const pop = (): Slot => {
    const slot = stack.pop();
    if (slot === undefined) throw new Error('replay: stack underflow');
    return slot;
  };
  const peek = (n: number): Slot => {
    const slot = stack[stack.length - 1 - n];
    if (slot === undefined) throw new Error('replay: stack underflow');
    return slot;
  };

  for (const op of transcript) {
    const kind = opKind(op);
    const arg = typeof op === 'string' ? {} : (op as Record<string, any>)[kind];
    switch (kind) {
      case 'dup': {
        stack.push(peek(arg.n));
        break;
      }
      case 'swap': {
        const top = stack.length - 1;
        const other = top - 1 - arg.n;
        [stack[top], stack[other]] = [stack[other] as Slot, stack[top] as Slot];
        break;
      }
      case 'idx': {
        const path = arg.path as PathElement[];
        const keys: Slot[] = path.map((element) =>
          element.tag === 'stack'
            ? pop()
            : { root: 'value', field: fieldOf(element.value) },
        );
        const container = pop();
        let child: Slot = container;
        if (arg.pushPath) stack.push(container);
        for (const key of keys) {
          child =
            child.root === 'value'
              ? { root: 'value' }
              : { root: child.root, field: child.field ?? key.field };
          if (arg.pushPath) stack.push(key);
        }
        stack.push(child);
        break;
      }
      case 'ins': {
        pop();
        let container: Slot = { root: 'value' };
        let key: Slot = { root: 'value' };
        let member: string | undefined;
        for (let i = 0; i < arg.n; i++) {
          key = pop();
          if (i === 0) member = key.literal;
          container = pop();
        }
        if (container.root === 'state' || container.root === 'effects') {
          writes.push({
            root: container.root,
            field: container.field ?? key.field ?? Number.NaN,
            member,
          });
        }
        stack.push(container);
        break;
      }
      case 'popeq': {
        const slot = pop();
        if (slot.root !== 'value' && slot.field !== undefined) {
          reads.push({
            root: slot.root,
            field: slot.field,
            value: bytesIn(arg.result)[0] ?? '',
          });
        }
        break;
      }
      case 'push': {
        const content = arg.value?.content;
        stack.push(
          content === undefined
            ? { root: 'value' }
            : {
                root: 'value',
                field: fieldOfLiteral(content),
                literal: bytesIn(content)[0],
              },
        );
        break;
      }
      default: {
        const arity = FIXED_ARITY[kind];
        if (arity === undefined) throw new Error(`replay: unknown op ${kind}`);
        for (let i = 0; i < arity[0]; i++) pop();
        for (let i = 0; i < arity[1]; i++) stack.push({ root: 'value' });
      }
    }
  }
  return { reads, writes };
};

const ledgerWrites = (trace: Trace): string[] =>
  [
    ...new Set(
      replay(trace.transcript)
        .writes.filter((write) => write.root === 'state')
        .map((write) => LEDGER_FIELDS[write.field] ?? `#${write.field}`),
    ),
  ].sort();

const effectsWrites = (trace: Trace): string[] =>
  replay(trace.transcript)
    .writes.filter((write) => write.root === 'effects')
    .map((write) => EFFECTS_FIELDS[write.field] ?? `#${write.field}`);

const ledgerReads = (trace: Trace): string[] =>
  [
    ...new Set(
      replay(trace.transcript)
        .reads.filter((read) => read.root === 'state')
        .map((read) => LEDGER_FIELDS[read.field] ?? `#${read.field}`),
    ),
  ].sort();

/** The values read from one ledger field, in transcript order. */
const valuesRead = (trace: Trace, field: string): string[] =>
  replay(trace.transcript)
    .reads.filter(
      (read) => read.root === 'state' && LEDGER_FIELDS[read.field] === field,
    )
    .map((read) => read.value);

/** The Zswap effect members a call inserts. */
const effectMembers = (trace: Trace): string[] =>
  replay(trace.transcript)
    .writes.filter((write) => write.root === 'effects')
    .map((write) => write.member ?? '');

/**
 * Digest-width published values. A wide value whose tail is zero is
 * published trimmed, so the bound keeps one trimmed by up to four bytes.
 */
const wideValues = (trace: Trace): string[] =>
  [...new Set(bytesIn(trace.transcript).filter((v) => v.length >= 56))].sort();

// ---------------------------------------------------------------------------
// deposit
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'NativeShieldedStatelessTreasury privacy: deposit',
  () => {
    const depositTrace = async (
      coin: ShieldedCoinInfo = COIN,
      seed: Uint8Array = SEED,
    ): Promise<{ trace: Trace; entry: EncryptedDeposit }> => {
      const probe = await Probe.create();
      const trace = await probe.deposit(coin, seed);
      const [entry] = [...probe.state._deposits];
      return { trace, entry: entry as EncryptedDeposit };
    };

    it('publishes neither the coin, its limbs nor the seed', async () => {
      const { trace } = await depositTrace();
      const published = bytesIn(trace.transcript);

      expectAbsent(published, [
        ...encodingsOfBytes(COIN.nonce),
        ...encodingsOfBytes(COIN.color),
        ...encodingsOfBytes(SEED),
      ]);
      expectNoWholeValue(published, [
        ...encodingsOfUint(COIN.value),
        ...limbsOf(COIN).flatMap(encodingsOfUint),
      ]);
      expect(bytesIn(trace.input)).toStrictEqual([
        encoded(COIN.nonce),
        encoded(COIN.color),
        ...encodingsOfUint(COIN.value),
        encoded(SEED),
      ]);
    });

    it('publishes the entry it prepends', async () => {
      const { trace, entry } = await depositTrace();
      const published = bytesIn(trace.transcript);

      for (const ct of [entry.nonceCt, entry.colorCt, entry.valueCt]) {
        for (const encoding of encodingsOfUint(ct)) {
          expect(published).toContain(encoding);
        }
      }
    });

    it('reads only the deposit key and writes only the deposit log and a Zswap receive', async () => {
      const { trace } = await depositTrace();

      expect(ledgerReads(trace)).toStrictEqual(['_depositKey']);
      expect(ledgerWrites(trace)).toStrictEqual(['_deposits']);
      expect(effectsWrites(trace)).toStrictEqual(['claimedShieldedReceives']);
    });

    it('publishes its own address, the deposit key, the entry and the coin commitment, nothing else wide', async () => {
      const { trace, entry } = await depositTrace();
      const members = effectMembers(trace);
      expect(members).toHaveLength(1);

      expect(wideValues(trace)).toStrictEqual(
        [
          TREASURY_ADDRESS,
          ...[
            DEPOSIT_KEY.x,
            DEPOSIT_KEY.y,
            entry.ephemeralPk.x,
            entry.ephemeralPk.y,
            entry.nonceCt,
            entry.colorCt,
            entry.valueCt,
          ].flatMap(encodingsOfUint),
          ...members,
        ]
          .filter((v) => v.length >= 56)
          .sort(),
      );
    });

    it('has one shape for any coin and seed', async () => {
      const left = await depositTrace(COIN, SEED);
      const right = await depositTrace(OTHER_COIN, OTHER_SEED);

      expect(shapeOf(left.trace.transcript)).toStrictEqual(
        shapeOf(right.trace.transcript),
      );
    });
  },
);

// ---------------------------------------------------------------------------
// rotateEpoch
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'NativeShieldedStatelessTreasury privacy: rotateEpoch',
  () => {
    const rotationTrace = async (): Promise<{
      trace: Trace;
      signatures: EcdsaSignature[];
      domainSeparator: Uint8Array;
    }> => {
      const probe = await Probe.create();
      const domainSeparator = probe.state._domainSeparator;
      const digest = rotateEpochMsgHash({
        contractAddress: Uint8Array.from(Buffer.from(TREASURY_ADDRESS, 'hex')),
        instanceSalt: INSTANCE_SALT,
        rotation: 0n,
        epoch: probe.state._epoch,
        newEpoch: NEW_EPOCH,
      });
      const signatures = [sign(S1, digest), sign(S2, digest)];
      return {
        trace: await probe.rotateEpoch(NEW_EPOCH, signatures),
        signatures,
        domainSeparator,
      };
    };

    it('reads the ledger at the indices the replay maps to', async () => {
      const { trace, domainSeparator } = await rotationTrace();

      expect(valuesRead(trace, '_domainSeparator')).toStrictEqual([
        hex(domainSeparator),
      ]);
      // Once per approver.
      expect(valuesRead(trace, '_instanceSalt')).toStrictEqual([
        hex(INSTANCE_SALT),
        hex(INSTANCE_SALT),
      ]);
    });

    it('publishes its own address, the domain, the salt, the new epoch and the approver commitments, nothing else wide', async () => {
      const { trace, domainSeparator } = await rotationTrace();

      expect(wideValues(trace)).toStrictEqual(
        [
          TREASURY_ADDRESS,
          hex(domainSeparator),
          hex(INSTANCE_SALT),
          hex(NEW_EPOCH),
          hex(SIGNER_COMMITMENTS[0] as Uint8Array),
          hex(SIGNER_COMMITMENTS[1] as Uint8Array),
        ].sort(),
      );
    });

    it('publishes the new epoch and the approver commitments', async () => {
      const { trace } = await rotationTrace();
      const published = bytesIn(trace.transcript);

      expect(published).toContain(encoded(NEW_EPOCH));
      expect(published).toContain(hex(SIGNER_COMMITMENTS[0] as Uint8Array));
      expect(published).toContain(hex(SIGNER_COMMITMENTS[1] as Uint8Array));
      expect(published).not.toContain(hex(SIGNER_COMMITMENTS[2] as Uint8Array));
    });

    it('publishes neither the public keys nor the signatures', async () => {
      const { trace, signatures } = await rotationTrace();
      const published = bytesIn(trace.transcript);

      expectAbsent(
        published,
        [
          ...[S1, S2].flatMap((s) => [s.publicKey.x, s.publicKey.y]),
          ...signatures.flatMap((sig) => [sig.r, sig.s]),
        ].flatMap(encodingsOfWord),
      );
    });

    // Registry membership is a `member` query, not a pinned cell read, so
    // `_signers` does not show among the reads.
    it('reads the rotation count, the epoch, the domain and the registry cells, and writes only the rotation count and the epoch', async () => {
      const { trace } = await rotationTrace();

      expect(ledgerReads(trace)).toStrictEqual([
        '_domainSeparator',
        '_epoch',
        '_instanceSalt',
        '_rotations',
        '_threshold',
      ]);
      expect(ledgerWrites(trace)).toStrictEqual(['_epoch', '_rotations']);
      expect(effectsWrites(trace)).toStrictEqual([]);
    });
  },
);
