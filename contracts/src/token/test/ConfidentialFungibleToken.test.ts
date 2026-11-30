import { readFileSync } from 'node:fs';
import {
  CompactTypeBytes,
  CompactTypeVector,
  degradeToTransient,
  ecMulGenerator,
  persistentHash,
} from '@midnight-ntwrk/compact-runtime';
import {
  defineSimulators,
  isLiveBackend,
  simulator,
} from '@openzeppelin/compact-simulator';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as utils from '#test-utils/fixtures/address.js';
import { deriveEncryptionPk, padTag } from '#test-utils/fixtures/elgamal.js';
import * as MockConfidentialFungibleToken from '../../../artifacts/token/test/mocks/MockConfidentialFungibleToken/contract/index.js';
import { pureCircuits as cftPure } from '../../../artifacts/token/test/mocks/MockConfidentialFungibleToken/contract/index.js';
import type {
  Caller,
  ContractAddress,
  Either,
} from '../../../artifacts/token/test/mocks/MockConfidentialFungibleTokenCaller/contract/index.js';
import * as MockConfidentialFungibleTokenCaller from '../../../artifacts/token/test/mocks/MockConfidentialFungibleTokenCaller/contract/index.js';
import * as MockEcdhMask from '../../crypto/test/artifacts/MockEcdhMask/contract/index.js';
import * as MockElGamal from '../../crypto/test/artifacts/MockElGamal/contract/index.js';
// The crypto simulators double as an off-chain mirror to predict ciphertexts
// the contract derives internally.
import {
  ConfidentialFungibleTokenCallerHelpers,
  ConfidentialFungibleTokenHelpers,
  ConfidentialFungibleTokenPrivateState,
  ConfidentialFungibleTokenWitnesses,
} from './witnesses/ConfidentialFungibleTokenWitnesses.js';

const {
  MockEcdhMask: EcdhMaskSimulator,
  MockElGamal: ElGamalSimulator,
  MockConfidentialFungibleTokenCaller: ConfidentialFungibleTokenCallerSimulator,
  MockConfidentialFungibleToken: ConfidentialFungibleTokenSimulator,
} = defineSimulators({
  MockEcdhMask: simulator(MockEcdhMask),
  MockElGamal: simulator(MockElGamal),
  MockConfidentialFungibleTokenCaller: simulator(
    MockConfidentialFungibleTokenCaller,
    {
      witnesses: () => ConfidentialFungibleTokenWitnesses(),
      privateState: () => ConfidentialFungibleTokenPrivateState.generate(),
      extend: ConfidentialFungibleTokenCallerHelpers(deriveEncryptionPk),
    },
  ),
  MockConfidentialFungibleToken: simulator(MockConfidentialFungibleToken, {
    witnesses: () => ConfidentialFungibleTokenWitnesses(),
    privateState: () => ConfidentialFungibleTokenPrivateState.generate(),
    extend: ConfidentialFungibleTokenHelpers(deriveEncryptionPk),
  }),
});
type EcdhMaskSimulator = InstanceType<typeof EcdhMaskSimulator>;
type ElGamalSimulator = InstanceType<typeof ElGamalSimulator>;
type ConfidentialFungibleTokenCallerSimulator = InstanceType<
  typeof ConfidentialFungibleTokenCallerSimulator
>;
type ConfidentialFungibleTokenSimulator = InstanceType<
  typeof ConfidentialFungibleTokenSimulator
>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const buildAccountIdHash = (sk: Uint8Array): Uint8Array => {
  const rt_type = new CompactTypeVector(3, new CompactTypeBytes(32));
  return persistentHash(rt_type, [
    padTag('AuthPrfPseudonym:identifier'),
    padTag('MockConfidentialFungibleToken'),
    sk,
  ]);
};

/**
 * @description The identity element on Jubjub, produced by ecMulGenerator(0).
 * Used as both c1 and c2 of Enc(0).
 */
const identityPoint = () => ecMulGenerator(0n);

const createTestKey = (label: string): Uint8Array => {
  const key = new Uint8Array(32);
  const encoded = new TextEncoder().encode(label);
  key.set(encoded.slice(0, 32));
  return key;
};

const makeUser = (label: string) => {
  const secretKey = createTestKey(`${label}_SK`);
  const encryptionKey = createTestKey(`${label}_EK`);
  const accountId = buildAccountIdHash(secretKey);
  return { secretKey, encryptionKey, accountId };
};

// Users
const ALICE = makeUser('ALICE');
const BOB = makeUser('BOB');
const CHARLIE = makeUser('CHARLIE');

// Token metadata
const NAME = 'ConfidentialToken';
const SYMBOL = 'CT';
const DECIMALS = 6n;

let cft: ConfidentialFungibleTokenSimulator;
let elgamal: ElGamalSimulator;
let ecdhMask: EcdhMaskSimulator;

// `create()` deploys on the live backend, and every mirror call site is dry-only.
beforeAll(async () => {
  if (isLiveBackend()) return;
  elgamal = await ElGamalSimulator.create();
  ecdhMask = await EcdhMaskSimulator.create();
});

describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken: registration',
  () => {
    beforeEach(async () => {
      cft = await ConfidentialFungibleTokenSimulator.create(
        NAME,
        SYMBOL,
        DECIMALS,
      );
    });

    describe('register', () => {
      it('should register a fresh account', async () => {
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );

        expect(await cft.isRegistered(ALICE.accountId)).toBe(false);

        await cft.register();

        expect(await cft.isRegistered(ALICE.accountId)).toBe(true);
      });

      it('should fail when re-registering the same account', async () => {
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );
        await cft.register();

        await expect(cft.register()).rejects.toThrow(
          'ConfidentialFungibleToken: already registered',
        );
      });

      it('should allow distinct users to register independently', async () => {
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );
        await cft.register();

        await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
        await cft.register();

        await cft.privateState.switchIdentity(
          CHARLIE.secretKey,
          CHARLIE.encryptionKey,
        );
        await cft.register();

        expect(await cft.isRegistered(ALICE.accountId)).toBe(true);
        expect(await cft.isRegistered(BOB.accountId)).toBe(true);
        expect(await cft.isRegistered(CHARLIE.accountId)).toBe(true);
      });

      it('rejects a supplied key that is not derived from the caller EK', async () => {
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );

        await expect(
          cft.registerWithKey(deriveEncryptionPk(BOB.encryptionKey)),
        ).rejects.toThrow('ElGamal: ek/pk mismatch');
        expect(await cft.isRegistered(ALICE.accountId)).toBe(false);
      });

      it('rejects the identity point as the supplied key', async () => {
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );

        await expect(cft.registerWithKey(ecMulGenerator(0n))).rejects.toThrow(
          'ElGamal: ek/pk mismatch',
        );
      });

      it('should store the expected pk for the registered EK', async () => {
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );
        await cft.register();

        const ledger = await cft.getPublicState();
        const storedPk = ledger.CFT__encryptionKeys.lookup(ALICE.accountId);
        const expectedPk = deriveEncryptionPk(ALICE.encryptionKey);

        expect(storedPk).toEqual(expectedPk);
      });

      it('keeps the encryption scalar unrelated to the public accountId when SK and EK are the same secret', async () => {
        await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.secretKey);
        await cft.register();

        const ledger = await cft.getPublicState();
        const storedPk = ledger.CFT__encryptionKeys.lookup(ALICE.accountId);

        // What any observer can derive from the published accountId.
        expect(storedPk).not.toEqual(
          ecMulGenerator(degradeToTransient(ALICE.accountId)),
        );
        expect(storedPk).toEqual(deriveEncryptionPk(ALICE.secretKey));
      });

      it('should store distinct pks for distinct EKs', async () => {
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );
        await cft.register();

        await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
        await cft.register();

        const ledger = await cft.getPublicState();
        const alicePk = ledger.CFT__encryptionKeys.lookup(ALICE.accountId);
        const bobPk = ledger.CFT__encryptionKeys.lookup(BOB.accountId);

        expect(alicePk).not.toEqual(bobPk);
      });

      it('should initialize the balance to Enc(0)', async () => {
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );
        await cft.register();

        const balance = await cft.balanceOf(ALICE.accountId);
        const identity = identityPoint();

        expect(balance.c1).toEqual(identity);
        expect(balance.c2).toEqual(identity);
      });

      it('should fail to transfer from an unregistered account', async () => {
        // Registration is a prerequisite for transfer. _debit asserts the
        // sender is registered.
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );

        await expect(cft.transfer(BOB.accountId, 100n)).rejects.toThrow();
      });

      it('should fail to transfer to an unregistered account', async () => {
        // Alice registers, Bob doesn't. Alice tries to transfer to Bob.
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );
        await cft.register();

        await expect(cft.transfer(BOB.accountId, 100n)).rejects.toThrow();
      });
    });

    describe('isRegistered', () => {
      it('should return false for an unregistered account', async () => {
        expect(await cft.isRegistered(ALICE.accountId)).toBe(false);
      });

      it('should return true after registration', async () => {
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );
        await cft.register();

        expect(await cft.isRegistered(ALICE.accountId)).toBe(true);
      });

      it('should return false for an account that has not registered, even when others have', async () => {
        await cft.privateState.switchIdentity(
          ALICE.secretKey,
          ALICE.encryptionKey,
        );
        await cft.register();

        expect(await cft.isRegistered(BOB.accountId)).toBe(false);
      });
    });
  },
);

