/**
 * Privacy claims for the ConfidentialNoteFungibleToken core, as executable
 * assertions rather than prose.
 *
 * The functional suite asks what a circuit did. This one asks what the chain
 * gets to see: it drives the contract directly so it can read `proofData`, the
 * per-call record a real transaction carries.
 *
 *   publicTranscript        the ledger operations the transaction publishes
 *   privateTranscriptOutputs  the witness answers, which stay on the prover
 *
 * Three layers, weakest to strongest:
 *
 *   1. no secret's byte encoding appears in the public transcript,
 *   2. the transcript's SHAPE does not vary with the secrets,
 *   3. two runs differing only in a secret differ only in hash digests.
 *
 * Layer 3 is the one that catches a value-dependent branch, the classic leak in
 * a Compact circuit: the branch bit shows up as a different operation sequence
 * even when no value is ever disclosed.
 *
 * Layers 1-3 run dry, because `proofData` is produced by the in-memory path. A
 * fourth layer runs LIVE and is the ground truth the others stand in for: the
 * serialized transaction as the indexer stored it, scanned for the same
 * secrets. Run it with `MIDNIGHT_BACKEND=live`; see the live describe below for
 * why the scan uses high-entropy secrets.
 */

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type {
  AlignedValue,
  CircuitResults,
  Op,
} from '@midnight-ntwrk/compact-runtime';
import {
  bigIntToValue,
  dummyContractAddress,
} from '@midnight-ntwrk/compact-runtime';
import {
  CircuitContextManager,
  defineSimulators,
  isLiveBackend,
  simulator,
} from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  awaitPublishedTxs,
  indexerHead,
} from '#test-utils/harness/publishedTx.js';
import * as MockConfidentialNoteFungibleToken from '../../../artifacts/token/test/mocks/MockConfidentialNoteFungibleToken/contract/index.js';
import {
  pureCircuits as core,
  ledger,
  Contract as MockCore,
} from '../../../artifacts/token/test/mocks/MockConfidentialNoteFungibleToken/contract/index.js';
import {
  ConfidentialNoteFungibleTokenPrivateState,
  ConfidentialNoteFungibleTokenWitnesses,
  createNoteWallet,
  INSTANCE_SALT,
  type Note,
  type NoteWallet,
  prepareNoteToken,
} from './witnesses/ConfidentialNoteFungibleTokenWitnesses.js';

const {
  MockConfidentialNoteFungibleToken: ConfidentialNoteFungibleTokenSimulator,
} = defineSimulators({
  MockConfidentialNoteFungibleToken: simulator(
    MockConfidentialNoteFungibleToken,
    {
      witnesses: () =>
        ConfidentialNoteFungibleTokenWitnesses(createNoteWallet()),
      privateState: () => ConfidentialNoteFungibleTokenPrivateState.generate(),
      prepare: prepareNoteToken,
    },
  ),
});
type ConfidentialNoteFungibleTokenSimulator = InstanceType<
  typeof ConfidentialNoteFungibleTokenSimulator
>;

// ---------------------------------------------------------------------------
// Probe: the contract driven directly, so `proofData` survives the call
// ---------------------------------------------------------------------------

const secretKey = (label: string): Uint8Array => {
  const sk = new Uint8Array(32);
  sk.set(new TextEncoder().encode(label));
  return sk;
};

const ALICE_SK = secretKey('ALICE');
const BOB_SK = secretKey('BOB');
const ALICE = core.derivePk(ALICE_SK, INSTANCE_SALT);
const BOB = core.derivePk(BOB_SK, INSTANCE_SALT);

// Planted so two probes derive byte-identical notes; the differential tests
// need every input equal except the one secret under study.
const SEED = secretKey('DIFFERENTIAL-SEED');

/** The core declares no private state; the wallet carries the secrets. */
type PrivateState = Record<string, never>;

type Trace = {
  transcript: Op<AlignedValue>[];
  privateOutputs: AlignedValue[];
  input: AlignedValue;
  output: AlignedValue;
};

/**
 * Block time the probe deploys at. Pinned because `createCircuitContext`
 * defaults it to `Date.now()`, and the differential layer needs two runs to
 * agree on every input but the one under study.
 */
const PROBE_TIME = 0;

