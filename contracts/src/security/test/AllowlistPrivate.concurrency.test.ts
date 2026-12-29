/**
 * Concurrency claims for `AllowlistPrivate`.
 *
 * Every case builds two calls against one snapshot, lands the first, then
 * applies the second. See `#test-utils/concurrency/types.ts` for why that
 * reproduces a real conflict deterministically.
 *
 * What each operation pins:
 *
 *   `assertAllowed`   "its root is in `_allowed`'s history"
 *   `_allow`          "the leaf is not in `_members`"
 *   `_disallow`       "its root is in `_allowed`'s history", then resets the
 *                     history to the current root
 *
 * Inserts pin nothing, and a removal leaves no earlier root in history. So a
 * removal fails every in-flight `assertAllowed` and `_disallow`, two `_allow`
 * of one account conflict, and nothing else does. Every verdict is asserted
 * against {@link predict}, the model above; a disagreement is a finding.
 */

import type {
  ChargedState,
  MerkleTreePathEntry,
} from '@midnightntwrk/compact-runtime-v1';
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
  Outcome,
} from '#test-utils/concurrency/types.js';
import {
  pureCircuits as allowlist,
  Contract as MockAllowlistPrivate,
  ledger as standaloneLedger,
} from '../../../artifacts/security/test/mocks/MockAllowlistPrivate/contract/index.js';
import {
  type Identifier,
  slotOf,
} from './simulators/AllowlistPrivateSimulator.js';

type PrivateState = Record<string, never>;

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

const keyAccount = (label: string): Identifier => ({
  is_left: true,
  left: labelledSecret(label),
  right: { bytes: new Uint8Array(32) },
});

/** Listed before every case. */
const MEMBERS = ['M0', 'M1', 'M2', 'M3'].map(keyAccount);

/** Not listed: the only accounts an `_allow` can be built for. */
const CANDIDATES = ['N0', 'N1'].map(keyAccount);

const OPERATIONS = ['assertAllowed', '_allow', '_disallow'] as const;

type Operation = (typeof OPERATIONS)[number];

/** Whether the call pins "my root is in history". */
const PINS_ROOT: Readonly<Record<Operation, boolean>> = {
  assertAllowed: true,
  _allow: false,
  _disallow: true,
};

/** Whether the call drops every earlier root from history. */
const RESETS_HISTORY: Readonly<Record<Operation, boolean>> = {
  assertAllowed: false,
  _allow: false,
  _disallow: true,
};

/**
 * The second call fails only when the first dropped the root it pinned, or
 * both add one account.
 */
const predict = (
  first: Operation,
  second: Operation,
  sameAccount: boolean,
): Outcome =>
  (RESETS_HISTORY[first] && PINS_ROOT[second]) ||
  (first === '_allow' && second === '_allow' && sameAccount)
    ? 'second-rejected'
    : 'both-landed';

/** The two calls target one account only when both are `_allow` or neither is. */
const canShare = (first: Operation, second: Operation): boolean =>
  (first === '_allow') === (second === '_allow');

interface MatrixCase {
  readonly first: Operation;
  readonly second: Operation;
  readonly sameAccount: boolean;
  readonly expected: Outcome;
  readonly name: string;
}

const describeCase = (
  first: Operation,
  second: Operation,
  sameAccount: boolean,
  expected: Outcome,
): string => {
  const accounts = canShare(first, second)
    ? sameAccount
      ? ' on one account'
      : ' on two accounts'
    : '';
  return expected === 'both-landed'
    ? `should let ${first} and ${second} both land${accounts}`
    : `should not let ${second} land after ${first}${accounts}`;
};

const MATRIX: readonly MatrixCase[] = OPERATIONS.flatMap((first) =>
  OPERATIONS.flatMap((second) =>
    (canShare(first, second) ? [true, false] : [false]).map((sameAccount) => {
      const expected = predict(first, second, sameAccount);
      return {
        first,
        second,
        sameAccount,
        expected,
        name: describeCase(first, second, sameAccount, expected),
      };
    }),
  ),
);