// ---------------------------------------------------------------------------
// Transfers
//
// Confidential balances can't be read directly, so "X holds exactly N" is
// proven behaviorally: cache N and `_burn(N)`. The burn's in-circuit
// `ElGamal_assertDecryptsTo` only passes if the balance truly encrypts >= N, so
// `_burn(N)` succeeding (and `_burn(N+1)` failing) pins the balance to N; no
// supply total needed. `_mint`/`_burn` are the base's exposed supply-free
// building blocks, so this suite never touches the composed mint/burn/totalSupply.
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken: shared SK/EK through the value path',
  () => {
    beforeEach(async () => {
      cft = await ConfidentialFungibleTokenSimulator.create(
        NAME,
        SYMBOL,
        DECIMALS,
      );
    });

    // Every party uses ONE secret for both witnesses.
    const shared = (u: typeof ALICE) =>
      cft.privateState.switchIdentity(u.secretKey, u.secretKey);

    const decryptsTo = async (ct: any, u: typeof ALICE, value: bigint) =>
      elgamal.assertDecryptsTo(
        ct,
        await elgamal.derivePk(u.secretKey),
        u.secretKey,
        value,
      );

    it('mints, transfers and sweeps with one secret in both roles', async () => {
      for (const u of [ALICE, BOB]) {
        await shared(u);
        await cft.register();
      }

      await shared(ALICE);
      await cft._mint(ALICE.accountId, 100n);
      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        100n,
      );

      // `_debit` re-derives Alice's pk from the shared secret and asserts her
      // balance decrypts to the claimed 100.
      await cft.transfer(BOB.accountId, 40n);

      await shared(BOB);
      await cft.sweep();

      const aliceBalance = await cft.balanceOf(ALICE.accountId);
      const bobBalance = await cft.balanceOf(BOB.accountId);

      await expect(decryptsTo(aliceBalance, ALICE, 60n)).resolves.toStrictEqual(
        [],
      );
      await expect(decryptsTo(bobBalance, BOB, 40n)).resolves.toStrictEqual([]);

      // Confirm the binding is real
      await expect(decryptsTo(aliceBalance, ALICE, 61n)).rejects.toThrow();
    });
  },
);

describe.skipIf(isLiveBackend())('ConfidentialFungibleToken: transfer', () => {
  beforeEach(async () => {
    cft = await ConfidentialFungibleTokenSimulator.create(
      NAME,
      SYMBOL,
      DECIMALS,
    );
  });

  const registerAll = async () => {
    for (const u of [ALICE, BOB, CHARLIE]) {
      await cft.privateState.switchIdentity(u.secretKey, u.encryptionKey);
      await cft.register();
    }
  };

  // Registers everyone, mints `amount` to Alice via the base's supply-free
  // `_mint`, and leaves Alice active with her balance cached.
  const fundAlice = async (amount: bigint) => {
    await registerAll();
    await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.encryptionKey);
    await cft._mint(ALICE.accountId, amount);
    // Dual-balance: `_mint` lands in `pending`; sweep it into `spendable` so
    // the amount is debitable, then cache the swept spendable ciphertext.
    await cft.sweep();
    await cft.privateState.cachePlaintext(
      await cft.balanceOf(ALICE.accountId),
      amount,
    );
  };

  it('moves value from sender to recipient', async () => {
    await fundAlice(100n);

    await cft.transfer(BOB.accountId, 30n);

    // Alice holds exactly 70.
    await cft.privateState.cachePlaintext(
      await cft.balanceOf(ALICE.accountId),
      70n,
    );
    await cft._burn(70n);

    // Bob holds exactly 30 (sweep his received value into spendable first).
    await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
    await cft.sweep();
    await cft.privateState.cachePlaintext(
      await cft.balanceOf(BOB.accountId),
      30n,
    );
    await cft._burn(30n);
  });

  it('rejects a self-transfer', async () => {
    await fundAlice(100n);
    await expect(cft.transfer(ALICE.accountId, 10n)).rejects.toThrow(
      'ConfidentialFungibleToken: self-transfer',
    );
  });

  it('rejects a transfer exceeding the balance', async () => {
    await fundAlice(100n);
    await expect(cft.transfer(BOB.accountId, 101n)).rejects.toThrow(
      'ConfidentialFungibleToken: insufficient balance',
    );
  });

  it('rejects a debit when the witness EK does not match the registered pk', async () => {
    await fundAlice(100n);
    await cft.privateState.injectEncryptionKey(BOB.encryptionKey);
    await expect(cft._burn(10n)).rejects.toThrow('ElGamal: ek/pk mismatch');
  });
});