class Probe {
  readonly wallet: NoteWallet = createNoteWallet();
  private readonly contract = new MockCore(
    ConfidentialNoteFungibleTokenWitnesses(this.wallet),
  );
  private readonly manager = new CircuitContextManager<PrivateState>(
    this.contract,
    {},
    '0'.repeat(64),
    dummyContractAddress(),
    PROBE_TIME,
    INSTANCE_SALT,
  );

  private constructor() {
    this.wallet.nonceSeed = SEED;
  }

  /** The contract constructor is async from runtime 0.18 on. */
  static async create(): Promise<Probe> {
    const probe = new Probe();
    await probe.manager.init();
    return probe;
  }

  private async run<T>(
    call: () => Promise<CircuitResults<PrivateState, T>>,
  ): Promise<[T, Trace]> {
    const { result, context } = await call();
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
        privateOutputs: proofData.privateTranscriptOutputs,
        input: proofData.input,
        output: proofData.output,
      },
    ];
  }

  mint(recipientPk: bigint, value: bigint): Promise<[Note, Trace]> {
    return this.run(() =>
      this.contract.impureCircuits._mint(
        this.manager.getContext(),
        recipientPk,
        value,
      ),
    );
  }

  transfer(recipientPk: bigint, value: bigint): Promise<[[Note, Note], Trace]> {
    return this.run(() =>
      this.contract.impureCircuits.transfer(
        this.manager.getContext(),
        recipientPk,
        value,
      ),
    );
  }

  burn(value: bigint): Promise<[Note, Trace]> {
    return this.run(() =>
      this.contract.impureCircuits.burn(this.manager.getContext(), value),
    );
  }

  consumeNote(ownerPk: bigint): Promise<[Note, Trace]> {
    return this.run(() =>
      this.contract.impureCircuits._consumeNote(
        this.manager.getContext(),
        ownerPk,
      ),
    );
  }

  spend(sk: Uint8Array, note: Note): void {
    this.wallet.secretKey = sk;
    this.wallet.inputNote = note;
  }

  get state() {
    return ledger(
      this.manager.getContext().callContext.currentQueryContext.state.state,
    );
  }
}

// ---------------------------------------------------------------------------
// Reading a transcript
// ---------------------------------------------------------------------------

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/**
 * The runtime stores byte values with trailing zeros stripped, so a 32-byte
 * secret whose tail is padding appears in a transcript under its trimmed form.
 * Searching for the padded form would pass vacuously.
 */
