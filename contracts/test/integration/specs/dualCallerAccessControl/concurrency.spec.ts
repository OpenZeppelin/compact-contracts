import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CrossContractWorld,
  callTo,
} from '#test-utils/c2c/CrossContractWorld.js';
import { contractCaller } from '#test-utils/c2c/caller.js';
import { createConcurrencyHarness } from '#test-utils/concurrency/backend.js';
import { race } from '#test-utils/concurrency/race.js';
import type { ConcurrencyHarness } from '#test-utils/concurrency/types.js';
import type { Identifier } from '../../fixtures/authentication.js';
import {
  asContract,
  contractAccount,
  contractCalls,
  digest32,
  forwarderTo,
  keyCalls,
  MISMATCH,
  makeKeyUser,
  replay,
  SALT,
} from '../../fixtures/crossContract.js';
import {
  ADMIN,
  ADMIN_CONTRACT,
  accessControlParty,
  DEFAULT_ADMIN_ROLE,
  deployAccessControl,
  deployManagedByContract,
  deployRoleHolder,
  GRANTEE,
  guardedBy,
  NO_ADMIN_ROLE,
  ROLE,
  STRANGER,
} from '../../fixtures/dualCallerAccessControl.js';

/**
 * Which guarded calls in flight a landed call rejects. Each case builds two
 * calls on one snapshot, lands the first and replays the second.
 *
 * A dry replay checks the reads a call pins and nothing else. A call that
 * passes here can still be rejected on a node: a grant adds a map entry, which
 * can cost a call in flight its gas budget.
 */

const HOLDER = makeKeyUser('HOLDER');
const HOLDER_CONTRACT = 'd0'.repeat(32);
/** Nobody holds it until a test grants it. */
const NEW_ROLE = digest32('NEW_ROLE');

const PATHS = [
  {
    path: 'key',
    admin: ADMIN.identifier,
    holder: HOLDER.identifier,
    byAdmin: keyCalls('admin'),
    byHolder: keyCalls('holder'),
  },
  {
    path: 'contract',
    admin: contractAccount(ADMIN_CONTRACT),
    holder: contractAccount(HOLDER_CONTRACT),
    byAdmin: contractCalls('admin', ADMIN_CONTRACT),
    byHolder: contractCalls('holder', HOLDER_CONTRACT),
  },
];

const REJECTED = {
  outcome: 'second-rejected',
  reason: expect.stringContaining(MISMATCH),
};
const BOTH_LANDED = { outcome: 'both-landed' };

