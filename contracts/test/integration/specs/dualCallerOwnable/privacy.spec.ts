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
  fieldsHolding,
  forwarderTo,
  type Guarded,
  type KeyHolder,
  MISMATCH,
  NO_EFFECTS,
  pinnedReads,
  privateOutputs,
  privateOutputsOfCalling,
  READ_TRUE,
  readCaller,
  readContractAccount,
  replay,
  SALT,
  USER,
} from '../../fixtures/crossContract.js';
import {
  deployOwnable,
  deployOwnedByContract,
  GUARDED,
  OWNER,
} from '../../fixtures/dualCallerOwnable.js';

/**
 * What the calls of each path make public, from their recorded proof data.
 *
 * An entry point for keys must not read who calls: the transcript a client
 * records under no caller has to replay under any. An entry point for contracts
 * must read it, and nothing secret.
 */
describe.skipIf(isLiveBackend())('DualCallerOwnable: privacy', () => {
  let world: CrossContractWorld;
  let ownable: KeyHolder;

  describe('an entry point for keys', () => {
    beforeEach(async () => {
      world = new CrossContractWorld();
      ownable = await deployOwnable(world);
    });

    it.each([...GUARDED, { circuit: 'owner', args: [] }])(
      'records the same $circuit transcript under any caller, and it replays under each',
      async ({ circuit, args }) => {
        const calls: CallProofData[] = [];
        for (const [, caller] of ANY_CALLER) {
          const tree = await world.build(ownable, circuit, args, { caller });
          calls.push(callTo(tree, ownable));
        }

        const [withoutCaller, ...others] = calls;
        for (const call of others) {
          expect(call.publicTranscript).toStrictEqual(
            withoutCaller.publicTranscript,
          );
        }
        for (const [name, caller] of ANY_CALLER) {
          expect(
            () => replay(withoutCaller, ownable.state, caller),
            name,
          ).not.toThrow();
        }
      },
    );

    it.each(GUARDED)(
      'keeps the secret key of $circuit in the private outputs, and publishes the salt',
      async ({ circuit, args }) => {
        const call = callTo(await world.build(ownable, circuit, args), ownable);

        expect(fieldsHolding(call, OWNER.secretKey)).toStrictEqual([
          'privateTranscriptOutputs',
        ]);
        expect(fieldsHolding(call, SALT)).toStrictEqual(['publicTranscript']);
      },
    );
  });

  describe('an entry point for contracts', () => {
    let ownerContract: Deployed<undefined>;

    beforeEach(async () => {
      ({ world, ownable, ownerContract } = await deployOwnedByContract());
    });

    /** The tree the owner contract makes to the entry point of `circuit`. */
    const callThroughOwner = (
      { circuit, args }: Guarded,
      caller?: PublicAddress,
    ) => world.build(ownerContract, forwarderTo(circuit), args, { caller });

    it.each(GUARDED)(
      'reads in $circuit who calls, the owner and the initialization, and has no private output or effect',
      async (guarded) => {
        const callee = callTo(await callThroughOwner(guarded), ownable);

        const caller = readCaller(ownerContract.address);
        const owner = readContractAccount(ownerContract.address);
        expect(pinnedReads(callee)).toStrictEqual(
          guarded.circuit === 'assertOnlyOwner'
            ? [...caller, READ_TRUE, owner]
            : [...caller, READ_TRUE, READ_TRUE, owner, READ_TRUE],
        );
        expect(privateOutputs(callee)).toStrictEqual([]);
        expect(callee.finalQueryContext.effects).toStrictEqual(NO_EFFECTS);
      },
    );

    it.each(
      [
        {
          origin: 'from a call tree',
          build: async (guarded: Guarded) => callThroughOwner(guarded),
        },
        {
          origin: 'forged at top level',
          build: async ({ circuit, args }: Guarded) =>
            world.build(ownable, asContract(circuit), args, {
              caller: contractCaller(ownerContract.address),
            }),
        },
      ].flatMap((origin) =>
        GUARDED.map((guarded) => ({
          ...origin,
          guarded,
          circuit: guarded.circuit,
        })),
      ),
    )(
      'replays $circuit $origin under the owner contract only',
      async ({ build, guarded }) => {
        const callee = callTo(await build(guarded), ownable);

        expect(() =>
          replay(callee, ownable.state, contractCaller(ownerContract.address)),
        ).not.toThrow();
        for (const [name, caller] of callersOtherThan(ownerContract.address)) {
          expect(() => replay(callee, ownable.state, caller), name).toThrow(
            MISMATCH,
          );
        }
      },
    );

    it.each(GUARDED)(
      'publishes no salt in the $circuit tree, and keeps only the result and the commitment randomness private',
      async (guarded) => {
        const tree = await callThroughOwner(guarded);
        const callee = callTo(tree, ownable);
        const root = callTo(tree, ownerContract);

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

    it.each(GUARDED)(
      'pins only the address of the callee in the root call of $circuit, which replays under any caller',
      async (guarded) => {
        const tree = await callThroughOwner(guarded);
        const root = callTo(tree, ownerContract);
        const underUser = await callThroughOwner(guarded, USER);

        expect(pinnedReads(root)).toStrictEqual([[ownable.address]]);
        expect(pinnedReads(callTo(underUser, ownerContract))).toStrictEqual([
          [ownable.address],
        ]);
        for (const [name, caller] of ANY_CALLER) {
          expect(
            () => replay(root, ownerContract.state, caller),
            name,
          ).not.toThrow();
        }
      },
    );
  });
});