const encoded = (bytes: Uint8Array): string => {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return hex(bytes.subarray(0, end));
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

/** The operation sequence with every operand stripped: the public shape. */
const shapeOf = (transcript: Op<AlignedValue>[]): string[] =>
  transcript.map((op) =>
    typeof op === 'string' ? op : (Object.keys(op as object)[0] ?? '?'),
  );

/** Byte encodings a field-typed secret could plausibly appear as. */
const encodingsOf = (value: bigint): string[] => bigIntToValue(value).map(hex);

/**
 * The digest-width values a transcript publishes: hashes, roots, nullifiers.
 *
 * NOT an exact 32 bytes. The runtime zero-trims leading zero bytes, so a digest
 * beginning `0x00` arrives 31 bytes wide, roughly one time in 256. Filtering on
 * exactly 64 hex characters therefore drops real digests at random, which is how
 * this layer became flaky once its inputs were generated rather than chosen.
 *
 * The bound below keeps every plausibly-trimmed digest while still excluding the
 * small tags and indices a transcript also carries: misclassifying a digest now
 * needs five leading zero bytes, about one in a trillion.
 */
const DIGEST_MIN_HEX = 56;

const digestsIn = (trace: Trace): string[] =>
  bytesIn(trace.transcript).filter((b) => b.length >= DIGEST_MIN_HEX);

/**
 * A published value's width, with every digest counted alike.
 *
 * The claim being made is that no operand's width tracks a secret. Digests are
 * the exception that has to be normalised rather than asserted: the runtime
 * zero-trims byte values, so a digest with a zero at either end is published a
 * byte short. Comparing raw widths fails on that hash coincidence alone, the
 * same trap `DIGEST_MIN_HEX` exists to absorb.
 *
 * It hides nothing the layer is looking for. A `Uint<128>` amount is at most 32
 * hex wide, so an amount that leaked stays well under the digest bound and is
 * still compared exactly.
 */
const widthOf = (bytes: string): number =>
  Math.min(bytes.length, DIGEST_MIN_HEX);

const CORE_SOURCE = readFileSync(
  new URL('../ConfidentialNoteFungibleToken.compact', import.meta.url),
  'utf8',
);

// ---------------------------------------------------------------------------
// What reaches the public transcript
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleToken privacy: the public transcript',
  () => {
    // The tree stores the hash of the leaf, so even the commitment stays off
    // the wire. What a mint does publish is the issued tag, twice: once for the
    // membership check and once for the insert.
    it('should publish only the issued tag per mint, not the commitment itself', async () => {
      const probe = await Probe.create();
      const [note, trace] = await probe.mint(ALICE, 1000n);
      const commitment = core.commitOf(note, ALICE);
      const tag = core.issuedTagOf(note);

      const digests = digestsIn(trace);
      // Twice for the reservation (the member check and the insert), once for
      // the tree leaf, which is a hash of the commitment rather than the
      // commitment itself.
      expect(digests).toHaveLength(3);
      expect(digests.filter((digest) => digest === hex(tag))).toHaveLength(2);
      expect(digests).not.toContain(hex(commitment));
      expect(bytesIn(trace.transcript)).not.toContain(hex(commitment));
      // The note really was committed, so the assertions above are not vacuous.
      expect(
        probe.state.Core__commitments.findPathForLeaf(commitment) !== undefined,
      ).toBe(true);
    });

    // The tag is `H` of the nonce, so it reveals the nonce only to someone who
    // already has it. That is the trade the module's `_issuedNonces` doc names.
    it('should publish the issued tag without publishing the nonce', async () => {
      const probe = await Probe.create();
      const [note, trace] = await probe.mint(ALICE, 1000n);
      const published = bytesIn(trace.transcript);

      expect(published).toContain(hex(core.issuedTagOf(note)));
      for (const encoding of encodingsOf(note.nonce)) {
        expect(published).not.toContain(encoding);
      }
    });

    it('should not carry the minted amount', async () => {
      const probe = await Probe.create();
      const [, trace] = await probe.mint(ALICE, 1000n);
      const published = bytesIn(trace.transcript);

      for (const encoding of encodingsOf(1000n)) {
        expect(published).not.toContain(encoding);
      }
    });

    it('should not carry the note nonce or the owner identity', async () => {
      const probe = await Probe.create();
      const [note, trace] = await probe.mint(ALICE, 1000n);
      const published = bytesIn(trace.transcript);

      for (const encoding of encodingsOf(note.nonce)) {
        expect(published).not.toContain(encoding);
      }
      for (const encoding of encodingsOf(ALICE)) {
        expect(published).not.toContain(encoding);
      }
    });

    it('should not carry the spend secret of a burn', async () => {
      const probe = await Probe.create();
      const [note] = await probe.mint(ALICE, 1000n);
      probe.spend(ALICE_SK, note);
      const [, trace] = await probe.burn(400n);
      const published = bytesIn(trace.transcript);

      expect(published).not.toContain(encoded(ALICE_SK));
      for (const encoding of encodingsOf(400n)) {
        expect(published).not.toContain(encoding);
      }
    });

    // The mirror image of the checks above: the secrets do exist, on the side
    // that never leaves the prover. Without this, a probe that simply failed to
    // read anything would satisfy every `not.toContain` above.
    it('should carry the spend secret on the private side only', async () => {
      const probe = await Probe.create();
      const [note] = await probe.mint(ALICE, 1000n);
      probe.spend(ALICE_SK, note);
      const [, trace] = await probe.burn(400n);

      expect(bytesIn(trace.privateOutputs)).toContain(encoded(ALICE_SK));
      expect(bytesIn(trace.transcript)).not.toContain(encoded(ALICE_SK));
    });

    it('should publish the nullifier of a spent note', async () => {
      const probe = await Probe.create();
      const [note] = await probe.mint(ALICE, 1000n);
      probe.spend(ALICE_SK, note);
      const [, trace] = await probe.burn(400n);

      expect(bytesIn(trace.transcript)).toContain(hex(core.nullifierOf(note)));
    });

    it('should publish exactly two commitments, one nullifier and two tags per transfer', async () => {
      const probe = await Probe.create();
      const [note] = await probe.mint(ALICE, 1000n);
      const before = probe.state;
      probe.spend(ALICE_SK, note);
      const [[out, change]] = await probe.transfer(BOB, 300n);
      const after = probe.state;

      expect(after.Core__commitments.firstFree()).toBe(
        before.Core__commitments.firstFree() + 2n,
      );
      expect(after.Core__nullifiers.size()).toBe(
        before.Core__nullifiers.size() + 1n,
      );
      expect(after.Core__issuedNonces.size()).toBe(
        before.Core__issuedNonces.size() + 2n,
      );
      expect(after.Core__issuedNonces.member(core.issuedTagOf(out))).toBe(true);
      expect(after.Core__issuedNonces.member(core.issuedTagOf(change))).toBe(
        true,
      );
    });
  },
);