// ---------------------------------------------------------------------------
// Escrow allowances: approve / transferFrom / burnFrom
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken: escrow allowance',
  () => {
    beforeEach(async () => {
      cft = await ConfidentialFungibleTokenSimulator.create(
        NAME,
        SYMBOL,
        DECIMALS,
      );
    });

    const registerAll = async () => {
      for (const u of [ALICE, BOB, CHARLIE]) {
        await cft.privateState.switchIdentity(u.secretKey, u.encryptionKey);
        await cft.register();
      }
    };

    // Alice (owner) funds with `amount` and approves Bob (spender) for `cap`.
    // Leaves Alice active.
    const fundAndApprove = async (
      owner: typeof ALICE,
      amount: bigint,
      cap: bigint,
    ) => {
      await cft.privateState.switchIdentity(
        owner.secretKey,
        owner.encryptionKey,
      );
      await cft._mint(owner.accountId, amount);
      // Dual-balance: sweep the minted value into spendable so approve can debit it.
      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(owner.accountId),
        amount,
      );
      await cft.approve(BOB.accountId, cap);
    };

    const approveBob = async (amount: bigint, cap: bigint) => {
      await registerAll();
      await fundAndApprove(ALICE, amount, cap);
    };

    // One escrow spend by Bob, returning the entry either side. `allowance` is
    // his current remaining, which he must cache to prove the spend.
    const spendEscrow = async (
      value: bigint,
      allowance: bigint,
      via: 'transferFrom' | 'burnFrom' = 'transferFrom',
      owner = ALICE,
      spender = BOB,
    ) => {
      await cft.privateState.switchIdentity(
        spender.secretKey,
        spender.encryptionKey,
      );
      const before = await cft.allowance(owner.accountId, spender.accountId);
      await cft.privateState.cachePlaintext(before.spenderCt, allowance);
      if (via === 'transferFrom') {
        await cft.transferFrom(owner.accountId, CHARLIE.accountId, value);
      } else {
        await cft._burnFrom(owner.accountId, value);
      }
      const after = await cft.allowance(owner.accountId, spender.accountId);
      return { before, after };
    };

    type SpendPair = Awaited<ReturnType<typeof spendEscrow>>;

    // Not plain inequality: an intervening re-approve re-randomizes the escrow
    // anyway so that would pass unfixed. Both spends subtract `Enc(value, r)`
    // for the same value, so repeated randomness means
    // `before1 - after1 == before2 - after2` i.e. `b1 + a2 == b2 + a1`
    const expectRerandomized = async (a: SpendPair, b: SpendPair) => {
      expect(
        await elgamal.add(a.before.spenderCt, b.after.spenderCt),
      ).not.toStrictEqual(
        await elgamal.add(b.before.spenderCt, a.after.spenderCt),
      );
      expect(
        await elgamal.add(a.before.ownerCt, b.after.ownerCt),
      ).not.toStrictEqual(await elgamal.add(b.before.ownerCt, a.after.ownerCt));
    };

    it('records an allowance and debits the owner balance', async () => {
      await approveBob(100n, 40n);

      // An escrow entry now exists for (Alice, Bob).
      const ledger = await cft.getPublicState();
      expect(
        ledger.CFT__escrow.lookup(ALICE.accountId).member(BOB.accountId),
      ).toBe(true);

      // Alice's main balance was debited by the cap: she now holds 60.
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        60n,
      );
      await cft._burn(60n);
    });

    it('lets the spender transferFrom up to the allowance', async () => {
      await approveBob(100n, 40n);

      // Bob decrypts his escrow copy (value 40) and caches it, then spends 25
      // to Charlie.
      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      const escrow = await cft.allowance(ALICE.accountId, BOB.accountId);
      await cft.privateState.cachePlaintext(escrow.spenderCt, 40n);

      await cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 25n);

      // Charlie holds exactly 25 (sweep his received value into spendable first).
      await cft.privateState.switchIdentity(
        CHARLIE.secretKey,
        CHARLIE.encryptionKey,
      );
      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(CHARLIE.accountId),
        25n,
      );
      await cft._burn(25n);
    });

    it('transferFrom pushes a memo to the recipient', async () => {
      await approveBob(100n, 40n);

      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft.privateState.cachePlaintext(
        (await cft.allowance(ALICE.accountId, BOB.accountId)).spenderCt,
        40n,
      );

      await cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 25n);

      const charlieMemos = (await cft.getPublicState()).CFT__memos.lookup(
        CHARLIE.accountId,
      );
      expect(charlieMemos.length()).toBe(1n);
    });

    it('reduces the allowance by the spent amount on a partial transferFrom', async () => {
      await approveBob(100n, 40n);

      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      let escrow = await cft.allowance(ALICE.accountId, BOB.accountId);
      await cft.privateState.cachePlaintext(escrow.spenderCt, 40n);

      await cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 25n);

      // Remaining allowance is 15: cache the reduced spender copy.
      escrow = await cft.allowance(ALICE.accountId, BOB.accountId);
      await cft.privateState.cachePlaintext(escrow.spenderCt, 15n);

      // Spending 16 (over the remaining 15) fails; exactly 15 succeeds.
      await expect(
        cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 16n),
      ).rejects.toThrow('ConfidentialFungibleToken: insufficient allowance');
      await cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 15n);
    });

    it('keeps the owner escrow copy in lockstep with the spender copy', async () => {
      // `_spendEscrow` bound-checks only the SPENDER copy and reduces the OWNER
      // copy by the same value, relying on the two staying equal (its @notice).
      // The test above pins the spender side; this pins the owner side.
      await approveBob(100n, 40n); // Alice spendable 100 -> 60; both copies = 40.

      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft.privateState.cachePlaintext(
        (await cft.allowance(ALICE.accountId, BOB.accountId)).spenderCt,
        40n,
      );
      await cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 25n);

      // Revoke (approve 0): the refund adds the owner copy back to the balance.
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      const ownerCt = (await cft.allowance(ALICE.accountId, BOB.accountId))
        .ownerCt;
      const refunded = await elgamal.add(
        await cft.balanceOf(ALICE.accountId),
        ownerCt,
      );
      await cft.privateState.cachePlaintext(refunded, 75n); // 60 + 15
      await cft.approve(BOB.accountId, 0n);

      // Balance is EXACTLY 75 (= 60 + 15): the refund was exactly the remainder,
      // so the owner copy tracked the spender copy through the partial spend.
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        75n,
      );
      await expect(cft._burn(76n)).rejects.toThrow(
        'ConfidentialFungibleToken: insufficient balance',
      );
      await cft._burn(75n);
    });

    it('rejects transferFrom with no escrow', async () => {
      await registerAll();
      // Bob never received an approval from Alice.
      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await expect(
        cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 10n),
      ).rejects.toThrow('ConfidentialFungibleToken: no escrow');
    });

    it('rejects transferFrom exceeding the allowance', async () => {
      await approveBob(100n, 40n);

      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      const escrow = await cft.allowance(ALICE.accountId, BOB.accountId);
      await cft.privateState.cachePlaintext(escrow.spenderCt, 40n);

      await expect(
        cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 41n),
      ).rejects.toThrow('ConfidentialFungibleToken: insufficient allowance');
    });

    it('burns an allowance via _burnFrom, reducing it in lockstep with no recipient credit', async () => {
      await approveBob(100n, 40n);

      // Bob (spender) decrypts his escrow copy (40) and burns 25 of it. Unlike
      // transferFrom there is no recipient: the value is destroyed, only the
      // allowance is consumed (`_burnFrom` is `_spendEscrow` with no credit).
      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft.privateState.cachePlaintext(
        (await cft.allowance(ALICE.accountId, BOB.accountId)).spenderCt,
        40n,
      );
      await cft._burnFrom(ALICE.accountId, 25n);

      // Remaining allowance is 15: burning 16 (over it) fails, exactly 15 drains it.
      await cft.privateState.cachePlaintext(
        (await cft.allowance(ALICE.accountId, BOB.accountId)).spenderCt,
        15n,
      );
      await expect(cft._burnFrom(ALICE.accountId, 16n)).rejects.toThrow(
        'ConfidentialFungibleToken: insufficient allowance',
      );
      await cft._burnFrom(ALICE.accountId, 15n);
    });

    it('rejects _burnFrom with no escrow', async () => {
      await registerAll();
      // Bob never received an approval from Alice.
      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await expect(cft._burnFrom(ALICE.accountId, 10n)).rejects.toThrow(
        'ConfidentialFungibleToken: no escrow',
      );
    });

    it('rejects a self-approval', async () => {
      await registerAll();
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await expect(cft.approve(ALICE.accountId, 10n)).rejects.toThrow(
        'ConfidentialFungibleToken: self-approval',
      );
    });

    it('rejects approving an unregistered spender', async () => {
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft.register();
      // Bob is not registered.
      await expect(cft.approve(BOB.accountId, 10n)).rejects.toThrow(
        'ConfidentialFungibleToken: spender not registered',
      );
    });

    it('rejects approving the zero account', async () => {
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft.register();
      await expect(cft.approve(new Uint8Array(32), 10n)).rejects.toThrow(
        'ConfidentialFungibleToken: invalid spender',
      );
    });

    it('rejects transferFrom to the zero account', async () => {
      await approveBob(100n, 40n);
      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft.privateState.cachePlaintext(
        (await cft.allowance(ALICE.accountId, BOB.accountId)).spenderCt,
        40n,
      );
      await expect(
        cft.transferFrom(ALICE.accountId, new Uint8Array(32), 10n),
      ).rejects.toThrow('ConfidentialFungibleToken: invalid receiver');
    });

    it('re-approve refunds the prior escrow to the owner before setting the new cap', async () => {
      // _refundPriorEscrow is the one flow that re-queries a ciphertext the same
      // circuit just produced (the post-refund main balance). We predict that
      // ciphertext via the ElGamal pure circuits and cache its plaintext before
      // the second approve queries it.
      await registerAll();
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft._mint(ALICE.accountId, 100n);
      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        100n,
      );

      // First approve: 40 to Bob. Alice's main balance 100 -> 60.
      await cft.approve(BOB.accountId, 40n);

      // The refund is now HOMOMORPHIC: `_refundPriorEscrow` adds the escrow's
      // owner-copy ciphertext (Enc(40)) straight onto Alice's balance (Enc(60))
      // via `ElGamal_add`, with no decrypt. Predict that exact post-refund
      // ciphertext (Enc(100)) and cache its plaintext so approve's subsequent debit
      // decrypt resolves it. No cache is needed for the escrow copy itself. The
      // refund never decrypts it
      const escrowOwnerCt = (
        await cft.allowance(ALICE.accountId, BOB.accountId)
      ).ownerCt;
      const refunded = await elgamal.add(
        await cft.balanceOf(ALICE.accountId),
        escrowOwnerCt,
      );
      await cft.privateState.cachePlaintext(refunded, 100n);

      // Second approve: 30 to Bob. Refund 40 (main 60 -> 100), then debit 30 (-> 70).
      await cft.approve(BOB.accountId, 30n);

      // Refund proof: Alice holds 70 (= 100 - 30), NOT 30 (= 100 - 40 - 30 without
      // the refund). Caching 70 and burning it only succeeds if the balance truly
      // decrypts to 70.
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        70n,
      );
      await expect(cft._burn(71n)).rejects.toThrow(
        'ConfidentialFungibleToken: insufficient balance',
      );
      await cft._burn(70n);
    });

    it('lets the owner re-approve after a PARTIAL spend by decrypting the ownerMemo', async () => {
      const OWNER_MEMO_DOMAIN = padTag('OZ_CFT_escrow_owner_v1');

      await approveBob(100n, 40n); // Alice: spendable 100 -> 60; escrow(Alice,Bob) = 40.

      // Bob partially spends 25 to Charlie (remaining allowance -> 15)
      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft.privateState.cachePlaintext(
        (await cft.allowance(ALICE.accountId, BOB.accountId)).spenderCt,
        40n,
      );
      await cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 25n);

      // Alice (owner) learns the remaining allowance ONLY by decrypting the memo
      // the spend refreshed
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      const escrow = await cft.allowance(ALICE.accountId, BOB.accountId);
      const aliceEk = await elgamal.secretToScalar(ALICE.encryptionKey);
      const remaining = await ecdhMask.decrypt(
        escrow.ownerMemo,
        aliceEk,
        OWNER_MEMO_DOMAIN,
      );
      expect(remaining).toBe(15n);

      // She proves the post-refund balance (spendable 60 + refunded remaining 15 =
      // 75) using the decrypted remaining, then re-approves Bob for 20
      const refunded = await elgamal.add(
        await cft.balanceOf(ALICE.accountId),
        escrow.ownerCt,
      );
      await cft.privateState.cachePlaintext(refunded, 60n + remaining);
      await cft.approve(BOB.accountId, 20n);

      // Post-state: Alice holds 75 - 20 = 55; a fresh escrow of 20 exists.
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        55n,
      );
      await cft._burn(55n);
    });

    it('re-randomizes every escrow value across spends under one spender seed', async () => {
      await approveBob(100n, 40n);

      const first = await spendEscrow(10n, 40n); // remaining 30

      // Load-bearing: equal remainders across both spends. Differing
      // plaintexts would mask a repeated pad
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      const escrow = await cft.allowance(ALICE.accountId, BOB.accountId);
      const refunded = await elgamal.add(
        await cft.balanceOf(ALICE.accountId),
        escrow.ownerCt,
      );
      await cft.privateState.cachePlaintext(refunded, 60n + 30n);
      await cft.approve(BOB.accountId, 40n);

      const second = await spendEscrow(10n, 40n); // remaining 30 again

      expect(second.after.ownerMemo).not.toStrictEqual(first.after.ownerMemo);
      await expectRerandomized(first, second);
    });

    // The memo can't be compared here: consecutive spends leave different
    // remainders, so the memos differ on plaintext alone.
    it('re-randomizes across consecutive spends on one approval', async () => {
      await approveBob(100n, 40n);

      const first = await spendEscrow(10n, 40n); // 40 -> 30
      const second = await spendEscrow(10n, 30n); // 30 -> 20

      await expectRerandomized(first, second);
    });

    it('re-randomizes across spends against different owners under one spender seed', async () => {
      await approveBob(100n, 40n);
      await fundAndApprove(CHARLIE, 100n, 40n);

      const fromAlice = await spendEscrow(10n, 40n, 'burnFrom', ALICE);
      const fromCharlie = await spendEscrow(10n, 40n, 'burnFrom', CHARLIE);

      // Only the spender copies are comparable: both are encrypted under Bob's
      // key, so a repeated `rSpender` makes the two subtracted encryptions
      // coincide. The owner copies are under different keys and differ anyway.
      expect(
        await elgamal.add(
          fromAlice.before.spenderCt,
          fromCharlie.after.spenderCt,
        ),
      ).not.toStrictEqual(
        await elgamal.add(
          fromCharlie.before.spenderCt,
          fromAlice.after.spenderCt,
        ),
      );
    });

    it('re-randomizes across spends against different owners via transferFrom', async () => {
      await approveBob(100n, 40n);
      await fundAndApprove(CHARLIE, 100n, 40n);

      const fromAlice = await spendEscrow(10n, 40n, 'transferFrom', ALICE);
      const fromCharlie = await spendEscrow(10n, 40n, 'transferFrom', CHARLIE);

      expect(
        await elgamal.add(
          fromAlice.before.spenderCt,
          fromCharlie.after.spenderCt,
        ),
      ).not.toStrictEqual(
        await elgamal.add(
          fromCharlie.before.spenderCt,
          fromAlice.after.spenderCt,
        ),
      );
    });

    // Two wallets shipping the same fixed seed is a realistic wallet bug, and the
    // owner they both spend from carries the leak.
    it('re-randomizes across spends by different spenders on one owner', async () => {
      await approveBob(100n, 40n);

      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        60n,
      );
      await cft.approve(CHARLIE.accountId, 40n);

      const byBob = await spendEscrow(10n, 40n, 'burnFrom', ALICE, BOB);
      const byCharlie = await spendEscrow(10n, 40n, 'burnFrom', ALICE, CHARLIE);

      // Both owner copies are under Alice's key, so a repeated `rOwner` makes
      // the subtracted encryptions coincide.
      expect(
        await elgamal.add(byBob.before.ownerCt, byCharlie.after.ownerCt),
      ).not.toStrictEqual(
        await elgamal.add(byCharlie.before.ownerCt, byBob.after.ownerCt),
      );
      // Both memos mask 30 under Alice's key, so a repeated ephemeral would
      // make them byte-identical.
      expect(byCharlie.after.ownerMemo).not.toStrictEqual(
        byBob.after.ownerMemo,
      );
    });

    // Both entry points reach `_spendEscrow`, so they must share one counter.
    it('re-randomizes across one pair spending via both entry points', async () => {
      await approveBob(100n, 40n);

      const viaTransfer = await spendEscrow(10n, 40n, 'transferFrom');
      const viaBurn = await spendEscrow(10n, 30n, 'burnFrom');

      await expectRerandomized(viaTransfer, viaBurn);
    });

    it('re-randomizes across escrow burns under one spender seed', async () => {
      await approveBob(100n, 40n);

      const first = await spendEscrow(10n, 40n, 'burnFrom');
      const second = await spendEscrow(10n, 30n, 'burnFrom');

      await expectRerandomized(first, second);
    });

    it('re-approve after a partial spend fails if the owner assumes the escrow is untouched', async () => {
      await approveBob(100n, 40n);

      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft.privateState.cachePlaintext(
        (await cft.allowance(ALICE.accountId, BOB.accountId)).spenderCt,
        40n,
      );
      await cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 25n);

      // Alice wrongly assumes remaining == cap == 40, predicting 60 + 40 = 100.
      // The real post-refund balance is 60 + 15 = 75, so the claim is rejected
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      const escrow = await cft.allowance(ALICE.accountId, BOB.accountId);
      const refunded = await elgamal.add(
        await cft.balanceOf(ALICE.accountId),
        escrow.ownerCt,
      );
      await cft.privateState.cachePlaintext(refunded, 100n); // wrong: should be 75
      await expect(cft.approve(BOB.accountId, 20n)).rejects.toThrow(
        'ElGamal: plaintext mismatch',
      );
    });

    it('revokes an allowance via approve(spender, 0)', async () => {
      await approveBob(100n, 40n);

      const escrow = await cft.allowance(ALICE.accountId, BOB.accountId);
      const refunded = await elgamal.add(
        await cft.balanceOf(ALICE.accountId),
        escrow.ownerCt,
      );
      await cft.privateState.cachePlaintext(refunded, 100n);
      await cft.approve(BOB.accountId, 0n);

      // The escrow now encrypts 0.
      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft.privateState.cachePlaintext(
        (await cft.allowance(ALICE.accountId, BOB.accountId)).spenderCt,
        0n,
      );
      await expect(
        cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 1n),
      ).rejects.toThrow('ConfidentialFungibleToken: insufficient allowance');
    });
  },
);

