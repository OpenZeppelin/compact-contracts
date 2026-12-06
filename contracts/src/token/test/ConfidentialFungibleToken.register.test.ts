import { beforeEach, describe, expect, it } from 'vitest';
import { deriveEncryptionPk, padTag } from '#test-utils/fixtures/elgamal.js';
import {
  type Caller,
  ConfidentialFungibleTokenRegisterSimulator,
} from './simulators/ConfidentialFungibleTokenRegisterSimulator.js';
import { ConfidentialFungibleTokenPrivateState } from './witnesses/ConfidentialFungibleTokenWitnesses.js';

// Runs on both backends. On the dry backend it duplicates the base suite's
// registration tests on the reduced mock; on the live backend it is the
// on-chain proof of `registerWithKey`, which the full base mock cannot give
// because it exceeds the deploy block budget.

const NAME = 'Confidential';
const SYMBOL = 'CNF';
const DECIMALS = 18n;

// A user is an account id, the caller that carries it, and a private state
// holding its EK.
const makeUser = (label: string) => {
  const accountId = padTag(label);
  const caller: Caller = {
    identifier: {
      is_left: true,
      left: accountId,
      right: { bytes: new Uint8Array(32) },
    },
  };
  const privateState = ConfidentialFungibleTokenPrivateState.generate();
  return { accountId, caller, privateState };
};

const ALICE = makeUser('ALICE');
const BOB = makeUser('BOB');
const GENERATED = makeUser('GENERATED');

describe('ConfidentialFungibleToken: registerWithKey on the reduced mock', () => {
  let cft: ConfidentialFungibleTokenRegisterSimulator;

  beforeEach(async () => {
    cft = await ConfidentialFungibleTokenRegisterSimulator.create(
      NAME,
      SYMBOL,
      DECIMALS,
      { privateState: ALICE.privateState },
    );
  });

  it('registerWithKey proves and records the derived key', async () => {
    const accountId = await cft.register(ALICE.caller);

    expect(await cft.isRegistered(accountId)).toBe(true);
    const ledger = await cft.getPublicState();
    expect(ledger.CFT__encryptionKeys.lookup(accountId)).toEqual(
      deriveEncryptionPk(ALICE.privateState.encryptionKey),
    );
  });

  it('should register with a generated EK when no private state is supplied', async () => {
    const fresh = await ConfidentialFungibleTokenRegisterSimulator.create(
      NAME,
      SYMBOL,
      DECIMALS,
    );
    const accountId = await fresh.register(GENERATED.caller);

    expect(await fresh.isRegistered(accountId)).toBe(true);
  });

  it('registerWithKey rejects a key not derived from the caller EK', async () => {
    await expect(
      cft.registerWithKey(
        ALICE.caller,
        deriveEncryptionPk(BOB.privateState.encryptionKey),
      ),
    ).rejects.toThrow('ElGamal: ek/pk mismatch');
  });
});
