import { ModuleResolutionError } from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CrossContractWorld,
  type GeneratedModule,
} from '#test-utils/c2c/CrossContractWorld.js';
import * as DualCallerOwnable from '../../../artifacts/integration/DualCallerOwnable/contract/index.js';
import * as RoleHolderContract from '../../../artifacts/integration/RoleHolderContract/contract/index.js';
import {
  contractRef,
  digest32,
  type KeyHolder,
  NO_SECRET_KEY_IN_CALLEE,
} from '../fixtures/crossContract.js';
import {
  deployOwnable,
  deployOwnedByContract,
  deployOwnerContract,
  NEW_OWNER,
  NOT_OWNER,
  OWNER,
  ownerOf,
} from '../fixtures/dualCallerOwnable.js';
import { deployKeyOnlyAccess } from '../fixtures/keyOnlyAccess.js';

/**
 * A call from one contract to another, on compiled contracts: what is
 * committed, and which callees are refused before they run.
 */

const NO_CONTRACT = 'Expected contract state for callee';
const NO_CIRCUIT = "it does not implement circuit 'assertOnlyOwner'";
const REENTRANCY = 'Contract re-entrancy detected';

/** The error of a call that must be refused because its callee does not resolve. */
const resolutionErrorOf = async (
  call: Promise<unknown>,
): Promise<ModuleResolutionError> => {
  const error = await call.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!ModuleResolutionError.is(error)) {
    throw new Error('expected a ModuleResolutionError', { cause: error });
  }
  return error;
};

/** `DualCallerOwnable`, with part of one circuit's published signature replaced. */
const withSignature = (circuit: string, change: object): GeneratedModule =>
  ({
    ...DualCallerOwnable,
    circuitSignatures: {
      ...DualCallerOwnable.circuitSignatures,
      [circuit]: { ...DualCallerOwnable.circuitSignatures[circuit], ...change },
    },
  }) as unknown as GeneratedModule;

describe.skipIf(isLiveBackend())('a call from contract to contract', () => {
  let world: CrossContractWorld;

  beforeEach(() => {
    world = new CrossContractWorld();
  });

  it('writes the state of the callee once every guard has passed', async () => {
    const { ownable, ownerContract } = await deployOwnedByContract(world);
    const before = ownable.state;

    await world.call(ownerContract, 'callTransferOwnershipAsContract', [
      NEW_OWNER.identifier,
    ]);

    expect(ownable.state).not.toBe(before);
    expect(await ownerOf(world, ownable)).toStrictEqual(NEW_OWNER.identifier);
  });

  it('fails with the message of the callee that rejects it, and writes to neither contract', async () => {
    const ownable = await deployOwnable(world);
    const other = await deployOwnerContract(world, ownable.address);
    const before = { ownable: ownable.state, other: other.state };

    await expect(
      world.call(other, 'callTransferOwnershipAsContract', [
        NEW_OWNER.identifier,
      ]),
    ).rejects.toThrow(NOT_OWNER);

    expect(ownable.state).toBe(before.ownable);
    expect(other.state).toBe(before.other);
    expect(await ownerOf(world, ownable)).toStrictEqual(OWNER.identifier);
  });

  it('is refused when no contract is at the address', async () => {
    const caller = await deployOwnerContract(world, 'ee'.repeat(32));

    await expect(
      world.call(caller, 'callAssertOnlyOwnerAsContract'),
    ).rejects.toThrow(NO_CONTRACT);
  });

  it('is refused when a contract calls itself', async () => {
    const self = 'a1'.repeat(32);
    const caller = await deployOwnerContract(world, self, self);

    await expect(
      world.call(caller, 'callAssertOnlyOwnerAsContract'),
    ).rejects.toThrow(`${REENTRANCY}: '${self}'`);
  });

  describe('when the callee does not match the declaration of its caller', () => {
    it('is refused for a declared circuit the callee lacks', async () => {
      const lacking = await deployOwnerContract(world, 'ee'.repeat(32));
      const caller = await deployOwnerContract(world, lacking.address);

      const error = await resolutionErrorOf(
        world.call(caller, 'callAssertOnlyOwnerAsContract'),
      );

      expect(error.message).toContain(NO_CIRCUIT);
      expect(error.failure).toStrictEqual({
        kind: 'NonconformantImplementation',
        circuitId: 'assertOnlyOwner',
        check: 'Existence',
        argumentIndex: undefined,
      });
    });

    it.each([
      ['the circuit it calls', 'callAssertOnlyRole', [digest32('ROLE')]],
      ['another circuit', 'callRenounceRoleAsContract', [digest32('ROLE')]],
    ])(
      'is refused for %s when a declared circuit takes other parameters',
      async (_, circuitId, args) => {
        const callee = await deployKeyOnlyAccess(world);
        const caller = await world.deploy(RoleHolderContract, {
          args: [contractRef(callee.address)],
        });

        const { failure } = await resolutionErrorOf(
          world.call(caller, circuitId, args),
        );

        expect(failure).toStrictEqual({
          kind: 'NonconformantImplementation',
          circuitId: 'assertOnlyRole',
          check: 'Arity',
          argumentIndex: undefined,
        });
      },
    );

    describe('in one type only', () => {
      const callThrough = async (ownable: KeyHolder) => {
        const caller = await deployOwnerContract(world, ownable.address);
        return world.call(caller, 'callAssertOnlyOwner');
      };

      it.each([
        [
          'result',
          withSignature('assertOnlyOwnerAsContract', {
            resultType: { tag: 'Boolean' },
          }),
          {
            circuitId: 'assertOnlyOwnerAsContract',
            check: 'ResultType',
            argumentIndex: undefined,
          },
        ],
        [
          'parameter',
          withSignature('transferOwnershipAsContract', {
            argumentTypes: [{ tag: 'Boolean' }],
          }),
          {
            circuitId: 'transferOwnershipAsContract',
            check: 'ArgumentType',
            argumentIndex: 0,
          },
        ],
      ])(
        'is refused for a %s type of a circuit it does not call',
        async (_, module, violation) => {
          const callee = await deployOwnable(world, { module });

          const { failure } = await resolutionErrorOf(callThrough(callee));

          expect(failure).toStrictEqual({
            kind: 'NonconformantImplementation',
            ...violation,
          });
        },
      );

      it('runs the callee when the types are the declared ones', async () => {
        const callee = await deployOwnable(world);

        await expect(callThrough(callee)).rejects.toThrow(
          NO_SECRET_KEY_IN_CALLEE,
        );
      });
    });
  });
});
