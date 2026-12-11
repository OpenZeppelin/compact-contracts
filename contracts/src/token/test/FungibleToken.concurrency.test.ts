/**
 * Concurrency claims for `FungibleToken`.
 *
 * Every case builds two calls against one snapshot, lands the first, then
 * applies the second. See `#test-utils/concurrency/types.ts` for why that
 * reproduces a real conflict deterministically.
 *
 * A transfer to an account without a balance entry pins "the entry is absent",
 * so any call that inserts that entry first rejects it. A zero-value call
 * inserts nothing.
 */

import type { ChargedState } from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { createConcurrencyHarness } from '#test-utils/concurrency/backend.js';
import {
  createParties,
  labelledSecret,
} from '#test-utils/concurrency/parties.js';
import { race } from '#test-utils/concurrency/race.js';
import type {
  Call,
  ConcurrencyHarness,
} from '#test-utils/concurrency/types.js';
import {
  type Caller,
  type ContractAddress,
  type Either,
  ledger,
  Contract as MockFungibleToken,
} from '../../../artifacts/token/test/mocks/MockFungibleToken/contract/index.js';

type PrivateState = Record<string, never>;
type Account = Either<Uint8Array, ContractAddress>;

const account = (label: string): Account => ({
  is_left: true,
  left: labelledSecret(label),
  right: { bytes: new Uint8Array(32) },
});

const callerOf = (identifier: Account): Caller => ({ identifier });

const ALICE = account('ALICE');
const BOB = account('BOB');
const MALLORY = account('MALLORY');
/** Holds no balance entry before each case. */
const FRESH = account('FRESH');
const OTHER_FRESH = account('OTHER_FRESH');

const SUPPLY = 1000n;
const AMOUNT = 100n;

/** The runtime's rejection of a `member` read built as false, replayed as true. */
const PINNED_READ_DIVERGED =
  'mismatch between expected (<[-]: b1>) and actual (<[01]: b1>) read';

const transfer = (actor: string, from: Account, to: Account): Call => ({
  actor,
  circuitId: 'transfer',
  args: [callerOf(from), to, AMOUNT],
});

const zeroValueTransferFrom = (
  actor: string,
  spender: Account,
  from: Account,
  to: Account,
): Call => ({
  actor,
  circuitId: 'transferFrom',
  args: [callerOf(spender), from, to, 0n],
});

describe.skipIf(isLiveBackend())('FungibleToken: concurrency', () => {
  let harness: ConcurrencyHarness;

  const balances = async () =>
    ledger((await harness.snapshot()) as ChargedState).FungibleToken__balances;

  beforeEach(async () => {
    harness = await createConcurrencyHarness({
      contracts: createParties<
        Record<string, never>,
        MockFungibleToken<PrivateState>
      >(['alice', 'bob', 'mallory'], {
        wallet: () => ({}),
        contract: () => new MockFungibleToken<PrivateState>({}),
      }).contracts,
      privateState: {},
      constructorArgs: ['NAME', 'SYMBOL', 18n, true],
    });
    for (const holder of [ALICE, BOB]) {
      await harness.apply({
        actor: 'alice',
        circuitId: '_mint',
        args: [holder, SUPPLY],
      });
    }
    expect((await balances()).member(FRESH)).toBe(false);
    expect((await balances()).member(OTHER_FRESH)).toBe(false);
  });

  it('should let a transfer to a fresh account land after a transferFrom of 0 from it', async () => {
    const verdict = await race(
      harness,
      zeroValueTransferFrom('mallory', MALLORY, FRESH, OTHER_FRESH),
      transfer('alice', ALICE, FRESH),
    );

    expect(verdict).toStrictEqual({ outcome: 'both-landed' });
    const state = await balances();
    expect(state.lookup(ALICE)).toBe(SUPPLY - AMOUNT);
    expect(state.lookup(FRESH)).toBe(AMOUNT);
    expect(state.member(OTHER_FRESH)).toBe(false);
  });

  it('should not let a transfer to a fresh account land after a transfer to it', async () => {
    const verdict = await race(
      harness,
      transfer('bob', BOB, FRESH),
      transfer('alice', ALICE, FRESH),
    );

    expect(verdict).toStrictEqual({
      outcome: 'second-rejected',
      reason: PINNED_READ_DIVERGED,
    });
    const state = await balances();
    expect(state.lookup(ALICE)).toBe(SUPPLY);
    expect(state.lookup(BOB)).toBe(SUPPLY - AMOUNT);
    expect(state.lookup(FRESH)).toBe(AMOUNT);
  });
});
