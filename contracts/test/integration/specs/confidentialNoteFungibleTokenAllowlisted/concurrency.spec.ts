/**
 * Concurrency claims for the core token composed with `AllowlistPrivate`.
 *
 * Every case builds two calls against one snapshot, lands the first, then
 * applies the second. See `#test-utils/concurrency/types.ts` for why that
 * reproduces a real conflict deterministically.
 *
 * The composed mock's spends write nothing to the list, so a spend landing
 * first never blocks a removal, and a removal landing first fails every
 * in-flight spend or mint, whoever it removed.
 */

import { randomBytes } from 'node:crypto';
import type {
  ChargedState,
  MerkleTreePathEntry,
} from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { createConcurrencyHarness } from '#test-utils/concurrency/backend.js';
import { labelledSecret } from '#test-utils/concurrency/parties.js';
import { race } from '#test-utils/concurrency/race.js';
import type {
  Call,
  ConcurrencyHarness,
  Outcome,
} from '#test-utils/concurrency/types.js';
import {
  pureCircuits as composed,
  ledger as composedLedger,
  Contract as MockAllowlisted,
} from '../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenAllowlisted/contract/index.js';
import { NOTE_SALT } from '../../presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';
import type {
  Identifier,
  Note,
} from './simulators/ConfidentialNoteFungibleTokenAllowlistedSimulator.js';

type PrivateState = Record<string, never>;

const HOLDERS = ['alice', 'bob'] as const;
type Holder = (typeof HOLDERS)[number];

const ACTORS = ['admin', ...HOLDERS] as const;

/** One instance per actor; the mock reads no witness, so they are identical. */
const contracts = (): Record<
  (typeof ACTORS)[number],
  MockAllowlisted<PrivateState>
> =>
  Object.fromEntries(
    ACTORS.map((name) => [name, new MockAllowlisted<PrivateState>({})]),
  ) as Record<(typeof ACTORS)[number], MockAllowlisted<PrivateState>>;

/** A fresh nonce seed per call, so two mints never collide on a nonce. */
const freshSeed = (): Uint8Array => new Uint8Array(randomBytes(32));

const ACCOUNT: Readonly<Record<Holder | 'carol' | 'dave', Identifier>> = {
  alice: composed.deriveIdentifier(NOTE_SALT, labelledSecret('alice')),
  bob: composed.deriveIdentifier(NOTE_SALT, labelledSecret('bob')),
  carol: composed.deriveIdentifier(NOTE_SALT, labelledSecret('carol')),
  dave: composed.deriveIdentifier(NOTE_SALT, labelledSecret('dave')),
};

const SPENDS = ['mint', 'transfer', 'burn'] as const;
type Spend = (typeof SPENDS)[number];

/** `_allow` adds dave, `_disallow` removes carol: neither touches a party to the spend. */
const EDITS = ['_allow', '_disallow'] as const;
type Edit = (typeof EDITS)[number];

/** Every spend and mint pins a root of the list; an edit pins none of the core's. */
const predictComposed = (first: Spend | Edit, second: Spend | Edit): Outcome =>
  first === '_disallow' && (SPENDS as readonly string[]).includes(second)
    ? 'second-rejected'
    : 'both-landed';

const COMPOSED_MATRIX = SPENDS.flatMap((spend) =>
  EDITS.flatMap((edit) => [[edit, spend] as const, [spend, edit] as const]),
).map(([first, second]) => {
  const expected = predictComposed(first, second);
  return {
    first,
    second,
    expected,
    name:
      expected === 'both-landed'
        ? `should let ${first} and ${second} both land`
        : `should not let ${second} land after ${first}`,
  };
});

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenAllowlisted: concurrency composed with the core',
  () => {
    let harness: ConcurrencyHarness;
    let note: Note;

    const view = async () =>
      composedLedger((await harness.snapshot()) as ChargedState);

    const allowPathOf = async (
      account: Identifier,
    ): Promise<MerkleTreePathEntry[]> => {
      const path = (await view()).Allowlist__allowed.findPathForLeaf(
        composed.leafOf(account),
      );
      if (path === undefined) throw new Error('test setup: account not listed');
      return path.path;
    };

    const notePathOf = async (
      n: Note,
      owner: Identifier,
    ): Promise<MerkleTreePathEntry[]> => {
      const path = (await view()).Core__commitments.findPathForLeaf(
        composed.commitOf(n, owner),
      );
      if (path === undefined) throw new Error('test setup: note not committed');
      return path.path;
    };

    const callFor = async (op: Spend | Edit): Promise<Call> => {
      switch (op) {
        case '_allow':
          return { actor: 'admin', circuitId: '_allow', args: [ACCOUNT.dave] };
        case '_disallow':
          return {
            actor: 'admin',
            circuitId: '_disallow',
            args: [ACCOUNT.carol, await allowPathOf(ACCOUNT.carol)],
          };
        case 'mint':
          return {
            actor: 'admin',
            circuitId: 'mint',
            args: [
              ACCOUNT.bob,
              10n,
              await allowPathOf(ACCOUNT.bob),
              freshSeed(),
            ],
          };
        case 'transfer':
          return {
            actor: 'alice',
            circuitId: 'transfer',
            args: [
              ACCOUNT.bob,
              30n,
              note,
              await notePathOf(note, ACCOUNT.alice),
              await allowPathOf(ACCOUNT.alice),
              await allowPathOf(ACCOUNT.bob),
              labelledSecret('alice'),
              freshSeed(),
            ],
          };
        case 'burn':
          return {
            actor: 'alice',
            circuitId: 'burn',
            args: [
              30n,
              note,
              await notePathOf(note, ACCOUNT.alice),
              await allowPathOf(ACCOUNT.alice),
              labelledSecret('alice'),
              freshSeed(),
            ],
          };
      }
    };

    beforeEach(async () => {
      harness = await createConcurrencyHarness({
        contracts: contracts(),
        privateState: {},
        constructorArgs: [NOTE_SALT],
      });
      for (const account of [ACCOUNT.alice, ACCOUNT.bob, ACCOUNT.carol]) {
        await harness.apply({
          actor: 'admin',
          circuitId: '_allow',
          args: [account],
        });
      }
      note = await harness.apply<Note>({
        actor: 'admin',
        circuitId: 'mint',
        args: [
          ACCOUNT.alice,
          100n,
          await allowPathOf(ACCOUNT.alice),
          freshSeed(),
        ],
      });
    });

    for (const testCase of COMPOSED_MATRIX) {
      it(testCase.name, async () => {
        const before = (await view()).Core__commitments.firstFree();

        const verdict = await race(
          harness,
          await callFor(testCase.first),
          await callFor(testCase.second),
        );

        expect(verdict.outcome).toBe(testCase.expected);
        const outputs = (op: Spend | Edit): bigint =>
          op === 'transfer' ? 2n : op === 'mint' || op === 'burn' ? 1n : 0n;
        const landed =
          outputs(testCase.first) +
          (verdict.outcome === 'both-landed' ? outputs(testCase.second) : 0n);
        expect((await view()).Core__commitments.firstFree()).toBe(
          before + landed,
        );
      });
    }
  },
);
