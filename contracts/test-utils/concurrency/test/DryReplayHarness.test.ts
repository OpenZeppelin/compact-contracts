/**
 * The harness's own guard rails, driven by a stub contract.
 *
 * Deliberately no compiled artifact here: `test:harness` does not depend on the
 * `compile` task, so importing one would break a clean checkout. The replay
 * behaviour that genuinely needs real ledger state is pinned instead by
 * `src/utils/test/DryReplayHarness.contract.test.ts`, in the `unit` project.
 */

import {
  type AlignedValue,
  ChargedState,
  type CircuitContext,
  type CircuitResults,
  CompactTypeUnsignedInteger,
  ContractState,
  finalizeCallProofData,
  type Op,
  type PublicAddress,
  queryLedgerState,
  StateValue,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { contractCaller, userCaller } from '../../c2c/caller.js';
import { createConcurrencyHarness } from '../backend.js';
import { createDryHarness, DryReplayHarness } from '../DryReplayHarness.js';
import { race } from '../race.js';
import type { Call, ReplayableContract } from '../types.js';

/** A contract that deploys to a blank ledger and exposes one circuit name. */
const stubContract = (): ReplayableContract<Record<string, never>> =>
  ({
    initialState: () => ({
      currentPrivateState: {},
      currentContractState: new ContractState(),
      currentZswapLocalState: {},
    }),
    impureCircuits: {
      doSomething: () => {
        throw new Error('stub circuit: not meant to run');
      },
    },
  }) as unknown as ReplayableContract<Record<string, never>>;

/** Like {@link stubContract}, but names itself when its constructor runs. */
const recordingContract = (
  deployed: string[],
  name: string,
): ReplayableContract<Record<string, never>> =>
  ({
    initialState: () => {
      deployed.push(name);
      return {
        currentPrivateState: {},
        currentContractState: new ContractState(),
        currentZswapLocalState: {},
      };
    },
    impureCircuits: {},
  }) as unknown as ReplayableContract<Record<string, never>>;

const options = () => ({
  contracts: { alice: stubContract() },
  privateState: {},
});

describe('DryReplayHarness', () => {
  it('should refuse to deploy with no contracts', async () => {
    await expect(
      createDryHarness({ contracts: {}, privateState: {} }),
    ).rejects.toThrow('concurrency harness: no contracts given');
  });

  it('should reject a call by an actor it does not know', async () => {
    const harness = await createDryHarness(options());
    const snapshot = await harness.snapshot();

    // A lookup failure is a spec bug, and `build` is where it surfaces: only
    // `attempt` ever scores an outcome, and only for a replay that failed.
    await expect(
      harness.build(
        { actor: 'carol', circuitId: 'doSomething', args: [] },
        snapshot,
      ),
    ).rejects.toThrow("concurrency harness: unknown actor 'carol'");
  });

  it('should reject a circuit the actor does not have', async () => {
    const harness = await createDryHarness(options());
    const snapshot = await harness.snapshot();

    await expect(
      harness.build(
        { actor: 'alice', circuitId: 'notACircuit', args: [] },
        snapshot,
      ),
    ).rejects.toThrow(
      "concurrency harness: 'alice' has no circuit 'notACircuit'",
    );
  });

  it('should surface a throwing circuit rather than scoring it', async () => {
    const harness = await createDryHarness(options());
    const snapshot = await harness.snapshot();

    await expect(
      harness.build(
        { actor: 'alice', circuitId: 'doSomething', args: [] },
        snapshot,
      ),
    ).rejects.toThrow('stub circuit: not meant to run');
  });

  it('should start from the deployed state', async () => {
    const harness = await createDryHarness(options());

    expect(await harness.snapshot()).toBe(await harness.snapshot());
  });
});

describe('createConcurrencyHarness', () => {
  it.skipIf(isLiveBackend())(
    'should give a replay harness on the dry backend',
    async () => {
      expect(await createConcurrencyHarness(options())).toBeInstanceOf(
        DryReplayHarness,
      );
    },
  );

  it.runIf(isLiveBackend())(
    'rejects on the live backend until a live harness exists',
    async () => {
      await expect(createConcurrencyHarness(options())).rejects.toThrow(
        'live backend not implemented yet',
      );
    },
  );
});

// ---------------------------------------------------------------------------
// Which party's instance runs the constructor
// ---------------------------------------------------------------------------

/**
 * The constructor's witnesses are the deploying party's, so on a module with an
 * initializer this decides whose secrets seed the shared ledger.
 */
describe('DryReplayHarness deployer', () => {
  const recording = () => {
    const deployed: string[] = [];
    return {
      deployed,
      contracts: {
        alice: recordingContract(deployed, 'alice'),
        bob: recordingContract(deployed, 'bob'),
      },
      privateState: {},
    };
  };

  it('should deploy with the first party by default', async () => {
    const { deployed, ...options } = recording();

    await createDryHarness(options);

    expect(deployed).toStrictEqual(['alice']);
  });

  it('should deploy with the named party', async () => {
    const { deployed, ...options } = recording();

    await createDryHarness({ ...options, deployer: 'bob' });

    expect(deployed).toStrictEqual(['bob']);
  });

  it('should reject a deployer it does not know', async () => {
    const { deployed, ...options } = recording();

    await expect(
      createDryHarness({ ...options, deployer: 'carol' }),
    ).rejects.toThrow("concurrency harness: unknown deployer 'carol'");
    // Nothing deployed: the name is checked before a constructor runs.
    expect(deployed).toStrictEqual([]);
  });
});

type PrivateState = Record<string, never>;

const uint8 = new CompactTypeUnsignedInteger(255n, 1);

const small = (value: bigint): AlignedValue => ({
  value: uint8.toValue(value),
  alignment: uint8.alignment(),
});

const cell = (value: bigint) => StateValue.newCell(small(value));

const read = (depth: number, index: bigint, cached: boolean): Op<null>[] => [
  { dup: { n: depth } },
  {
    idx: {
      cached,
      pushPath: false,
      path: [{ tag: 'value', value: small(index) }],
    },
  },
  { popeq: { cached, result: null } },
];

const READ_CALLER = read(2, 6n, true);
const READ_FIELD = read(0, 0n, false);

const WRITE_FIELD: Op<null>[] = [
  { push: { storage: false, value: cell(0n).encode() } },
  { push: { storage: true, value: cell(5n).encode() } },
  { ins: { cached: false, n: 1 } },
];

/** A circuit that runs each program in turn and returns what the first one read. */
const circuitOf =
  (...programs: Op<null>[][]) =>
  async (
    context: CircuitContext<PrivateState>,
  ): Promise<CircuitResults<PrivateState, unknown>> => {
    const proofData = {
      input: { value: [], alignment: [] },
      output: { value: [], alignment: [] },
      publicTranscript: [],
      privateTranscriptOutputs: [],
    };
    const [result] = programs.map((program) =>
      queryLedgerState(context, proofData, program),
    );
    finalizeCallProofData(context, proofData);
    return { result, context, gasCost: context.callContext.currentGasCost };
  };

/** One ledger field, and circuits that pin the caller, or the caller and the field. */
const callerReadingContract = (): ReplayableContract<PrivateState> =>
  ({
    initialState: () => {
      const state = new ContractState();
      state.data = new ChargedState(StateValue.newArray().arrayPush(cell(0n)));
      return {
        currentPrivateState: {},
        currentContractState: state,
        currentZswapLocalState: '0'.repeat(64),
      };
    },
    impureCircuits: {
      readCaller: circuitOf(READ_CALLER),
      readCallerAndField: circuitOf(READ_CALLER, READ_FIELD),
      writeField: circuitOf(WRITE_FIELD),
    },
  }) as unknown as ReplayableContract<PrivateState>;

describe.skipIf(isLiveBackend())('DryReplayHarness caller', () => {
  const VAULT = 'c7'.repeat(32);
  const OTHER_VAULT = '5a'.repeat(32);

  const deploy = () =>
    createDryHarness<PrivateState>({
      contracts: { alice: callerReadingContract() },
      privateState: {},
    });

  const callAs = (circuitId: string, caller?: PublicAddress): Call => ({
    actor: 'alice',
    circuitId,
    args: [],
    caller,
  });

  it('reaches the circuit when a call is built', async () => {
    const harness = await deploy();
    const callerRead = async (caller: PublicAddress) =>
      (
        await harness.build<AlignedValue>(
          callAs('readCaller', caller),
          await harness.snapshot(),
        )
      ).result.value;
    const vault = new Uint8Array(32).fill(0xc7);
    const none = new Uint8Array();

    // Each value as `[is_left, contract, user]`, trailing zeros dropped.
    expect(await callerRead(contractCaller(VAULT))).toStrictEqual([
      new Uint8Array([1]),
      vault,
      none,
    ]);
    expect(await callerRead(userCaller(VAULT))).toStrictEqual([
      none,
      none,
      vault,
    ]);
  });

  it('is none at build when a call names none', async () => {
    const harness = await deploy();

    await expect(
      harness.build(callAs('readCaller'), await harness.snapshot()),
    ).rejects.toThrow('expected a cell, received null');
  });

  it('is the one the replay runs under', async () => {
    const harness = await deploy();
    const pending = await harness.build(
      callAs('readCaller', contractCaller(VAULT)),
      await harness.snapshot(),
    );

    expect(await harness.attempt(pending)).toStrictEqual({ outcome: 'landed' });
    await expect(
      harness.land({
        ...pending,
        call: callAs('readCaller', contractCaller(OTHER_VAULT)),
      }),
    ).rejects.toThrow('mismatch between expected');
  });

  // The verdict replays the call on its own snapshot. Without the caller that
  // replay fails too, and the conflict is thrown as a harness bug.
  it('is kept when a rejected call is classified as a conflict', async () => {
    const harness = await deploy();

    expect(
      await race(
        harness,
        callAs('writeField'),
        callAs('readCallerAndField', contractCaller(VAULT)),
      ),
    ).toStrictEqual({
      outcome: 'second-rejected',
      reason: expect.stringContaining('mismatch between expected'),
    });
  });
});