describe.skipIf(isLiveBackend())('DualCallerAccessControl: concurrency', () => {
  describe.each(PATHS)(
    'on the entry points for a $path',
    ({ admin, holder, byAdmin, byHolder }) => {
      let harness: ConcurrencyHarness;

      const holds = (role: Uint8Array, account: Identifier) =>
        harness.apply<boolean>({
          actor: 'admin',
          circuitId: 'hasRole',
          args: [role, account],
        });

      // `holder` and STRANGER hold ROLE.
      beforeEach(async () => {
        harness = await createConcurrencyHarness<undefined>({
          contracts: {
            admin: accessControlParty(ADMIN),
            holder: accessControlParty(HOLDER),
          },
          privateState: undefined,
          constructorArgs: [SALT, admin, ...NO_ADMIN_ROLE],
        });
        for (const account of [holder, STRANGER.identifier]) {
          await harness.apply(byAdmin('grantRole', [ROLE, account]));
        }
      });

      it.each([
        ['a revoke', byAdmin('revokeRole', [ROLE, holder])],
        ['a renounce', byHolder('renounceRole', [ROLE, holder])],
      ])(
        'rejects an in-flight check of a role after %s of it',
        async (_, landed) => {
          const verdict = await race(
            harness,
            landed,
            byHolder('assertOnlyRole', [ROLE]),
          );

          expect(verdict).toStrictEqual(REJECTED);
          expect(await holds(ROLE, holder)).toBe(false);
        },
      );

      it.each([
        ['a grant to another account', 'grantRole', ROLE, GRANTEE, true],
        ['a revoke of another holder', 'revokeRole', ROLE, STRANGER, false],
        ['a first grant of another role', 'grantRole', NEW_ROLE, GRANTEE, true],
      ])(
        'pins in a check no read that %s changes',
        async (_, circuit, role, { identifier }, held) => {
          const verdict = await race(
            harness,
            byAdmin(circuit, [role, identifier]),
            byHolder('assertOnlyRole', [ROLE]),
          );

          expect(verdict).toStrictEqual(BOTH_LANDED);
          expect(await holds(role, identifier)).toBe(held);
        },
      );

      it('pins in a check no read that a revoke of another role of the same holder changes', async () => {
        await harness.apply(byAdmin('grantRole', [NEW_ROLE, holder]));

        const verdict = await race(
          harness,
          byAdmin('revokeRole', [NEW_ROLE, holder]),
          byHolder('assertOnlyRole', [ROLE]),
        );

        expect(verdict).toStrictEqual(BOTH_LANDED);
        expect(await holds(NEW_ROLE, holder)).toBe(false);
      });

      it('pins in a grant no read that a grant of the same role to another account changes', async () => {
        const other = makeKeyUser('OTHER_GRANTEE').identifier;

        const verdict = await race(
          harness,
          byAdmin('grantRole', [ROLE, GRANTEE.identifier]),
          byAdmin('grantRole', [ROLE, other]),
        );

        expect(verdict).toStrictEqual(BOTH_LANDED);
        expect(await holds(ROLE, GRANTEE.identifier)).toBe(true);
        expect(await holds(ROLE, other)).toBe(true);
      });

      it('rejects an in-flight first grant of a role after another first grant of it', async () => {
        const verdict = await race(
          harness,
          byAdmin('grantRole', [NEW_ROLE, GRANTEE.identifier]),
          byAdmin('grantRole', [NEW_ROLE, STRANGER.identifier]),
        );

        expect(verdict).toStrictEqual(REJECTED);
        expect(await holds(NEW_ROLE, STRANGER.identifier)).toBe(false);
      });

      it.each([
        ['grant', 'grantRole', GRANTEE.identifier, true],
        ['revoke', 'revokeRole', holder, false],
      ])(
        'rejects an in-flight %s after the same call',
        async (_, circuit, account, held) => {
          const call = byAdmin(circuit, [ROLE, account]);

          expect(await race(harness, call, call)).toStrictEqual(REJECTED);
          expect(await holds(ROLE, account)).toBe(held);
        },
      );

      it('pins in a check the value of the role entry: rejected while the role is revoked, replays again once it is granted', async () => {
        const inFlight = await harness.build(
          byHolder('assertOnlyRole', [ROLE]),
          await harness.snapshot(),
        );

        await harness.apply(byAdmin('revokeRole', [ROLE, holder]));
        expect(await harness.attempt(inFlight)).toStrictEqual({
          outcome: 'rejected',
          reason: expect.stringContaining(MISMATCH),
        });

        await harness.apply(byAdmin('grantRole', [ROLE, holder]));
        expect(await harness.attempt(inFlight)).toStrictEqual({
          outcome: 'landed',
        });
      });

      it('rejects an in-flight grant after a grant and a revoke that created the entry of the account, and replays it after two that restored it', async () => {
        const grant = byAdmin('grantRole', [ROLE, GRANTEE.identifier]);
        const revoke = byAdmin('revokeRole', [ROLE, GRANTEE.identifier]);
        const grantAndRevokeBefore = async () => {
          const inFlight = await harness.build(grant, await harness.snapshot());
          await harness.apply(grant);
          await harness.apply(revoke);
          return harness.attempt(inFlight);
        };

        expect(await grantAndRevokeBefore()).toStrictEqual({
          outcome: 'rejected',
          reason: expect.stringContaining(MISMATCH),
        });
        expect(await grantAndRevokeBefore()).toStrictEqual({
          outcome: 'landed',
        });
      });
    },
  );

  describe('in a call tree', () => {
    it('rejects an in-flight grant of a contract admin after its admin role is revoked', async () => {
      const world = new CrossContractWorld();
      const accessControl = await deployAccessControl(world);
      const adminContract = await deployRoleHolder(
        world,
        accessControl.address,
        ADMIN_CONTRACT,
      );
      const caller = contractCaller(ADMIN_CONTRACT);
      const adminRole = [DEFAULT_ADMIN_ROLE, contractAccount(ADMIN_CONTRACT)];
      await world.call(accessControl, 'grantRole', adminRole);

      const builtOn = accessControl.state;
      const inFlight = callTo(
        await world.build(adminContract, 'callGrantRoleAsContract', [
          ROLE,
          GRANTEE.identifier,
        ]),
        accessControl,
      );
      await world.call(accessControl, 'revokeRole', adminRole);

      expect(() => replay(inFlight, builtOn, caller)).not.toThrow();
      expect(() => replay(inFlight, accessControl.state, caller)).toThrow(
        MISMATCH,
      );
    });

    it.each(guardedBy(contractAccount(ADMIN_CONTRACT)))(
      'records for $circuit what a direct call by the admin contract records',
      async ({ circuit, args, forwarded }) => {
        const { world, accessControl, adminContract } =
          await deployManagedByContract();
        const nested = callTo(
          await world.build(adminContract, forwarderTo(circuit), forwarded),
          accessControl,
        );
        const direct = callTo(
          await world.build(accessControl, asContract(circuit), args, {
            caller: contractCaller(ADMIN_CONTRACT),
          }),
          accessControl,
        );

        expect(direct.publicTranscript).toStrictEqual(nested.publicTranscript);
        expect(direct.finalQueryContext.effects).toStrictEqual(
          nested.finalQueryContext.effects,
        );
      },
    );
  });
});