// ---------------------------------------------------------------------------
// Indistinguishability: the shape does not depend on the secrets
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleToken privacy: indistinguishability',
  // Generated-input cases run many circuits, so they get their own timeout.
  { timeout: 60_000 },
  () => {
    /** A transfer of `value` to `recipientPk`, from an identical starting note. */
    const transferTrace = async (
      recipientPk: bigint,
      value: bigint,
    ): Promise<Trace> => {
      const probe = await Probe.create();
      const [note] = await probe.mint(ALICE, 1000n);
      probe.spend(ALICE_SK, note);
      return (await probe.transfer(recipientPk, value))[1];
    };

    const mintTrace = async (
      recipientPk: bigint,
      value: bigint,
    ): Promise<Trace> => {
      const probe = await Probe.create();
      return (await probe.mint(recipientPk, value))[1];
    };

    /**
     * Inputs are GENERATED here rather than chosen.
     *
     * These claims are the ones a hand-picked pair is weakest at: a planted
     * `disclose(value)` survived this layer once because both probes happened to
     * mint the same amount. Generating both sides of every comparison removes
     * that whole class of coincidence.
     *
     * Run counts are small on purpose. Each case drives two full circuit
     * executions, so a default 100 runs would add tens of seconds to a suite
     * that is otherwise instant.
     */
    const UINT128_MAX = (1n << 128n) - 1n;

    /**
     * Any `Uint<128>`. Spanning the full width matters: an amount that leaked
     * would most likely surface as a CHANGE IN BYTE LENGTH, which only shows up
     * when the generated values straddle encoding boundaries.
     */
    const anyAmount = () => fc.bigInt({ min: 0n, max: UINT128_MAX });

    /** An amount the 1000-value input note below can actually pay. */
    const payableAmount = () => fc.bigInt({ min: 0n, max: 1000n });

    /** A recipient, derived from a generated secret so it is a valid `Field`. */
    const anyRecipientPk = () =>
      fc
        .uint8Array({ minLength: 32, maxLength: 32 })
        .map((sk) => core.derivePk(sk, INSTANCE_SALT));

    it('should mint with the same transcript shape for any amount', async () => {
      await fc.assert(
        fc.asyncProperty(anyAmount(), anyAmount(), async (a, b) => {
          expect(shapeOf((await mintTrace(ALICE, a)).transcript)).toStrictEqual(
            shapeOf((await mintTrace(ALICE, b)).transcript),
          );
        }),
        { numRuns: 15 },
      );
    });

    it('should transfer with the same transcript shape for any amount', async () => {
      await fc.assert(
        fc.asyncProperty(payableAmount(), payableAmount(), async (a, b) => {
          expect(
            shapeOf((await transferTrace(BOB, a)).transcript),
          ).toStrictEqual(shapeOf((await transferTrace(BOB, b)).transcript));
        }),
        { numRuns: 10 },
      );
    });

    it('should transfer with the same transcript shape for any recipient', async () => {
      await fc.assert(
        fc.asyncProperty(
          anyRecipientPk(),
          anyRecipientPk(),
          async (first, second) => {
            expect(
              shapeOf((await transferTrace(first, 300n)).transcript),
            ).toStrictEqual(
              shapeOf((await transferTrace(second, 300n)).transcript),
            );
          },
        ),
        { numRuns: 10 },
      );
    });

    it('should transfer with the same transcript length for any amount', async () => {
      await fc.assert(
        fc.asyncProperty(payableAmount(), payableAmount(), async (a, b) => {
          const left = bytesIn((await transferTrace(BOB, a)).transcript);
          const right = bytesIn((await transferTrace(BOB, b)).transcript);

          expect(left.length).toBe(right.length);
          expect(left.map(widthOf)).toStrictEqual(right.map(widthOf));
        }),
        { numRuns: 10 },
      );
    });

    /** The byte strings that move between two otherwise identical runs. */
    const drift = (a: Trace, b: Trace): string[] => {
      const left = bytesIn(a.transcript);
      const right = bytesIn(b.transcript);
      expect(left).toHaveLength(right.length);
      return left.filter((value, i) => value !== right[i]);
    };

    /**
     * Nothing that moved is anything but an opaque digest.
     *
     * The substantive claim is the non-containment: whatever moved is not the
     * encoding of any secret the two runs differed in. Width is only a
     * structural sanity bound, and deliberately not an equality: a digest whose
     * leading byte is zero is published one byte shorter, so requiring exactly
     * 64 hex characters would fail on roughly one draw in 256.
     */
    const expectOpaque = (moved: string[], secrets: bigint[]): void => {
      for (const value of moved) {
        expect(value.length).toBeLessThanOrEqual(64);
        for (const secret of secrets) {
          expect(encodingsOf(secret)).not.toContain(value);
        }
      }
    };

    it('should move only one digest when the minted amount differs', async () => {
      await fc.assert(
        fc.asyncProperty(anyAmount(), anyAmount(), async (a, b) => {
          fc.pre(a !== b);

          const moved = drift(
            await mintTrace(ALICE, a),
            await mintTrace(ALICE, b),
          );

          expect(moved).toHaveLength(1);
          expectOpaque(moved, [a, b, ALICE]);
        }),
        { numRuns: 15 },
      );
    });

    // Three, not one: the mint nonce binds the recipient, so the issued tag
    // moves with the leaf, and the tag is published twice.
    it('should move only digests when the mint recipient differs', async () => {
      await fc.assert(
        fc.asyncProperty(
          payableAmount(),
          anyRecipientPk(),
          anyRecipientPk(),
          async (value, first, second) => {
            fc.pre(first !== second);

            const moved = drift(
              await mintTrace(first, value),
              await mintTrace(second, value),
            );

            expect(moved).toHaveLength(3);
            expectOpaque(moved, [value, first, second]);
          },
        ),
        { numRuns: 15 },
      );
    });

    // The strongest claim in the file. Two transfers of wildly different
    // amounts publish byte-identical transactions except for the two output
    // leaf digests, and those are hashes.
    it('should move only the two output digests when the amount differs', async () => {
      await fc.assert(
        fc.asyncProperty(payableAmount(), payableAmount(), async (a, b) => {
          fc.pre(a !== b);

          const probeA = await Probe.create();
          const [inputA] = await probeA.mint(ALICE, 1000n);
          probeA.spend(ALICE_SK, inputA);
          const [notesA, traceA] = await probeA.transfer(BOB, a);

          const probeB = await Probe.create();
          const [inputB] = await probeB.mint(ALICE, 1000n);
          probeB.spend(ALICE_SK, inputB);
          const [notesB, traceB] = await probeB.transfer(BOB, b);

          // Same starting note, so the spend half of the transaction is
          // identical.
          expect(inputA).toStrictEqual(inputB);
          // Sanity: the two runs really did carry different amounts.
          expect(notesA[0].value).not.toBe(notesB[0].value);

          const moved = drift(traceA, traceB);
          expect(moved).toHaveLength(2); // the output note and the change note
          expectOpaque(moved, [
            a,
            b,
            notesA[0].nonce,
            notesA[1].nonce,
            ALICE,
            BOB,
          ]);
        }),
        { numRuns: 10 },
      );
    }, 60_000);

    // Only the recipient's own digest moves. The change note's digest does not,
    // so a watcher cannot even tell that the recipient changed.
    it('should move only one digest when the recipient differs', async () => {
      await fc.assert(
        fc.asyncProperty(
          payableAmount(),
          anyRecipientPk(),
          anyRecipientPk(),
          async (value, first, second) => {
            fc.pre(first !== second);

            const probeA = await Probe.create();
            const [inputA] = await probeA.mint(ALICE, 1000n);
            probeA.spend(ALICE_SK, inputA);
            const [, traceA] = await probeA.transfer(first, value);

            const probeB = await Probe.create();
            const [inputB] = await probeB.mint(ALICE, 1000n);
            probeB.spend(ALICE_SK, inputB);
            const [, traceB] = await probeB.transfer(second, value);

            const moved = drift(traceA, traceB);
            expect(moved).toHaveLength(1);
            expectOpaque(moved, [value, ALICE, first, second]);
          },
        ),
        { numRuns: 10 },
      );
    }, 60_000);

    // The nullifier depends on the nonce alone, so a caller who never held the
    // owner's secret publishes the same one. That is what makes an owner spend
    // and a clawback mutually exclusive, and why nonces are spend-critical.
    it('should publish the same nullifier whoever consumes the note', async () => {
      const probeA = await Probe.create();
      const [note] = await probeA.mint(ALICE, 1000n);
      probeA.spend(ALICE_SK, note);
      const [, traceA] = await probeA.consumeNote(ALICE);

      // A second deployment, same note, consumed by a caller holding Bob's
      // secret and naming Alice as the owner: the ungated clawback path.
      const probeB = await Probe.create();
      await probeB.mint(ALICE, 1000n);
      probeB.spend(BOB_SK, note);
      const [, traceB] = await probeB.consumeNote(ALICE);

      const nullifier = hex(core.nullifierOf(note));
      expect(bytesIn(traceA.transcript)).toContain(nullifier);
      expect(bytesIn(traceB.transcript)).toContain(nullifier);
      expect(drift(traceA, traceB)).toStrictEqual([]);
    });
  },
);

