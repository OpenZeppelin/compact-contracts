import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { callTo } from '#test-utils/c2c/CrossContractWorld.js';
import { contractCaller } from '#test-utils/c2c/caller.js';
import { createConcurrencyHarness } from '#test-utils/concurrency/backend.js';
import { race } from '#test-utils/concurrency/race.js';
import type { ConcurrencyHarness } from '#test-utils/concurrency/types.js';
import type { Identifier } from '../../fixtures/authentication.js';
import {
  asContract,
  contractAccount,
  contractCalls,
  forwarderTo,
  keyCalls,
  MISMATCH,
  replay,
  STRANGER_CONTRACT,
  ZERO_KEY_ACCOUNT,
} from '../../fixtures/crossContract.js';
import {
  deployOwnedByContract,
  GUARDED,
  NEW_OWNER,
  OWNER,
  OWNER_CONTRACT,
  ownableArgs,
  ownableParty,
  STRANGER,
} from '../../fixtures/dualCallerOwnable.js';

/**
 * Which guarded calls in flight a landed call rejects. Each case builds two
 * calls on one snapshot, lands the first and replays the second.
 *
 * A dry replay checks the reads a call pins and nothing else. A call that
 * passes here can still be rejected on a node, by its gas budget for one.
 */

/** The two ways to act as an owner. `next` is the owner after a handover. */
const PATHS = [
  {
    path: 'key',
    contractOwner: undefined,
    owner: OWNER.identifier,
    next: STRANGER.identifier,
    byOwner: keyCalls('owner'),
    byNext: keyCalls('next'),
  },
  {
    path: 'contract',
    contractOwner: OWNER_CONTRACT,
    owner: contractAccount(OWNER_CONTRACT),
    next: contractAccount(STRANGER_CONTRACT),
    byOwner: contractCalls('owner', OWNER_CONTRACT),
    byNext: contractCalls('next', STRANGER_CONTRACT),
  },
];

describe.skipIf(isLiveBackend())('DualCallerOwnable: concurrency', () => {
  describe.each(PATHS)(
    'on the entry points for a $path',
    ({ contractOwner, owner, next, byOwner, byNext }) => {
      let harness: ConcurrencyHarness;

      const storedOwner = () =>
        harness.apply<Identifier>({
          actor: 'owner',
          circuitId: 'owner',
          args: [],
        });

      beforeEach(async () => {
        harness = await createConcurrencyHarness<undefined>({
          contracts: {
            owner: ownableParty(OWNER),
            next: ownableParty(STRANGER),
          },
          privateState: undefined,
          constructorArgs: ownableArgs(contractOwner),
        });
      });

      const HANDOVERS = [
        {
          first: 'a transfer to a key',
          landed: byOwner('transferOwnership', [STRANGER.identifier]),
          ownerAfter: STRANGER.identifier,
        },
        {
          first: 'a transfer to a contract',
          landed: byOwner('transferOwnership', [
            contractAccount(STRANGER_CONTRACT),
          ]),
          ownerAfter: contractAccount(STRANGER_CONTRACT),
        },
        {
          first: 'a renounce',
          landed: byOwner('renounceOwnership'),
          ownerAfter: ZERO_KEY_ACCOUNT,
        },
      ];

      it.each(
        HANDOVERS.flatMap((handover) =>
          GUARDED.map((inFlight) => ({
            ...handover,
            ...inFlight,
          })),
        ),
      )(
        'rejects an in-flight $circuit after $first',
        async ({ landed, ownerAfter, circuit, args }) => {
          const verdict = await race(harness, landed, byOwner(circuit, args));

          expect(verdict).toStrictEqual({
            outcome: 'second-rejected',
            reason: expect.stringContaining(MISMATCH),
          });
          expect(await storedOwner()).toStrictEqual(ownerAfter);
        },
      );

      const KEEP_OWNER = [
        { first: 'a check', landed: byOwner('assertOnlyOwner') },
        {
          first: 'a transfer to the current owner',
          landed: byOwner('transferOwnership', [owner]),
        },
      ];
      const OWNER_AFTER: Record<string, Identifier> = {
        assertOnlyOwner: owner,
        transferOwnership: NEW_OWNER.identifier,
        renounceOwnership: ZERO_KEY_ACCOUNT,
      };

      it.each(
        KEEP_OWNER.flatMap((keep) =>
          GUARDED.map((inFlight) => ({
            ...keep,
            ...inFlight,
          })),
        ),
      )(
        'pins in $circuit no read that $first changes',
        async ({ landed, circuit, args }) => {
          const verdict = await race(harness, landed, byOwner(circuit, args));

          expect(verdict).toStrictEqual({ outcome: 'both-landed' });
          expect(await storedOwner()).toStrictEqual(OWNER_AFTER[circuit]);
        },
      );

      it.each(GUARDED)(
        'pins in $circuit the value of the owner: rejected while ownership is elsewhere, replays again once it is back',
        async ({ circuit, args }) => {
          const inFlight = await harness.build(
            byOwner(circuit, args),
            await harness.snapshot(),
          );

          await harness.apply(byOwner('transferOwnership', [next]));
          expect(await harness.attempt(inFlight)).toStrictEqual({
            outcome: 'rejected',
            reason: expect.stringContaining(MISMATCH),
          });

          await harness.apply(byNext('transferOwnership', [owner]));
          expect(await harness.attempt(inFlight)).toStrictEqual({
            outcome: 'landed',
          });
          expect(await storedOwner()).toStrictEqual(OWNER_AFTER[circuit]);
        },
      );
    },
  );

  describe('in a call tree', () => {
    it.each(GUARDED)(
      'rejects an in-flight $circuit of the owner contract after its own transfer',
      async ({ circuit, args }) => {
        const { world, ownable, ownerContract } = await deployOwnedByContract();
        const caller = contractCaller(ownerContract.address);
        const builtOn = ownable.state;
        const inFlight = callTo(
          await world.build(ownerContract, forwarderTo(circuit), args),
          ownable,
        );

        await world.call(ownerContract, 'callTransferOwnershipAsContract', [
          STRANGER.identifier,
        ]);

        expect(() => replay(inFlight, builtOn, caller)).not.toThrow();
        expect(() => replay(inFlight, ownable.state, caller)).toThrow(MISMATCH);
      },
    );

    it.each(GUARDED)(
      'records for $circuit what a direct call by the owner contract records',
      async ({ circuit, args }) => {
        const { world, ownable, ownerContract } = await deployOwnedByContract();
        const nested = callTo(
          await world.build(ownerContract, forwarderTo(circuit), args),
          ownable,
        );
        const direct = callTo(
          await world.build(ownable, asContract(circuit), args, {
            caller: contractCaller(ownerContract.address),
          }),
          ownable,
        );

        expect(direct.publicTranscript).toStrictEqual(nested.publicTranscript);
        expect(direct.finalQueryContext.effects).toStrictEqual(
          nested.finalQueryContext.effects,
        );
      },
    );
  });
});