// ---------------------------------------------------------------------------
// Metadata & default views
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken: metadata & views',
  () => {
    beforeEach(async () => {
      cft = await ConfidentialFungibleTokenSimulator.create(
        NAME,
        SYMBOL,
        DECIMALS,
      );
    });

    it('exposes the constructor metadata', async () => {
      const state = await cft.getPublicState();
      expect(state.CFT__name).toBe(NAME);
      expect(state.CFT__symbol).toBe(SYMBOL);
      expect(state.CFT__decimals).toBe(DECIMALS);
    });

    it('balanceOf returns Enc(0) for an unregistered account', async () => {
      // Unregistered accounts hold zero: balanceOf returns a well-formed Enc(0)
      // (identity, identity), identical for any unregistered account and
      // matching a registered account's fresh balance.
      const bal = await cft.balanceOf(ALICE.accountId);
      const identity = identityPoint();
      expect(bal.c1).toEqual(identity);
      expect(bal.c2).toEqual(identity);
      expect(bal).toEqual(await cft.balanceOf(BOB.accountId));
    });

    it('allowance returns the default entry when no escrow exists', async () => {
      expect(await cft.allowance(ALICE.accountId, BOB.accountId)).toEqual(
        await cft.allowance(BOB.accountId, CHARLIE.accountId),
      );
    });
  },
);