// ---------------------------------------------------------------------------
// The disclose surface
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleToken privacy: the disclose surface',
  () => {
    // Every crossing of the privacy boundary is one `disclose()`. Pinning the
    // exact set means a new one fails a test instead of relying on review to
    // catch it. Update this list only with a reviewed justification.
    const EXPECTED_DISCLOSURES = [
      // to public state
      '_instanceSalt = disclose(instanceSalt);',
      '_commitments.insert(disclose(commitOf(note, ownerPk)));',
      'assert(!_issuedNonces.member(disclose(tag)),',
      '_issuedNonces.insert(disclose(tag));',
      'const root = disclose(merkleTreePathRoot<depth, Bytes<32>>(path));',
      'assert(!_nullifiers.member(disclose(nf)), "ConfidentialNoteFungibleToken: note already spent");',
      '_nullifiers.insert(disclose(nf));',
      // to the local caller only, across the exported-circuit boundary
      'return disclose(note);',
      'return disclose(changeNote);',
      'return [disclose(outNote), disclose(changeNote)];',
    ];

    it('should disclose only at the reviewed sites', async () => {
      const sites = CORE_SOURCE.split('\n')
        .map((line) => line.trim())
        .filter((line) => line.includes('disclose(') && !line.startsWith('*'));

      expect(new Set(sites)).toStrictEqual(new Set(EXPECTED_DISCLOSURES));
    });

    it('should not disclose a witness value directly', async () => {
      // `disclose(wit_...)` would publish a secret verbatim. Every legitimate
      // disclosure above publishes a hash, a root, or a locally-returned note.
      expect(CORE_SOURCE).not.toMatch(/disclose\(\s*wit_/);
    });

    it('should write no public state outside the init flag, the salt, the tree and the two sets', async () => {
      const ledgerFields = CORE_SOURCE.split('\n')
        .map((line) => line.trim())
        .filter((line) => /^export (sealed )?ledger /.test(line));

      expect(ledgerFields).toStrictEqual([
        'export sealed ledger _isInitialized: Boolean;',
        'export sealed ledger _instanceSalt: Bytes<32>;',
        'export ledger _commitments: HistoricMerkleTree<depth, Bytes<32>>;',
        'export ledger _nullifiers: Set<Bytes<32>>;',
        'export ledger _issuedNonces: Set<Bytes<32>>;',
      ]);
    });
  },
);

