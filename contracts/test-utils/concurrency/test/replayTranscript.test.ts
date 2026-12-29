/**
 * `transcriptOf` and `replayTranscript` on hand-written ledger programs.
 *
 * `test:harness` does not depend on the `compile` task, so no compiled artifact
 * is imported here. The runtime still executes every program.
 */

import {
  type AlignedValue,
  type CallProofData,
  ChargedState,
  CompactTypeBytes,
  CompactTypeUnsignedInteger,
  createCircuitContext,
  finalizeCallProofData,
  fromHex,
  type Op,
  QueryContext,
  queryLedgerState,
  StateValue,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { contractCaller, setCaller, userCaller } from '../../c2c/caller.js';
import { replayTranscript, transcriptOf } from '../replayTranscript.js';

const SELF = '0a'.repeat(32);
const VAULT = 'c7'.repeat(32);
const OTHER_VAULT = '5a'.repeat(32);
const COMMITMENT = '1c'.repeat(32);
const OTHER_COMMITMENT = '2d'.repeat(32);

const MISMATCH = 'mismatch between expected';

const uint8 = new CompactTypeUnsignedInteger(255n, 1);
const bytes32 = new CompactTypeBytes(32);

const small = (value: bigint): AlignedValue => ({
  value: uint8.toValue(value),
  alignment: uint8.alignment(),
});

const cell = (value: bigint) => StateValue.newCell(small(value));

const commitmentKey = (commitment: string): AlignedValue => ({
  value: bytes32.toValue(fromHex(commitment)),
  alignment: bytes32.alignment(),
});

/** Reads the call context at `path`, as the kernel operations do. */
const readContext = (...path: AlignedValue[]): Op<null>[] => [
  { dup: { n: 2 } },
  {
    idx: {
      cached: true,
      pushPath: false,
      path: path.map((value) => ({ tag: 'value', value })),
    },
  },
  { popeq: { cached: true, result: null } },
];

const READ_SELF = readContext(small(0n));
const READ_CALLER = readContext(small(6n));

/** The index of a coin the call received. */
const readCoinIndex = (commitment: string) =>
  readContext(small(1n), commitmentKey(commitment));

/** Writes 5 to the only ledger field. */
const WRITE_FIVE: Op<null>[] = [
  { push: { storage: false, value: cell(0n).encode() } },
  { push: { storage: true, value: cell(5n).encode() } },
  { ins: { cached: false, n: 1 } },
];

const ledgerHolding = (value: bigint) =>
  new ChargedState(StateValue.newArray().arrayPush(cell(value)));

const LEDGER = ledgerHolding(0n);

/** The one coin a call receives unless a test names others, with its index. */
const ONE_COIN = new Map([[COMMITMENT, 0n]]);

/** Runs `program` as one call at `SELF`, called by `VAULT`, that received `coins`. */
const record = (
  program: Op<null>[],
  coins: ReadonlyMap<string, bigint> = ONE_COIN,
): CallProofData => {
  const context = createCircuitContext({
    circuitId: 'stub',
    contractAddress: SELF,
    coinPublicKeyOrZswapState: '0'.repeat(64),
    contractState: LEDGER,
    privateState: {},
    time: 0,
  });
  const { callContext } = context;
  for (const [commitment, index] of coins) {
    callContext.currentQueryContext =
      callContext.currentQueryContext.insertCommitment(commitment, index);
  }
  callContext.currentQueryContext.effects = {
    ...callContext.currentQueryContext.effects,
    claimedShieldedReceives: [...coins.keys()],
  };
  setCaller(callContext.currentQueryContext, contractCaller(VAULT));

  const proofData = {
    input: { value: [], alignment: [] },
    output: { value: [], alignment: [] },
    publicTranscript: [],
    privateTranscriptOutputs: [],
  };
  queryLedgerState(context, proofData, program);
  finalizeCallProofData(context, proofData);
  return context.callProofDataTrace[0];
};

describe.skipIf(isLiveBackend())('transcriptOf', () => {
  it('keeps the program, the effects, the address and the coin indices of a call', () => {
    const call = record(READ_CALLER);

    expect(transcriptOf(call)).toStrictEqual({
      program: call.publicTranscript,
      effects: {
        ...new QueryContext(LEDGER, SELF).effects,
        claimedShieldedReceives: [COMMITMENT],
      },
      address: SELF,
      coinIndices: ONE_COIN,
    });
  });
});

describe.skipIf(isLiveBackend())('replayTranscript', () => {
  it('returns the state the program leaves', () => {
    const after = replayTranscript(transcriptOf(record(WRITE_FIVE)), LEDGER);

    expect(after.state.encode()).toStrictEqual(
      ledgerHolding(5n).state.encode(),
    );
  });

  it('runs the program under the given caller', () => {
    const transcript = transcriptOf(record(READ_CALLER));

    expect(
      replayTranscript(
        transcript,
        LEDGER,
        contractCaller(VAULT),
      ).state.encode(),
    ).toStrictEqual(LEDGER.state.encode());
    expect(() =>
      replayTranscript(transcript, LEDGER, contractCaller(OTHER_VAULT)),
    ).toThrow(MISMATCH);
    expect(() =>
      replayTranscript(transcript, LEDGER, userCaller(VAULT)),
    ).toThrow(MISMATCH);
  });

  it('runs the program under no caller when none is given', () => {
    expect(() =>
      replayTranscript(transcriptOf(record(READ_CALLER)), LEDGER),
    ).toThrow('expected a cell, received null');
  });

  it('runs the program at the address of the call', () => {
    const transcript = transcriptOf(record(READ_SELF));

    expect(replayTranscript(transcript, LEDGER).state.encode()).toStrictEqual(
      LEDGER.state.encode(),
    );
    expect(() =>
      replayTranscript({ ...transcript, address: OTHER_VAULT }, LEDGER),
    ).toThrow(MISMATCH);
  });

  it('gives each received coin the index the build gave it', () => {
    const coins = new Map([
      [COMMITMENT, 2n],
      [OTHER_COMMITMENT, 1n],
    ]);
    const transcript = transcriptOf(
      record(
        [...readCoinIndex(COMMITMENT), ...readCoinIndex(OTHER_COMMITMENT)],
        coins,
      ),
    );

    expect(replayTranscript(transcript, LEDGER).state.encode()).toStrictEqual(
      LEDGER.state.encode(),
    );
    expect(() =>
      replayTranscript(
        {
          ...transcript,
          coinIndices: new Map([...coins, [OTHER_COMMITMENT, 0n]]),
        },
        LEDGER,
      ),
    ).toThrow(MISMATCH);
  });
});
