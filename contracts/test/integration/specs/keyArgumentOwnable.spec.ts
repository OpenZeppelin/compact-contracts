import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CrossContractWorld,
  callTo,
  type Deployed,
} from '#test-utils/c2c/CrossContractWorld.js';
import * as KeyArgumentOwnable from '../../../artifacts/integration/KeyArgumentOwnable/contract/index.js';
import * as KeyArgumentOwnableCaller from '../../../artifacts/integration/KeyArgumentOwnableCaller/contract/index.js';
import {
  ANY_CALLER,
  contractRef,
  fieldsHolding,
  makeKeyUser,
  SALT,
} from '../fixtures/crossContract.js';
import { NOT_OWNER } from '../fixtures/dualCallerOwnable.js';

/**
 * What a key taken as an argument admits. The caller contract here owns
 * nothing, and whoever hands it the key acts as the owner.
 */

const OWNER = makeKeyUser('FEE_OWNER');
const STRANGER = makeKeyUser('FEE_STRANGER');
const FEE = 7n;

describe.skipIf(isLiveBackend())('KeyArgumentOwnable', () => {
  let world: CrossContractWorld;
  let ownable: Deployed<undefined>;
  let forwarder: Deployed<undefined>;

  const fee = () => KeyArgumentOwnable.ledger(ownable.state)._fee;

  beforeEach(async () => {
    world = new CrossContractWorld();
    ownable = await world.deploy(KeyArgumentOwnable, {
      args: [SALT, OWNER.identifier],
    });
    forwarder = await world.deploy(KeyArgumentOwnableCaller, {
      args: [contractRef(ownable.address)],
    });
  });

  it('admits the owner key at top level', async () => {
    await world.call(ownable, 'setFee', [FEE, OWNER.secretKey]);

    expect(fee()).toBe(FEE);
  });

  it.each(ANY_CALLER)(
    'admits the owner key through a contract that owns nothing, called by %s',
    async (_, caller) => {
      await world.call(forwarder, 'callSetFee', [FEE, OWNER.secretKey], {
        caller,
      });

      expect(fee()).toBe(FEE);
    },
  );

  it('rejects another key, at top level and through the contract', async () => {
    await world.call(ownable, 'setFee', [FEE, OWNER.secretKey]);

    await expect(
      world.call(ownable, 'setFee', [FEE + 1n, STRANGER.secretKey]),
    ).rejects.toThrow(NOT_OWNER);
    await expect(
      world.call(forwarder, 'callSetFee', [FEE + 1n, STRANGER.secretKey]),
    ).rejects.toThrow(NOT_OWNER);
    expect(fee()).toBe(FEE);
  });

  it('records the key in the input of both calls and nowhere else', async () => {
    const tree = await world.build(forwarder, 'callSetFee', [
      FEE,
      OWNER.secretKey,
    ]);
    const callee = callTo(tree, ownable);
    const root = callTo(tree, forwarder);

    expect(tree.calls).toStrictEqual([callee, root]);
    expect(fieldsHolding(callee, OWNER.secretKey)).toStrictEqual(['input']);
    expect(fieldsHolding(root, OWNER.secretKey)).toStrictEqual(['input']);
    // The same search finds a value that is published, as bytes and as hex.
    expect(fieldsHolding(callee, SALT)).toStrictEqual(['publicTranscript']);
    expect(
      fieldsHolding(root, contractRef(ownable.address).bytes),
    ).toStrictEqual(['publicTranscript', 'effects']);
  });
});