// ---------------------------------------------------------------------------
// Memos
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())('ConfidentialFungibleToken: memos', () => {
  // A wallet reads its epoch alongside its memos, then passes it back to
  // `clearMemos`
  const currentEpoch = async (accountId: Uint8Array): Promise<bigint> =>
    (await cft.getPublicState()).CFT__creditEpochs.lookup(accountId).read();

  beforeEach(async () => {
    cft = await ConfidentialFungibleTokenSimulator.create(
      NAME,
      SYMBOL,
      DECIMALS,
    );
  });

  it('pushes one memo per credit', async () => {
    await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.encryptionKey);
    await cft.register();

    await cft._mint(ALICE.accountId, 10n);
    await cft._mint(ALICE.accountId, 20n);

    const memos = (await cft.getPublicState()).CFT__memos.lookup(
      ALICE.accountId,
    );
    expect(memos.length()).toBe(2n);
  });

  it('clearMemos empties the caller’s memo list', async () => {
    await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.encryptionKey);
    await cft.register();
    await cft._mint(ALICE.accountId, 10n);
    expect(
      (await cft.getPublicState()).CFT__memos.lookup(ALICE.accountId).length(),
    ).toBe(1n);

    await cft.clearMemos(await currentEpoch(ALICE.accountId));

    expect(
      (await cft.getPublicState()).CFT__memos.lookup(ALICE.accountId).length(),
    ).toBe(0n);
  });

  it('rejects a clearMemos whose epoch is stale', async () => {
    await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.encryptionKey);
    await cft.register();
    await cft._mint(ALICE.accountId, 10n);

    // The wallet reads its list and epoch here.
    const seen = await currentEpoch(ALICE.accountId);

    // A third party credits the same account before the prune is included.
    await cft._mint(ALICE.accountId, 25n);

    await expect(cft.clearMemos(seen)).rejects.toThrow(
      'ConfidentialFungibleToken: memo list changed',
    );

    // The unseen memo is still there to be folded in.
    expect(
      (await cft.getPublicState()).CFT__memos.lookup(ALICE.accountId).length(),
    ).toBe(2n);

    // Recovery: the wallet re-reads the epoch and retries, which succeeds.
    await cft.clearMemos(await currentEpoch(ALICE.accountId));
    expect(
      (await cft.getPublicState()).CFT__memos.lookup(ALICE.accountId).length(),
    ).toBe(0n);
  });

  it('reverts when the caller has no memo list', async () => {
    await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.encryptionKey);
    await cft.register();

    await expect(cft.clearMemos(0n)).rejects.toThrow(
      'ConfidentialFungibleToken: no memo list',
    );
  });

  // The credit nonce comes from `_creditEpochs`, which only ever increases. If
  // it could return to an earlier value, a reused seed would repeat a credit's
  // randomness and a repeated memo ephemeral reuses the one-time pad, making
  // two equal amounts produce byte-identical entries. Both tests below hold the
  // seed, recipient, and amount constant, so the nonce is the only thing that
  // can distinguish the two credits.
  it('produces distinct memos for equal amounts across a clearMemos', async () => {
    await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.encryptionKey);
    await cft.register();

    const newest = async () =>
      [...(await cft.getPublicState()).CFT__memos.lookup(ALICE.accountId)][0];

    await cft._mint(ALICE.accountId, 10n);
    const before = await newest();

    await cft.clearMemos(await currentEpoch(ALICE.accountId));

    await cft._mint(ALICE.accountId, 10n);
    expect(await newest()).not.toStrictEqual(before);
  });

  it('produces distinct pending ciphertexts for equal amounts across a clearMemos', async () => {
    await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.encryptionKey);
    await cft.register();

    await cft._mint(ALICE.accountId, 10n);
    const first = await cft.pendingOf(ALICE.accountId);

    await cft.sweep();
    await cft.clearMemos(await currentEpoch(ALICE.accountId));

    await cft._mint(ALICE.accountId, 10n);
    const second = await cft.pendingOf(ALICE.accountId);

    expect(second).not.toStrictEqual(first);
  });

  // Note: the stale-epoch test above builds the prune AFTER the credit, so the
  // in-circuit assert refuses it. A prune built BEFORE the credit passes that
  // assert and has to be rejected at replay instead
  it('replays a captured prune against unchanged state', async () => {
    await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.encryptionKey);
    await cft.register();
    await cft._mint(ALICE.accountId, 10n);

    const memoLen = async () =>
      (await cft.getPublicState()).CFT__memos.lookup(ALICE.accountId).length();
    const epoch = async () =>
      (await cft.getPublicState()).CFT__creditEpochs.lookup(
        ALICE.accountId,
      ).read();

    const before = await memoLen();
    const prune = await cft.captureTranscript('clearMemos', await epoch());

    // Capturing builds the call without committing it.
    expect(await memoLen()).toBe(before);

    expect(() => cft.replayTranscript(prune)).not.toThrow();
  });

  it('rejects a prune built before a credit when the node replays it', async () => {
    await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.encryptionKey);
    await cft.register();
    await cft._mint(ALICE.accountId, 10n);

    const epoch = async () =>
      (await cft.getPublicState()).CFT__creditEpochs.lookup(
        ALICE.accountId,
      ).read();

    // Built against pre-credit state, so it carries the epoch as it was then.
    const prune = await cft.captureTranscript('clearMemos', await epoch());

    await cft._mint(ALICE.accountId, 10n);

    expect(() => cft.replayTranscript(prune)).toThrow(
      /mismatch between expected .* and actual .* read/,
    );
  });

  it('advances the credit epoch on every credit, and a prune does not reset it', async () => {
    await cft.privateState.switchIdentity(ALICE.secretKey, ALICE.encryptionKey);
    await cft.register();

    const epoch = async () =>
      (await cft.getPublicState()).CFT__creditEpochs.lookup(
        ALICE.accountId,
      ).read();

    await cft._mint(ALICE.accountId, 10n);
    expect(await epoch()).toBe(1n);

    await cft.clearMemos(await currentEpoch(ALICE.accountId));
    expect(await epoch()).toBe(1n);

    await cft._mint(ALICE.accountId, 10n);
    expect(await epoch()).toBe(2n);
  });
});

