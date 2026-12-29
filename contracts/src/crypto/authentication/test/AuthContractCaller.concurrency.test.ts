/**
 * Concurrency claim for `AuthContractCaller`: reading the caller pins no ledger
 * state, so the transcript of `authenticate` replays on any ledger.
 *
 * Dry only: the live backend cannot set a caller. A dry replay checks pinned
 * reads and nothing else a node checks.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import {
  CrossContractWorld,
  callTo,
} from '#test-utils/c2c/CrossContractWorld.js';
import { contractCaller } from '#test-utils/c2c/caller.js';
import {
  replayTranscript,
  transcriptOf,
} from '#test-utils/concurrency/replayTranscript.js';
import * as MockAuthContractCaller from '../../../../artifacts/crypto/authentication/test/mocks/MockAuthContractCaller/contract/index.js';
import * as MockAuthPrfPseudonym from '../../../../artifacts/crypto/authentication/test/mocks/MockAuthPrfPseudonym/contract/index.js';

const CALLER = contractCaller('c7'.repeat(32));

describe.skipIf(isLiveBackend())('AuthContractCaller: concurrency', () => {
  // `MockAuthContractCaller` has no ledger field, so its own state cannot move.
  // The other state is that of a mock that has one.
  it('pins no ledger state', async () => {
    const world = new CrossContractWorld();
    const auth = await world.deploy(MockAuthContractCaller);
    const { state: other } = await world.deploy(MockAuthPrfPseudonym);
    expect(other.state.encode()).not.toStrictEqual(auth.state.state.encode());

    const tree = await world.build(auth, 'authenticate', [], {
      caller: CALLER,
    });
    const after = replayTranscript(
      transcriptOf(callTo(tree, auth)),
      other,
      CALLER,
    );

    expect(after.state.encode()).toStrictEqual(other.state.encode());
  });
});