describe.skipIf(isLiveBackend())('AllowlistPrivate: concurrency', () => {
  let harness: ConcurrencyHarness;

  const view = async () =>
    standaloneLedger((await harness.snapshot()) as ChargedState);

  const pathOf = async (
    account: Identifier,
  ): Promise<MerkleTreePathEntry[] | undefined> =>
    (await view()).AllowlistPrivate__allowed.findPathForLeaf(
      allowlist.leafOf(account),
    )?.path;

  /** The call for `operation`, aimed at `account`. */
  const callFor = async (
    operation: Operation,
    account: Identifier,
  ): Promise<Call> => {
    if (operation === '_allow') {
      return { actor: 'admin', circuitId: '_allow', args: [account] };
    }
    const path = await pathOf(account);
    if (path === undefined) throw new Error('test setup: account not listed');
    return { actor: 'admin', circuitId: operation, args: [account, path] };
  };

  /** The two accounts of a case: members, or candidates for `_allow`. */
  const targets = (
    testCase: MatrixCase,
  ): [first: Identifier, second: Identifier] => {
    const pool = (op: Operation) => (op === '_allow' ? CANDIDATES : MEMBERS);
    const first = pool(testCase.first)[0];
    const second = testCase.sameAccount ? first : pool(testCase.second)[1];
    return [first, second];
  };

  beforeEach(async () => {
    harness = await createConcurrencyHarness({
      contracts: createParties<
        Record<string, never>,
        MockAllowlistPrivate<PrivateState>
      >(['admin'], {
        wallet: () => ({}),
        contract: () => new MockAllowlistPrivate<PrivateState>({}),
      }).contracts,
      privateState: {},
    });
    for (const account of MEMBERS) {
      await harness.apply({
        actor: 'admin',
        circuitId: '_allow',
        args: [account],
      });
    }
  });

  for (const testCase of MATRIX) {
    it(testCase.name, async () => {
      const [firstAccount, secondAccount] = targets(testCase);

      const verdict = await race(
        harness,
        await callFor(testCase.first, firstAccount),
        await callFor(testCase.second, secondAccount),
      );

      expect(verdict.outcome).toBe(testCase.expected);
      if (verdict.outcome === 'second-rejected') {
        expect(verdict.reason).not.toBe('');
      }

      // The list after the race: what landed, and only that.
      const live = new Set(MEMBERS.map((a) => hex(allowlist.leafOf(a))));
      const landed: [Operation, Identifier][] = [
        [testCase.first, firstAccount],
        ...(verdict.outcome === 'both-landed'
          ? [[testCase.second, secondAccount] as [Operation, Identifier]]
          : []),
      ];
      for (const [op, account] of landed) {
        const leaf = hex(allowlist.leafOf(account));
        if (op === '_allow') live.add(leaf);
        if (op === '_disallow') live.delete(leaf);
      }
      const state = await view();
      expect(
        [...state.AllowlistPrivate__members].map(hex).sort(),
      ).toStrictEqual([...live].sort());
      for (const account of [...MEMBERS, ...CANDIDATES]) {
        const isLive = live.has(hex(allowlist.leafOf(account)));
        expect(await pathOf(account)).toSatisfy(
          (path) => (path !== undefined) === isLive,
        );
      }
    });
  }

  // A removal built before an addition still clears its own slot.
  it('should tombstone the proven slot when an addition lands first', async () => {
    const verdict = await race(
      harness,
      await callFor('_allow', CANDIDATES[0]),
      await callFor('_disallow', MEMBERS[1]),
    );

    expect(verdict.outcome).toBe('both-landed');
    const state = await view();
    expect(state.AllowlistPrivate__allowed.firstFree()).toBe(5n);
    for (const [slot, account] of [
      [0, MEMBERS[0]],
      [2, MEMBERS[2]],
      [3, MEMBERS[3]],
      [4, CANDIDATES[0]],
    ] as const) {
      const path = await pathOf(account);
      expect(path).toBeDefined();
      expect(slotOf(path ?? [])).toBe(BigInt(slot));
    }
  });

  // The duplicate pins only "the leaf is not in `_members`", which the
  // removal makes true again.
  it('should let an _allow rejected while the account is listed land after its _disallow', async () => {
    const account = CANDIDATES[0];
    const leaf = allowlist.leafOf(account);
    const snapshot = await harness.snapshot();
    const first = await harness.build(
      await callFor('_allow', account),
      snapshot,
    );
    const duplicate = await harness.build(
      await callFor('_allow', account),
      snapshot,
    );
    await harness.land(first);

    expect((await harness.attempt(duplicate)).outcome).toBe('rejected');

    await harness.apply(await callFor('_disallow', account));
    expect((await view()).AllowlistPrivate__members.member(leaf)).toBe(false);

    expect(await harness.attempt(duplicate)).toStrictEqual({
      outcome: 'landed',
    });
    expect((await view()).AllowlistPrivate__members.member(leaf)).toBe(true);
    expect(slotOf((await pathOf(account)) ?? [])).toBe(5n);
  });
});