// ---------------------------------------------------------------------------
// Encryption-key authority on the non-value circuits
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken: encryption-key authority',
  () => {
    beforeEach(async () => {
      cft = await ConfidentialFungibleTokenSimulator.create(
        NAME,
        SYMBOL,
        DECIMALS,
      );
      for (const u of [ALICE, BOB]) {
        await cft.privateState.switchIdentity(u.secretKey, u.encryptionKey);
        await cft.register();
      }
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft._mint(ALICE.accountId, 1234n);
    });

    // Alice's account secret with Bob's encryption secret
    const asAttacker = () =>
      cft.privateState.switchIdentity(ALICE.secretKey, BOB.encryptionKey);

    const currentEpoch = async (accountId: Uint8Array): Promise<bigint> =>
      (await cft.getPublicState()).CFT__creditEpochs.lookup(accountId).read();

    it('rejects clearMemos from a caller without the registered encryption key', async () => {
      await asAttacker();
      await expect(
        cft.clearMemos(await currentEpoch(ALICE.accountId)),
      ).rejects.toThrow('wrong encryption key');
    });

    it('rejects sweep from a caller without the registered encryption key', async () => {
      await asAttacker();
      await expect(cft.sweep()).rejects.toThrow('wrong encryption key');
    });

    it('rejects both from an unregistered caller', async () => {
      await cft.privateState.switchIdentity(
        CHARLIE.secretKey,
        CHARLIE.encryptionKey,
      );
      await expect(cft.clearMemos(0n)).rejects.toThrow('not registered');
      await expect(cft.sweep()).rejects.toThrow('not registered');
    });

    it('leaves the account spendable after a blocked prune-and-sweep', async () => {
      await asAttacker();
      await expect(
        cft.clearMemos(await currentEpoch(ALICE.accountId)),
      ).rejects.toThrow('wrong encryption key');
      await expect(cft.sweep()).rejects.toThrow('wrong encryption key');

      // Alice still has the memo, so she can still learn the credit and spend.
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      expect(
        (await cft.getPublicState()).CFT__memos.lookup(
          ALICE.accountId,
        ).length(),
      ).toBe(1n);

      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        1234n,
      );
      await cft._burn(1234n);
    });
  },
);

// ---------------------------------------------------------------------------
// Dual-balance grief fix (spendable vs pending; owner-only sweep)
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken: dual-balance grief fix',
  () => {
    beforeEach(async () => {
      cft = await ConfidentialFungibleTokenSimulator.create(
        NAME,
        SYMBOL,
        DECIMALS,
      );
    });

    const registerBoth = async () => {
      for (const u of [ALICE, BOB]) {
        await cft.privateState.switchIdentity(u.secretKey, u.encryptionKey);
        await cft.register();
      }
    };

    it('credits land in pending, and only sweep() moves them into spendable', async () => {
      const id = identityPoint();
      await registerBoth();

      // Mint to Alice: value lands in PENDING; spendable stays Enc(0).
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft._mint(ALICE.accountId, 1000n);
      expect((await cft.balanceOf(ALICE.accountId)).c1).toEqual(id); // spendable Enc(0)
      expect((await cft.pendingOf(ALICE.accountId)).c1).not.toEqual(id); // pending funded

      // Alice sweeps: pending -> spendable, pending reset to Enc(0).
      await cft.sweep();
      expect((await cft.pendingOf(ALICE.accountId)).c1).toEqual(id); // pending reset
      expect((await cft.balanceOf(ALICE.accountId)).c1).not.toEqual(id); // spendable funded

      // The swept balance is genuinely spendable: a transfer whose _debit asserts
      // the cached plaintext decrypts the spendable ciphertext must succeed.
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        1000n,
      );
      await cft.transfer(BOB.accountId, 400n);

      // Bob's received value is in PENDING, not spendable.
      expect((await cft.balanceOf(BOB.accountId)).c1).toEqual(id);
      expect((await cft.pendingOf(BOB.accountId)).c1).not.toEqual(id);

      // Bob sweeps and can spend it (a successful transfer back proves it).
      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft.sweep();
      expect((await cft.pendingOf(BOB.accountId)).c1).toEqual(id);
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(BOB.accountId),
        400n,
      );
      await cft.transfer(ALICE.accountId, 400n); // succeeds => spendable
    });

    it('an incoming credit never changes the victim’s spendable ciphertext', async () => {
      // The grief-resistance invariant: a third party pushing value to you lands
      // in pending, so your spendable ciphertext is byte-identical and any
      // in-flight spend proof against it stays valid.
      await registerBoth();

      // Fund Alice's spendable, and fund Bob so he can push a dust credit.
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft._mint(ALICE.accountId, 500n);
      await cft.sweep();
      const spendableBefore = await cft.balanceOf(ALICE.accountId);

      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft._mint(BOB.accountId, 10n);
      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(BOB.accountId),
        10n,
      );

      // Bob spams a dust credit to Alice.
      await cft.transfer(ALICE.accountId, 1n);

      // Alice's spendable is unchanged; the dust sits in her pending.
      const spendableAfter = await cft.balanceOf(ALICE.accountId);
      expect(spendableAfter).toEqual(spendableBefore);
      expect((await cft.pendingOf(ALICE.accountId)).c1).not.toEqual(
        identityPoint(),
      );
    });

    it('_move conserves: debits caller, credits recipient pending, net zero', async () => {
      const id = identityPoint();
      await registerBoth();
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft._mint(ALICE.accountId, 1000n);
      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        1000n,
      );

      await cft._move(BOB.accountId, 400n);

      // Recipient credited into pending, spendable untouched (dual-balance).
      expect((await cft.balanceOf(BOB.accountId)).c1).toEqual(id); // spendable still 0
      expect((await cft.pendingOf(BOB.accountId)).c1).not.toEqual(id); // pending funded

      // Caller debited by exactly 400 (1000 -> 600): proves net-zero conservation
      // without a supply total to read.
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        600n,
      );
      await cft._burn(600n);
    });
  },
);

// ---------------------------------------------------------------------------
// Memo value delivery (ECDH one-time pad; no discrete-log recovery)
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken: memo value delivery',
  () => {
    beforeEach(async () => {
      cft = await ConfidentialFungibleTokenSimulator.create(
        NAME,
        SYMBOL,
        DECIMALS,
      );
    });

    it('recipient recovers the transferred value from the on-chain memo', async () => {
      for (const u of [ALICE, BOB]) {
        await cft.privateState.switchIdentity(u.secretKey, u.encryptionKey);
        await cft.register();
      }
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft._mint(ALICE.accountId, 1000n);
      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        1000n,
      );
      await cft.transfer(BOB.accountId, 250n);

      // Bob reads his newest on-chain memo (pushFront => index 0) and decrypts it
      // with his EK scalar, recovering the value directly, no BSGS.
      const memoList = (await cft.getPublicState()).CFT__memos.lookup(
        BOB.accountId,
      );
      const memos = [...memoList];
      expect(memos.length).toBe(1);

      const bobEk = await elgamal.secretToScalar(BOB.encryptionKey);
      expect(
        await ecdhMask.decrypt(memos[0], bobEk, padTag('OZ_CFT_ecdh_memo_v1')),
      ).toBe(250n);
    });

    it('delivers a value far above 2^48 via the memo (no discrete-log bound)', async () => {
      for (const u of [ALICE, BOB]) {
        await cft.privateState.switchIdentity(u.secretKey, u.encryptionKey);
        await cft.register();
      }
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      const big = 1n << 80n;
      await cft._mint(ALICE.accountId, big);
      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        big,
      );
      await cft.transfer(BOB.accountId, big);

      const memoList = (await cft.getPublicState()).CFT__memos.lookup(
        BOB.accountId,
      );
      const bobEk = await elgamal.secretToScalar(BOB.encryptionKey);
      expect(
        await ecdhMask.decrypt(
          [...memoList][0],
          bobEk,
          padTag('OZ_CFT_ecdh_memo_v1'),
        ),
      ).toBe(big);
    });
  },
);

// ---------------------------------------------------------------------------
// Per-operation value bound (boundary)
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken: value bound',
  () => {
    beforeEach(async () => {
      cft = await ConfidentialFungibleTokenSimulator.create(
        NAME,
        SYMBOL,
        DECIMALS,
      );
    });

    it('accepts values above the former 2^48 cap (ECDH memo removes the bound)', async () => {
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft.register();

      const large = 1n << 100n; // far above the old 2^48 cap
      await cft._mint(ALICE.accountId, large);

      // The full value round-trips with no discrete-log bound: sweep it into
      // spendable and burn it back out. `_burn`'s in-circuit decrypt only
      // passes if the balance truly encrypts `large`.
      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        large,
      );
      await cft._burn(large);
    });
  },
);

