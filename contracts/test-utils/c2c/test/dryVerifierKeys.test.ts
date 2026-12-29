import {
  ChargedState,
  ContractState,
  StateValue,
  verifierKeyHashOf,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { dryExpectedVk, dryKeyedState } from '../dryVerifierKeys.js';

const ADDRESS = 'c7'.repeat(32);
const OTHER_ADDRESS = '5a'.repeat(32);

const STATE = new ChargedState(
  StateValue.newArray().arrayPush(StateValue.newNull()),
);

/** The key hashes of `circuitIds`, read as the runtime reads them. */
const deployedHashes = (
  state: ContractState,
  circuitIds: readonly string[],
): Record<string, string | undefined> =>
  Object.fromEntries(
    circuitIds.map((id) => {
      const key = state.operation(id)?.verifierKey;
      return [id, key && verifierKeyHashOf(key)];
    }),
  );

describe.skipIf(isLiveBackend())('dry verifier keys', () => {
  it('agree between the deployed state and the expected record for each listed circuit', () => {
    const circuits = ['pause', 'unpause'];

    expect(
      deployedHashes(dryKeyedState(ADDRESS, STATE, circuits), circuits),
    ).toStrictEqual(dryExpectedVk(ADDRESS, circuits));
  });

  it('leave an unlisted circuit without a key', () => {
    expect(
      dryKeyedState(ADDRESS, STATE, ['pause']).operation('unpause'),
    ).toBeUndefined();
    expect(Object.keys(dryExpectedVk(ADDRESS, ['pause']))).toStrictEqual([
      'pause',
    ]);
  });

  it('differ between two circuits and between two addresses', () => {
    const { pause, unpause } = dryExpectedVk(ADDRESS, ['pause', 'unpause']);
    const { pause: elsewhere } = dryExpectedVk(OTHER_ADDRESS, ['pause']);

    expect(new Set([pause, unpause, elsewhere]).size).toBe(3);
  });

  it('keep the ledger state they are given', () => {
    const state = dryKeyedState(ADDRESS, STATE, ['pause']);

    expect(state).toBeInstanceOf(ContractState);
    expect(state.data.state.encode()).toStrictEqual(STATE.state.encode());
  });
});
