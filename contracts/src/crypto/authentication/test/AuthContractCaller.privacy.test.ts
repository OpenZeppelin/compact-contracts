/**
 * Privacy claims for `AuthContractCaller`, as executable assertions.
 *
 *   1. `authenticate` publishes the calling contract and nothing else, and
 *      records no private output,
 *   2. its transcript is valid for that contract only.
 *
 * Everything runs dry: the live backend neither sets a caller nor returns the
 * proof data these read.
 */

import {
  type AlignedValue,
  type CallProofData,
  CompactTypeBoolean,
  CompactTypeBytes,
  type Effects,
  encodeContractAddress,
  type PublicAddress,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CrossContractWorld,
  callTo,
  type Deployed,
} from '#test-utils/c2c/CrossContractWorld.js';
import { contractCaller, userCaller } from '#test-utils/c2c/caller.js';
import {
  replayTranscript,
  transcriptOf,
} from '#test-utils/concurrency/replayTranscript.js';
import * as MockAuthContractCaller from '../../../../artifacts/crypto/authentication/test/mocks/MockAuthContractCaller/contract/index.js';

// A transcript drops trailing zero bytes, so no fixture ends in one.
const VAULT = 'c7'.repeat(32);
const OTHER_VAULT = '5a'.repeat(32);
const USER = '3b'.repeat(32);

const NO_EFFECTS: Effects = {
  claimedNullifiers: [],
  claimedShieldedReceives: [],
  claimedShieldedSpends: [],
  claimedContractCalls: [],
  shieldedMints: new Map(),
  unshieldedMints: new Map(),
  unshieldedInputs: new Map(),
  unshieldedOutputs: new Map(),
  claimedUnshieldedSpends: new Map(),
};

/**
 * `some(left(address))`, as `kernel.caller()` reads a contract: that there is
 * a caller, then which one.
 */
const encodedCaller = (address: string): AlignedValue[] => {
  const bytes32 = new CompactTypeBytes(32);
  return [
    {
      value: CompactTypeBoolean.toValue(true),
      alignment: CompactTypeBoolean.alignment(),
    },
    {
      value: [
        ...CompactTypeBoolean.toValue(true),
        ...bytes32.toValue(encodeContractAddress(address)),
        ...bytes32.toValue(new Uint8Array(32)),
      ],
      alignment: [
        ...CompactTypeBoolean.alignment(),
        ...bytes32.alignment(),
        ...bytes32.alignment(),
      ],
    },
  ];
};

/** The values a transcript pins, in order. */
const pinnedReads = ({ publicTranscript }: CallProofData): AlignedValue[] =>
  publicTranscript.flatMap((op) =>
    typeof op === 'object' && 'popeq' in op ? [op.popeq.result] : [],
  );

describe.skipIf(isLiveBackend())('AuthContractCaller: privacy', () => {
  let auth: Deployed;
  let call: CallProofData;

  beforeAll(async () => {
    const world = new CrossContractWorld();
    auth = await world.deploy(MockAuthContractCaller);
    call = callTo(
      await world.build(auth, 'authenticate', [], {
        caller: contractCaller(VAULT),
      }),
      auth,
    );
  });

  it('publishes the calling contract and no other read', () => {
    expect(pinnedReads(call)).toStrictEqual(encodedCaller(VAULT));
  });

  it('records no private output and no effect', () => {
    expect(call.privateTranscriptOutputs).toStrictEqual([]);
    expect(call.finalQueryContext.effects).toStrictEqual(NO_EFFECTS);
  });

  describe('replay', () => {
    const replayUnder = (caller?: PublicAddress) =>
      replayTranscript(transcriptOf(call), auth.state, caller);

    it('passes under the contract the transcript was built for', () => {
      expect(replayUnder(contractCaller(VAULT)).state.encode()).toStrictEqual(
        auth.state.state.encode(),
      );
    });

    it.each<[string, PublicAddress | undefined]>([
      ['no caller', undefined],
      ['a user', userCaller(USER)],
      ['a user at the bytes of that contract', userCaller(VAULT)],
      ['another contract', contractCaller(OTHER_VAULT)],
    ])('is rejected under %s', (_, caller) => {
      expect(() => replayUnder(caller)).toThrow('mismatch between expected');
    });
  });
});