// ---------------------------------------------------------------------------
// Receive-path smoke. The wallet identity is seeded ONCE at deploy via
// `options.privateState` and never mutated (no switchIdentity / cachePlaintext /
// inject), so nothing here relies on the private-state mutation the live backend
// forbids — that is why everything above, which does mutate, is dry-only.
//
// Backend split:
//   - DRY: exercise the receive path end-to-end (deploy, register, credit,
//     memo-decrypt, sweep). A spend is omitted on purpose — a debit needs a
//     cached plaintext, i.e. a mutation, so spends stay in the dry suites.
//   - LIVE: deploy and read one getter back. The memo decrypt needs the
//     ElGamal and EcdhMask simulators, which this file builds on dry only.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Balance claim width (accumulated balance above the per-transfer bound)
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken: balance claim width',
  () => {
    const MAX128 = (1n << 128n) - 1n;

    beforeEach(async () => {
      cft = await ConfidentialFungibleTokenSimulator.create(
        NAME,
        SYMBOL,
        DECIMALS,
      );
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );
      await cft.register();
    });

    it('spends a balance accumulated past the per-transfer bound', async () => {
      await cft._mint(ALICE.accountId, MAX128);
      await cft._mint(ALICE.accountId, MAX128);
      await cft.sweep();

      const total = 2n * MAX128;
      expect(total).toBeGreaterThan(MAX128);

      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        total,
      );
      await cft._burn(MAX128);
    });

    it('approves and spends an escrow from a balance past the per-transfer bound', async () => {
      for (const u of [BOB, CHARLIE]) {
        await cft.privateState.switchIdentity(u.secretKey, u.encryptionKey);
        await cft.register();
      }
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );

      await cft._mint(ALICE.accountId, MAX128);
      await cft._mint(ALICE.accountId, MAX128);
      await cft.sweep();

      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        2n * MAX128,
      );
      await cft.approve(BOB.accountId, MAX128);

      // The escrow itself stays within `Uint<128>`: `approve` caps it there.
      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft.privateState.cachePlaintext(
        (await cft.allowance(ALICE.accountId, BOB.accountId)).spenderCt,
        MAX128,
      );
      await cft.transferFrom(ALICE.accountId, CHARLIE.accountId, MAX128);
    });

    it('rejects an escrow claim that only fits after truncation', async () => {
      for (const u of [BOB, CHARLIE]) {
        await cft.privateState.switchIdentity(u.secretKey, u.encryptionKey);
        await cft.register();
      }
      await cft.privateState.switchIdentity(
        ALICE.secretKey,
        ALICE.encryptionKey,
      );

      await cft._mint(ALICE.accountId, 100n);
      await cft.sweep();
      await cft.privateState.cachePlaintext(
        await cft.balanceOf(ALICE.accountId),
        100n,
      );
      await cft.approve(BOB.accountId, 40n);

      await cft.privateState.switchIdentity(BOB.secretKey, BOB.encryptionKey);
      await cft.privateState.cachePlaintext(
        (await cft.allowance(ALICE.accountId, BOB.accountId)).spenderCt,
        (1n << 128n) + 40n,
      );
      // The message matters: without the narrowing this fails the decryption
      // check instead, which a bare `toThrow()` would not distinguish.
      await expect(
        cft.transferFrom(ALICE.accountId, CHARLIE.accountId, 10n),
      ).rejects.toThrow('cast from Field or Uint value to smaller Uint value');
    });

    it('keeps the transfer bound at the Uint<128> maximum', async () => {
      expect(cftPure.MAX_TRANSFER_VALUE()).toBe(MAX128);
    });

    it('pins the compiled claim width', () => {
      const raw = readFileSync(
        new URL(
          '../../../artifacts/token/test/mocks/MockConfidentialFungibleToken/compiler/contract-info.json',
          import.meta.url,
        ),
        'utf8',
      );
      // `maxval` exceeds double precision, so quote before parsing.
      const info = JSON.parse(raw.replace(/("maxval":\s*)(\d+)/g, '$1"$2"'));

      const claim = info.witnesses.find(
        (w: { name: string }) => w.name === 'wit_PlaintextBalance',
      );
      expect(BigInt(claim['result type'].maxval)).toBe((1n << 248n) - 1n);
    });
  },
);

describe('ConfidentialFungibleToken: receive-path smoke', () => {
  const deploy = () =>
    ConfidentialFungibleTokenSimulator.create(NAME, SYMBOL, DECIMALS, {
      privateState: ConfidentialFungibleTokenPrivateState.withSecrets(
        ALICE.secretKey,
        ALICE.encryptionKey,
      ),
    });

  it.skipIf(isLiveBackend())(
    'registers, receives a credit, decrypts the memo, and sweeps',
    async () => {
      cft = await deploy();
      const identity = identityPoint();

      // Register the deploy-seeded identity (Alice), and confirm the pk landed.
      await cft.register();
      expect(
        (await cft.getPublicState()).CFT__encryptionKeys.member(
          ALICE.accountId,
        ),
      ).toBe(true);

      // A freshly-registered balance is Enc(0).
      const initial = await cft.balanceOf(ALICE.accountId);
      expect(initial.c1).toEqual(identity);
      expect(initial.c2).toEqual(identity);

      // Receive 100 into pending; recover the amount from the on-chain memo (the
      // ECDH one-time-pad channel: direct decrypt, no discrete-log search).
      await cft._mint(ALICE.accountId, 100n);
      const memoList = (await cft.getPublicState()).CFT__memos.lookup(
        ALICE.accountId,
      );
      const aliceEk = await elgamal.secretToScalar(ALICE.encryptionKey);
      expect(
        await ecdhMask.decrypt(
          [...memoList][0],
          aliceEk,
          padTag('OZ_CFT_ecdh_memo_v1'),
        ),
      ).toBe(100n);

      // Dual-balance: the credit is in pending (c1 != identity), spendable is
      // still Enc(0) until the owner sweeps.
      const pendingBefore = await cft.pendingOf(ALICE.accountId);
      expect(pendingBefore.c1).not.toEqual(identity);
      const spendableBefore = await cft.balanceOf(ALICE.accountId);
      expect(spendableBefore.c1).toEqual(identity);

      // Sweep moves pending -> spendable: pending resets to Enc(0), spendable
      // becomes non-zero.
      await cft.sweep();
      const pendingAfter = await cft.pendingOf(ALICE.accountId);
      expect(pendingAfter.c1).toEqual(identity);
      expect(pendingAfter.c2).toEqual(identity);
      const spendableAfter = await cft.balanceOf(ALICE.accountId);
      expect(spendableAfter.c1).not.toEqual(identity);
    },
  );

  it.runIf(isLiveBackend())(
    'deploys and reads back an unregistered account',
    async () => {
      cft = await deploy();
      expect(await cft.isRegistered(ALICE.accountId)).toBe(false);
    },
  );
});