// ---------------------------------------------------------------------------
// Spendability under the pinned seed
// ---------------------------------------------------------------------------

/**
 * Every probe above plants one fixed nonce seed, so the differential layer can
 * compare two runs byte for byte. That is also the worst case for nonce
 * derivation: every output of every call draws on the same randomness, and a
 * derivation that leans on the seed alone hands the recipient a note whose
 * nullifier is already published.
 *
 * These are spendability claims, not privacy claims, but they belong here: they
 * only bite under the pinned seed this file installs.
 */
describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleToken privacy: spendability under the pinned seed',
  () => {
    it('should let the recipient spend the note a transfer created', async () => {
      const probe = await Probe.create();
      const [note] = await probe.mint(ALICE, 1000n);
      probe.spend(ALICE_SK, note);
      const [[out]] = await probe.transfer(BOB, 300n);

      probe.spend(BOB_SK, out);
      const [change] = await probe.burn(300n);

      expect(change.value).toBe(0n);
      expect(probe.state.Core__nullifiers.member(core.nullifierOf(out))).toBe(
        true,
      );
    });

    it('should let the owner burn the change of a chained burn', async () => {
      const probe = await Probe.create();
      const [note] = await probe.mint(ALICE, 1000n);

      probe.spend(ALICE_SK, note);
      const [firstChange] = await probe.burn(300n);
      expect(firstChange.value).toBe(700n);

      probe.spend(ALICE_SK, firstChange);
      const [secondChange] = await probe.burn(200n);
      expect(secondChange.value).toBe(500n);

      probe.spend(ALICE_SK, secondChange);
      const [finalChange] = await probe.burn(500n);

      expect(finalChange.value).toBe(0n);
      expect(probe.state.Core__nullifiers.size()).toBe(3n);
    });

    it('should let the sender spend the change of a chained transfer', async () => {
      const probe = await Probe.create();
      const [note] = await probe.mint(ALICE, 1000n);
      probe.spend(ALICE_SK, note);
      const [[, firstChange]] = await probe.transfer(BOB, 300n);

      probe.spend(ALICE_SK, firstChange);
      const [[, secondChange]] = await probe.transfer(BOB, 100n);
      expect(secondChange.value).toBe(600n);

      probe.spend(ALICE_SK, secondChange);
      const [finalChange] = await probe.burn(600n);

      expect(finalChange.value).toBe(0n);
      expect(probe.state.Core__nullifiers.size()).toBe(3n);
    });
  },
);

