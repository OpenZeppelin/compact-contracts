import type {
  CallProofData,
  PublicAddress,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CrossContractWorld,
  callTo,
  type Deployed,
} from '#test-utils/c2c/CrossContractWorld.js';
import { contractCaller } from '#test-utils/c2c/caller.js';
import {
  ANY_CALLER,
  asContract,
  callersOtherThan,
  contractAccount,
  fieldsHolding,
  forwarderTo,
  type KeyHolder,
  MISMATCH,
  NO_EFFECTS,
  pinnedReads,
  privateOutputs,
  privateOutputsOfCalling,
  READ_FALSE,
  READ_TRUE,
  readCaller,
  replay,
  SALT,
  USER,
} from '../../fixtures/crossContract.js';
import {
  ADMIN,
  ADMIN_CONTRACT,
  DEFAULT_ADMIN_ROLE,
  deployAccessControl,
  deployManagedByContract,
  GRANTEE,
  type GuardedByAdmin,
  guardedBy,
} from '../../fixtures/dualCallerAccessControl.js';

/**
 * What the calls of each path make public, from their recorded proof data.
 *
 * An entry point for keys must not read who calls: the transcript a client
 * records under no caller has to replay under any. An entry point for contracts
 * must read it, and nothing secret.
 */

const GUARDED_BY_KEY = guardedBy(ADMIN.identifier);
const GUARDED_BY_CONTRACT = guardedBy(contractAccount(ADMIN_CONTRACT));

/** The admin holds the role: the role exists, the account has an entry, it is true. */
const ADMIN_CHECK = [READ_TRUE, READ_TRUE, READ_TRUE];

/** The pinned reads after the caller's, with ADMIN_CONTRACT as the only account. */
const READS_AFTER_CALLER: Record<string, string[][]> = {
  assertOnlyRole: ADMIN_CHECK,
  // ROLE has no admin entry, and no holder before the grant or in it.
  grantRole: [READ_FALSE, ...ADMIN_CHECK, READ_FALSE, READ_FALSE],
  // No admin entry either. The last three find the holder.
  revokeRole: [READ_FALSE, ...ADMIN_CHECK, READ_TRUE, READ_TRUE, READ_TRUE],
  renounceRole: ADMIN_CHECK,
};