// The base mock authenticates through `AuthPrfPseudonym`, which cannot produce
// the zero account. This mock takes the caller as an argument, so a spec can
// act as any account shape. This block runs dry only: every case deploys the
// full token and proves several heavy circuits, and the base suite keeps its
// functional cases dry as well.
describe.skipIf(isLiveBackend())(
  'ConfidentialFungibleToken: abnormal callers',
  () => {
    type Identifier = Either<Uint8Array, ContractAddress>;

    const zeroBytes = utils.zeroUint8Array();
    const bytesOf = (byte: number) => new Uint8Array(32).fill(byte);

    const userAccount = (
      key: Uint8Array,
      inactive = zeroBytes,
    ): Identifier => ({
      is_left: true,
      left: key,
      right: { bytes: inactive },
    });

    const contractAccount = (
      address: Uint8Array,
      inactive = zeroBytes,
    ): Identifier => ({
      is_left: false,
      left: inactive,
      right: { bytes: address },
    });

    const callerOf = (account: Identifier): Caller => ({ identifier: account });

    const ALICE_ID = bytesOf(1);
    const BOB_ID = bytesOf(2);
    const CONTRACT_ID = bytesOf(7);

    const ALICE_ACCOUNT = userAccount(ALICE_ID);
    const BOB_ACCOUNT = userAccount(BOB_ID);
    const CONTRACT = contractAccount(CONTRACT_ID);

    const ZERO = userAccount(zeroBytes);
    const CONTRACT_ARM_ZERO = contractAccount(zeroBytes);
    const NON_CANONICAL_ZERO = userAccount(zeroBytes, bytesOf(9));
    const NON_CANONICAL_ALICE = userAccount(ALICE_ID, bytesOf(9));

    const ALICE_EK = bytesOf(0x11);
    const BOB_EK = bytesOf(0x22);
    const ZERO_EK = bytesOf(0x33);

    const CALLER_MOCK_NAME = 'Confidential';
    const CALLER_MOCK_SYMBOL = 'CNF';
    const CALLER_MOCK_DECIMALS = 18n;
    const AMOUNT = 100n;

    const CONTRACT_ACCOUNT = 'ConfidentialFungibleToken: contract caller';
    const INVALID_CALLER = 'ConfidentialFungibleToken: invalid caller';
    const SENDER_NOT_REGISTERED =
      'ConfidentialFungibleToken: sender not registered';
    const INVALID_RECEIVER = 'ConfidentialFungibleToken: invalid receiver';
    const INVALID_SPENDER = 'ConfidentialFungibleToken: invalid spender';
    const NO_ESCROW = 'ConfidentialFungibleToken: no escrow';

    let callerCft: ConfidentialFungibleTokenCallerSimulator;

    const register = async (account: Identifier, ek: Uint8Array) => {
      await callerCft.privateState.switchEncryptionKey(ek);
      return callerCft.register(callerOf(account));
    };

    // Mints `amount` to `account`, sweeps it into spendable and caches it.
    // Leaves `ek` active.
    const fund = async (
      account: Identifier,
      ek: Uint8Array,
      amount: bigint,
    ) => {
      await callerCft.privateState.switchEncryptionKey(ek);
      await callerCft._mint(account.left, amount);
      await callerCft.sweep(callerOf(account));
      await callerCft.privateState.cachePlaintext(
        await callerCft.balanceOf(account.left),
        amount,
      );
    };

    const snapshot = async () => {
      const ids = [ALICE_ID, BOB_ID, CONTRACT_ID, zeroBytes];
      const views = [];
      for (const id of ids) {
        views.push({
          registered: await callerCft.isRegistered(id),
          balance: await callerCft.balanceOf(id),
          pending: await callerCft.pendingOf(id),
        });
      }
      return { views, escrow: await callerCft.allowance(ALICE_ID, BOB_ID) };
    };

    const CALLER_CIRCUITS: [string, (caller: Caller) => Promise<unknown>][] = [
      ['registerWithKey', (caller) => callerCft.register(caller)],
      ['_burn', (caller) => callerCft._burn(caller, 10n)],
      ['transfer', (caller) => callerCft.transfer(caller, BOB_ID, 10n)],
      ['_move', (caller) => callerCft._move(caller, BOB_ID, 10n)],
      ['sweep', (caller) => callerCft.sweep(caller)],
      ['approve', (caller) => callerCft.approve(caller, BOB_ID, 10n)],
      [
        'transferFrom',
        (caller) => callerCft.transferFrom(caller, ALICE_ID, BOB_ID, 10n),
      ],
      ['_burnFrom', (caller) => callerCft._burnFrom(caller, ALICE_ID, 10n)],
      ['clearMemos', (caller) => callerCft.clearMemos(caller, 0n)],
    ];

    beforeEach(async () => {
      callerCft = await ConfidentialFungibleTokenCallerSimulator.create(
        CALLER_MOCK_NAME,
        CALLER_MOCK_SYMBOL,
        CALLER_MOCK_DECIMALS,
      );
      await register(BOB_ACCOUNT, BOB_EK);
    });

    describe.each([
      ['a contract identifier', CONTRACT],
      ['the contract-arm zero account', CONTRACT_ARM_ZERO],
    ])('when the caller is %s', (_, account) => {
      const caller = callerOf(account);

      beforeEach(async () => {
        await register(ALICE_ACCOUNT, ALICE_EK);
        await fund(ALICE_ACCOUNT, ALICE_EK, AMOUNT);
      });

      it.each(CALLER_CIRCUITS)('should fail %s', async (_, call) => {
        const before = await snapshot();
        await expect(call(caller)).rejects.toThrow(CONTRACT_ACCOUNT);
        expect(await snapshot()).toEqual(before);
      });
    });

    describe('when an account calls with a non-zero inactive arm', () => {
      const caller = callerOf(NON_CANONICAL_ALICE);

      it('should register under its key', async () => {
        await callerCft.privateState.switchEncryptionKey(ALICE_EK);
        expect(await callerCft.register(caller)).toEqual(ALICE_ID);
        expect(await callerCft.isRegistered(ALICE_ID)).toBe(true);
      });

      it('should transfer from the balance of its key', async () => {
        await register(NON_CANONICAL_ALICE, ALICE_EK);
        await fund(NON_CANONICAL_ALICE, ALICE_EK, AMOUNT);

        expect(await callerCft.transfer(caller, BOB_ID, 30n)).toEqual(ALICE_ID);

        // Burning exactly the remainder proves the balance of the key.
        await callerCft.privateState.cachePlaintext(
          await callerCft.balanceOf(ALICE_ID),
          AMOUNT - 30n,
        );
        expect(await callerCft._burn(caller, AMOUNT - 30n)).toEqual(ALICE_ID);
      });
    });

    describe.each([
      ['the zero account', ZERO],
      ['a non-canonical zero account', NON_CANONICAL_ZERO],
    ])('when the caller is %s', (_, account) => {
      const caller = callerOf(account);

      beforeEach(async () => {
        await register(ALICE_ACCOUNT, ALICE_EK);
        await fund(ALICE_ACCOUNT, ALICE_EK, AMOUNT);
        await callerCft.approve(callerOf(ALICE_ACCOUNT), BOB_ID, 40n);
      });

      it('should fail transfer while unregistered', async () => {
        const before = await snapshot();
        await expect(callerCft.transfer(caller, BOB_ID, 10n)).rejects.toThrow(
          SENDER_NOT_REGISTERED,
        );
        expect(await snapshot()).toEqual(before);
      });

      it('should fail transferFrom from another account', async () => {
        const before = await snapshot();
        await expect(
          callerCft.transferFrom(caller, ALICE_ID, BOB_ID, 10n),
        ).rejects.toThrow(NO_ESCROW);
        expect(await snapshot()).toEqual(before);
      });

      it('should fail _burnFrom from another account', async () => {
        const before = await snapshot();
        await expect(
          callerCft._burnFrom(caller, ALICE_ID, 10n),
        ).rejects.toThrow(NO_ESCROW);
        expect(await snapshot()).toEqual(before);
      });

      it('should fail registerWithKey', async () => {
        const before = await snapshot();
        await expect(register(account, ZERO_EK)).rejects.toThrow(
          INVALID_CALLER,
        );
        expect(await callerCft.isRegistered(zeroBytes)).toBe(false);
        expect(await snapshot()).toEqual(before);
      });
    });

    describe('when the zero account is the counterparty', () => {
      beforeEach(async () => {
        await register(ALICE_ACCOUNT, ALICE_EK);
        await fund(ALICE_ACCOUNT, ALICE_EK, AMOUNT);
      });

      it('should fail _mint to it', async () => {
        const before = await snapshot();
        await expect(callerCft._mint(zeroBytes, 10n)).rejects.toThrow(
          INVALID_RECEIVER,
        );
        expect(await snapshot()).toEqual(before);
      });

      it('should fail transfer to it', async () => {
        const before = await snapshot();
        await expect(
          callerCft.transfer(callerOf(ALICE_ACCOUNT), zeroBytes, 10n),
        ).rejects.toThrow(INVALID_RECEIVER);
        expect(await snapshot()).toEqual(before);
      });

      it('should fail _move to it', async () => {
        const before = await snapshot();
        await expect(
          callerCft._move(callerOf(ALICE_ACCOUNT), zeroBytes, 10n),
        ).rejects.toThrow(INVALID_RECEIVER);
        expect(await snapshot()).toEqual(before);
      });

      it('should fail transferFrom to it', async () => {
        await callerCft.approve(callerOf(ALICE_ACCOUNT), BOB_ID, 40n);
        const before = await snapshot();
        await expect(
          callerCft.transferFrom(
            callerOf(BOB_ACCOUNT),
            ALICE_ID,
            zeroBytes,
            10n,
          ),
        ).rejects.toThrow(INVALID_RECEIVER);
        expect(await snapshot()).toEqual(before);
      });

      it('should fail approve of it as spender', async () => {
        const before = await snapshot();
        await expect(
          callerCft.approve(callerOf(ALICE_ACCOUNT), zeroBytes, 10n),
        ).rejects.toThrow(INVALID_SPENDER);
        expect(await snapshot()).toEqual(before);
      });
    });
  },
);