// ---------------------------------------------------------------------------
// Ground truth: the transaction as the chain stored it
// ---------------------------------------------------------------------------

/**
 * The layers above read `proofData`, a faithful preimage of the transaction.
 * This one reads the transaction itself, fetched back from the indexer, and
 * asks the same question of the bytes a real observer receives.
 *
 * Two things shape how these tests are written:
 *
 * - SECRETS MUST BE HIGH-ENTROPY. A serialized transaction is a large blob of
 *   proof bytes. Searching it for a short encoding (a `1000n` amount is two
 *   bytes) finds a match by coincidence, so a naive scan fails on a contract
 *   that leaks nothing. Every secret below is long enough that an accidental
 *   hit is negligible: 32-byte keys, a 15-byte amount.
 * - NO DIFFERENTIAL LAYER. Two real transactions differ in their proofs, fees,
 *   and wallet nonces no matter what the circuit does, so the byte-identical
 *   comparison that makes layer 3 strong cannot work here. Layer 3 stays dry;
 *   this layer is presence-scanning plus published state.
 *
 * Run single-worker (`MIDNIGHT_LIVE_WORKERS=1`): the scan reads every
 * transaction in the block window, and a concurrent spec's transactions would
 * be swept in with them.
 */
describe.runIf(isLiveBackend())(
  'ConfidentialNoteFungibleToken privacy: the published transaction',
  () => {
    // 32 random bytes: no padding to trim, nothing to collide with.
    const liveSecret = (): Uint8Array => new Uint8Array(randomBytes(32));

    // ~15 bytes of entropy, comfortably inside Uint<128> and far too wide to
    // turn up in a proof blob by chance.
    const liveAmount = (): bigint =>
      BigInt(`0x${Buffer.from(randomBytes(15)).toString('hex')}`);

    let token: ConfidentialNoteFungibleTokenSimulator;

    beforeEach(async () => {
      token = await ConfidentialNoteFungibleTokenSimulator.create();
    });

    it('should not publish the amount, the nonce, or the owner in the transaction', async () => {
      const ownerSk = liveSecret();
      const ownerPk = core.derivePk(ownerSk, INSTANCE_SALT);
      const amount = liveAmount();

      const from = await indexerHead();
      const note = await token._mint(ownerPk, amount);
      const published = await awaitPublishedTxs(
        from,
        token._backend.contractAddress,
        { entryPoint: '_mint' },
      );

      expect(published.length).toBeGreaterThan(0);
      const wire = published.map((tx) => tx.raw.toLowerCase()).join('');

      for (const encoding of encodingsOf(amount)) {
        expect(wire).not.toContain(encoding);
      }
      for (const encoding of encodingsOf(note.nonce)) {
        expect(wire).not.toContain(encoding);
      }
      for (const encoding of encodingsOf(ownerPk)) {
        expect(wire).not.toContain(encoding);
      }
      expect(wire).not.toContain(encoded(ownerSk));
      // The commitment is hashed into the tree, so not even that reaches the
      // wire in recognisable form.
      expect(wire).not.toContain(hex(core.commitOf(note, ownerPk)));
    });

    it('should not publish the spend secret of a transfer', async () => {
      const senderSk = liveSecret();
      const senderPk = core.derivePk(senderSk, INSTANCE_SALT);
      const recipientPk = core.derivePk(liveSecret(), INSTANCE_SALT);
      const amount = liveAmount();

      const note = await token._mint(senderPk, amount);
      token.wallet.secretKey = senderSk;
      token.wallet.inputNote = note;

      const from = await indexerHead();
      const [out] = await token.transfer(recipientPk, amount);
      const published = await awaitPublishedTxs(
        from,
        token._backend.contractAddress,
        { entryPoint: 'transfer' },
      );
      const wire = published.map((tx) => tx.raw.toLowerCase()).join('');

      expect(wire).not.toContain(encoded(senderSk));
      for (const encoding of encodingsOf(recipientPk)) {
        expect(wire).not.toContain(encoding);
      }
      for (const encoding of encodingsOf(out.nonce)) {
        expect(wire).not.toContain(encoding);
      }
      for (const encoding of encodingsOf(amount)) {
        expect(wire).not.toContain(encoding);
      }
    });

    it('should publish the nullifier of the spent note', async () => {
      const ownerSk = liveSecret();
      const ownerPk = core.derivePk(ownerSk, INSTANCE_SALT);
      const amount = liveAmount();

      const note = await token._mint(ownerPk, amount);
      token.wallet.secretKey = ownerSk;
      token.wallet.inputNote = note;

      const from = await indexerHead();
      await token.burn(amount);
      const published = await awaitPublishedTxs(
        from,
        token._backend.contractAddress,
        { entryPoint: 'burn' },
      );
      const wire = published.map((tx) => tx.raw.toLowerCase()).join('');

      // The positive control: the scan above is only meaningful if this scan
      // can find something. A nullifier is public by design.
      expect(wire).toContain(hex(core.nullifierOf(note)));
    });

    it('should leave only the tree and the nullifier set in the published state', async () => {
      const ownerSk = liveSecret();
      const ownerPk = core.derivePk(ownerSk, INSTANCE_SALT);

      const note = await token._mint(ownerPk, liveAmount());
      token.wallet.secretKey = ownerSk;
      token.wallet.inputNote = note;
      await token.transfer(core.derivePk(liveSecret(), INSTANCE_SALT), 1n);

      const state = await token.getPublicState();
      expect(Object.keys(state).sort()).toStrictEqual([
        'Core__commitments',
        'Core__instanceSalt',
        'Core__isInitialized',
        'Core__issuedNonces',
        'Core__nullifiers',
      ]);
      expect(state.Core__commitments.firstFree()).toBe(3n);
      expect(state.Core__nullifiers.size()).toBe(1n);
      expect(state.Core__issuedNonces.size()).toBe(3n);
    });

    // A KNOWN, ACCEPTED LEAK, asserted so it stays a decision rather than a
    // surprise: the ledger records which entry point a transaction called, so
    // an observer learns a transfer happened, just not its amount or parties.
    it('should publish the entry point, making the operation type public', async () => {
      const ownerSk = liveSecret();
      const ownerPk = core.derivePk(ownerSk, INSTANCE_SALT);

      const note = await token._mint(ownerPk, liveAmount());
      token.wallet.secretKey = ownerSk;
      token.wallet.inputNote = note;

      const from = await indexerHead();
      await token.burn(1n);
      const published = await awaitPublishedTxs(
        from,
        token._backend.contractAddress,
        { entryPoint: 'burn' },
      );

      const entryPoints = published.flatMap((tx) =>
        tx.calls.map((call) => call.entryPoint),
      );
      expect(entryPoints.length).toBeGreaterThan(0);
      expect(entryPoints.every((point) => point.length > 0)).toBe(true);
    });
  },
);