describe.skipIf(isLiveBackend())('DualCallerAccessControl: privacy', () => {
  let world: CrossContractWorld;
  let accessControl: KeyHolder;

  describe('an entry point for keys', () => {
    beforeEach(async () => {
      world = new CrossContractWorld();
      accessControl = await deployAccessControl(world);
    });

    it.each([
      ...GUARDED_BY_KEY,
      { circuit: 'hasRole', args: [DEFAULT_ADMIN_ROLE, ADMIN.identifier] },
    ])(
      'records the same $circuit transcript under any caller, and it replays under each',
      async ({ circuit, args }) => {
        const calls: CallProofData[] = [];
        for (const [, caller] of ANY_CALLER) {
          const tree = await world.build(accessControl, circuit, args, {
            caller,
          });
          calls.push(callTo(tree, accessControl));
        }

        const [withoutCaller, ...others] = calls;
        for (const call of others) {
          expect(call.publicTranscript).toStrictEqual(
            withoutCaller.publicTranscript,
          );
        }
        for (const [name, caller] of ANY_CALLER) {
          expect(
            () => replay(withoutCaller, accessControl.state, caller),
            name,
          ).not.toThrow();
        }
      },
    );

    it.each(GUARDED_BY_KEY)(
      'keeps the secret key of $circuit in the private outputs, and publishes the salt',
      async ({ circuit, args }) => {
        const call = callTo(
          await world.build(accessControl, circuit, args),
          accessControl,
        );

        expect(fieldsHolding(call, ADMIN.secretKey)).toStrictEqual([
          'privateTranscriptOutputs',
        ]);
        expect(fieldsHolding(call, SALT)).toStrictEqual(['publicTranscript']);
      },
    );
  });

  describe('an entry point for contracts', () => {
    let adminContract: Deployed<undefined>;

    beforeEach(async () => {
      ({ world, accessControl, adminContract } =
        await deployManagedByContract());
    });

    const callThroughAdmin = (
      { circuit, forwarded }: GuardedByAdmin,
      caller?: PublicAddress,
    ) =>
      world.build(adminContract, forwarderTo(circuit), forwarded, { caller });

    it.each(GUARDED_BY_CONTRACT)(
      'reads in $circuit who calls and the role entries, and has no private output or effect',
      async (guarded) => {
        const callee = callTo(await callThroughAdmin(guarded), accessControl);

        expect(pinnedReads(callee)).toStrictEqual([
          ...readCaller(ADMIN_CONTRACT),
          ...READS_AFTER_CALLER[guarded.circuit],
        ]);
        expect(privateOutputs(callee)).toStrictEqual([]);
        expect(callee.finalQueryContext.effects).toStrictEqual(NO_EFFECTS);
      },
    );

    it.each([
      [
        'grantRole',
        'for a role that has holders and an account without an entry',
        // The role exists, the account has no entry, the role exists.
        [READ_FALSE, ...ADMIN_CHECK, READ_TRUE, READ_FALSE, READ_TRUE],
      ],
      [
        'revokeRole',
        'for an account without an entry',
        // The role exists, the account has no entry.
        [READ_FALSE, ...ADMIN_CHECK, READ_TRUE, READ_FALSE],
      ],
    ])(
      'reads in %s, %s, who calls and the role entries',
      async (circuit, _, readsAfterCaller) => {
        const tree = await world.build(adminContract, forwarderTo(circuit), [
          DEFAULT_ADMIN_ROLE,
          GRANTEE.identifier,
        ]);

        expect(pinnedReads(callTo(tree, accessControl))).toStrictEqual([
          ...readCaller(ADMIN_CONTRACT),
          ...readsAfterCaller,
        ]);
      },
    );

    it.each(
      GUARDED_BY_CONTRACT.flatMap((guarded) => [
        {
          circuit: guarded.circuit,
          origin: 'from a call tree',
          build: () => callThroughAdmin(guarded),
        },
        {
          circuit: guarded.circuit,
          origin: 'forged at top level',
          build: () =>
            world.build(
              accessControl,
              asContract(guarded.circuit),
              guarded.args,
              { caller: contractCaller(ADMIN_CONTRACT) },
            ),
        },
      ]),
    )(
      'replays $circuit $origin under the admin contract only',
      async ({ build }) => {
        const callee = callTo(await build(), accessControl);

        expect(() =>
          replay(callee, accessControl.state, contractCaller(ADMIN_CONTRACT)),
        ).not.toThrow();
        for (const [name, caller] of callersOtherThan(ADMIN_CONTRACT)) {
          expect(
            () => replay(callee, accessControl.state, caller),
            name,
          ).toThrow(MISMATCH);
        }
      },
    );

    it.each(GUARDED_BY_CONTRACT)(
      'publishes no salt in the $circuit tree, and keeps only the result and the commitment randomness private',
      async (guarded) => {
        const tree = await callThroughAdmin(guarded);
        const callee = callTo(tree, accessControl);
        const root = callTo(tree, adminContract);

        expect(tree.calls).toStrictEqual([callee, root]);
        for (const call of tree.calls) {
          expect(fieldsHolding(call, SALT)).toStrictEqual([]);
        }
        expect(privateOutputs(callee)).toStrictEqual([]);
        expect(privateOutputs(root)).toStrictEqual(
          privateOutputsOfCalling(callee),
        );
      },
    );

    it.each(GUARDED_BY_CONTRACT)(
      'reads no caller in the root call of $circuit, which replays under any',
      async (guarded) => {
        const root = callTo(await callThroughAdmin(guarded), adminContract);
        const underUser = callTo(
          await callThroughAdmin(guarded, USER),
          adminContract,
        );

        const reads =
          guarded.circuit === 'renounceRole'
            ? // The contract confirms with its own address.
              [[accessControl.address], [ADMIN_CONTRACT]]
            : [[accessControl.address]];
        expect(pinnedReads(root)).toStrictEqual(reads);
        expect(pinnedReads(underUser)).toStrictEqual(reads);
        for (const [name, caller] of ANY_CALLER) {
          expect(
            () => replay(root, adminContract.state, caller),
            name,
          ).not.toThrow();
        }
      },
    );
  });
});
