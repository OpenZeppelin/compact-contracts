/**
 * Applies a recorded call the way a node does: `QueryContext.runTranscript`
 * re-executes its program in verifying mode and rejects a pinned read whose
 * value changed. What this does and does not cover is in the SCOPE note on
 * `DryReplayHarness`.
 *
 * COINS. A transcript that stores a received coin (`insertCoin`) indexes the
 * kernel's claimed receives by commitment to learn the coin's Merkle index. On
 * the node that table is filled from the transaction's Zswap half; here it is
 * seeded with the index the build gave each commitment. The replay then sees
 * the coin the build saw. Nothing else about the coin (its nullifier, its
 * spendability) is modelled.
 */

import {
  type AlignedValue,
  type CallProofData,
  type ChargedState,
  type ContractAddress,
  CostModel,
  type Effects,
  type Op,
  type PublicAddress,
  QueryContext,
  type RunningCost,
} from '@midnightntwrk/compact-runtime-v1';
import { setCaller } from '../c2c/caller.js';

/**
 * A transcript's gas field is a budget the program must not exceed, not a
 * measurement. Passing the cost the build actually reported fails with
 * `OutOfGas`, because verifying mode re-charges the whole program against it.
 * Nothing here is testing fees, so the budget is simply large.
 *
 * `bytesDeleted` is a floor, not a ceiling: a replay that deletes less than
 * declared fails with `OutOfGas` too, so declare none.
 */
const BUDGET: RunningCost = {
  readTime: 2n ** 60n,
  computeTime: 2n ** 60n,
  bytesWritten: 2n ** 60n,
  bytesDeleted: 0n,
};

/** The public half of one call. */
export interface RecordedTranscript {
  readonly program: Op<AlignedValue>[];
  /**
   * Declared effects. `run_transcript` ignores them today, but a transcript is
   * the pair, so they are carried and passed rather than stubbed.
   */
  readonly effects: Effects;
  /** The contract the call ran on. */
  readonly address: ContractAddress;
  /** The Merkle index the build gave each coin commitment; see COINS above. */
  readonly coinIndices: ReadonlyMap<string, bigint>;
}

/** The transcript of one call of a tree. */
export function transcriptOf(call: CallProofData): RecordedTranscript {
  const { effects, comIndices } = call.finalQueryContext;
  return {
    program: call.publicTranscript,
    effects,
    address: call.contractAddress,
    coinIndices: new Map(comIndices),
  };
}

/**
 * Re-executes `transcript` against `against` and returns the state it leaves.
 * Throws if a pinned read diverges.
 *
 * @param caller - What `kernel.caller()` returns during the replay. Omitted
 * means none.
 */
export function replayTranscript(
  transcript: RecordedTranscript,
  against: ChargedState,
  caller?: PublicAddress,
): ChargedState {
  const context = [...transcript.coinIndices].reduce(
    (seeded, [commitment, index]) => seeded.insertCommitment(commitment, index),
    new QueryContext(against, transcript.address),
  );
  setCaller(context, caller);
  return context.runTranscript(
    {
      gas: BUDGET,
      effects: transcript.effects,
      program: transcript.program,
    },
    CostModel.initialCostModel(),
  ).state;
}
