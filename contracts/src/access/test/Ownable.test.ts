import { beforeEach, describe, expect, it } from 'vitest';
import * as utils from '#test-utils/fixtures/address.js';
import {
  type Caller,
  OwnableSimulator,
} from './simulators/OwnableSimulator.js';

// Helpers
const zeroBytes = utils.zeroUint8Array();

const eitherAccountId = (accountId: Uint8Array) => {
  return {
    is_left: true,
    left: accountId,
    right: { bytes: zeroBytes },
  };
};

const eitherContract = (address: string) => {
  return {
    is_left: false,
    left: zeroBytes,
    right: utils.encodeToAddress(address),
  };
};

const createTestAccountId = (label: string): Uint8Array => {
  const accountId = new Uint8Array(32);
  const encoded = new TextEncoder().encode(label);
  accountId.set(encoded.slice(0, 32));
  return accountId;
};

const callerWith = (
  isLeft: boolean,
  left: Uint8Array,
  right: Uint8Array,
): Caller => ({
  identifier: { is_left: isLeft, left, right: { bytes: right } },
});

// The mock takes the caller as an argument, so a user is an account
// identifier and the caller that carries it. No key is involved.
const makeUser = (label: string) => {
  const accountId = createTestAccountId(label);
  const either = eitherAccountId(accountId);
  const caller: Caller = { identifier: either };
  return { accountId, either, caller };
};

// Users
const OWNER = makeUser('OWNER');
const NEW_OWNER = makeUser('NEW_OWNER');
const UNAUTHORIZED = makeUser('UNAUTHORIZED');

// Contract addresses
const OWNER_CONTRACT = eitherContract('OWNER_CONTRACT');
const RECIPIENT_CONTRACT = eitherContract('RECIPIENT_CONTRACT');

// Zero values
const ZERO_ACCOUNT = eitherAccountId(zeroBytes);
const ZERO_CONTRACT = {
  is_left: false,
  left: zeroBytes,
  right: { bytes: zeroBytes },
};

// Init flags
const isInit = true;
const isBadInit = false;

let ownable: OwnableSimulator;

const zeroTypes = [
  ['contract', ZERO_CONTRACT],
  ['accountId', ZERO_ACCOUNT],
] as const;

// Callers no authenticator produces
const ZERO_CALLER: Caller = { identifier: ZERO_ACCOUNT };
const DIRT = new Uint8Array(32).fill(0xff);

const otherZeroCallers = [
  ['contract-arm zero account', { identifier: ZERO_CONTRACT }],
  ['non-canonical zero account', callerWith(true, zeroBytes, DIRT)],
] as const;

const otherShapeCallers = [
  ['non-canonical owner account', callerWith(true, OWNER.accountId, DIRT)],
  ['contract', callerWith(false, zeroBytes, new Uint8Array(32).fill(4))],
] as const;

const NOT_OWNER = 'Ownable: caller is not the owner';

describe('Ownable', () => {
  describe('before initialized', () => {
    it('should initialize', async () => {
      ownable = await OwnableSimulator.create(OWNER.either, isInit);
      expect(await ownable.owner()).toEqual(OWNER.either);
    });

    it('should fail to initialize when owner is a contract address', async () => {
      await expect(
        OwnableSimulator.create(OWNER_CONTRACT, isInit),
      ).rejects.toThrow('Ownable: unsafe ownership transfer');
    });

    it.each(zeroTypes)(
      'should fail to initialize when owner is zero (%s)',
      async (_, _zero) => {
        await expect(OwnableSimulator.create(_zero, isInit)).rejects.toThrow(
          'Ownable: invalid initial owner',
        );
      },
    );

    type FailingCircuits = [method: keyof OwnableSimulator, args: unknown[]];
    const circuitsToFail: FailingCircuits[] = [
      ['owner', []],
      ['assertOnlyOwner', [OWNER.caller]],
      ['transferOwnership', [OWNER.caller, OWNER.either]],
      ['_unsafeTransferOwnership', [OWNER.caller, OWNER.either]],
      ['renounceOwnership', [OWNER.caller]],
      ['_transferOwnership', [OWNER.either]],
      ['_unsafeUncheckedTransferOwnership', [OWNER.either]],
    ];
    it.each(circuitsToFail)(
      'should fail when calling circuit "%s"',
      async (circuitName, args) => {
        ownable = await OwnableSimulator.create(OWNER.either, isBadInit);
        await expect(
          (ownable[circuitName] as (...args: unknown[]) => Promise<unknown>)(
            ...args,
          ),
        ).rejects.toThrow('Ownable: contract not initialized');
      },
    );

    it('should canonicalize initial owner', async () => {
      const nonCanonical = {
        is_left: true,
        left: OWNER.accountId,
        right: utils.encodeToAddress('JUNK_DATA'),
      };

      ownable = await OwnableSimulator.create(nonCanonical, isInit);

      const stored = await ownable.owner();
      expect(stored.is_left).toBe(true);
      expect(stored.left).toEqual(OWNER.accountId);
      expect(stored.right).toEqual({ bytes: zeroBytes });
    });
  });

  describe('when initialized', () => {
    beforeEach(async () => {
      ownable = await OwnableSimulator.create(OWNER.either, isInit);
    });

    describe('owner', () => {
      it('should return owner', async () => {
        expect(await ownable.owner()).toEqual(OWNER.either);
      });

      it('should return zero when unowned', async () => {
        await ownable._transferOwnership(ZERO_ACCOUNT);
        expect(await ownable.owner()).toEqual(ZERO_ACCOUNT);
      });
    });

    describe('assertOnlyOwner', () => {
      it('should allow owner to call', async () => {
        await ownable.assertOnlyOwner(OWNER.caller);
      });

      it('should fail when called by unauthorized', async () => {
        await expect(
          ownable.assertOnlyOwner(UNAUTHORIZED.caller),
        ).rejects.toThrow('Ownable: caller is not the owner');
      });

      it('should reject all accountId callers when owner is a contract', async () => {
        await ownable._unsafeTransferOwnership(OWNER.caller, OWNER_CONTRACT);

        // Original owner rejected
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: contract address owner authentication is not yet supported',
        );

        // Sample other accounts
        for (const label of ['SAMPLE_1', 'SAMPLE_2', 'SAMPLE_3']) {
          const sampleUser = makeUser(label);
          await expect(
            ownable.assertOnlyOwner(sampleUser.caller),
          ).rejects.toThrow(
            'Ownable: contract address owner authentication is not yet supported',
          );
        }
      });
    });

    describe('transferOwnership', () => {
      it('should transfer ownership', async () => {
        await ownable.transferOwnership(OWNER.caller, NEW_OWNER.either);
        expect(await ownable.owner()).toEqual(NEW_OWNER.either);

        // Original owner can no longer call
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: caller is not the owner',
        );

        // Unauthorized still can't call
        await expect(
          ownable.assertOnlyOwner(UNAUTHORIZED.caller),
        ).rejects.toThrow('Ownable: caller is not the owner');

        // New owner can call
        await ownable.assertOnlyOwner(NEW_OWNER.caller);
      });

      it('should fail when unauthorized transfers ownership', async () => {
        await expect(
          ownable.transferOwnership(UNAUTHORIZED.caller, NEW_OWNER.either),
        ).rejects.toThrow('Ownable: caller is not the owner');
      });

      it('should fail when transferring to a contract address', async () => {
        await expect(
          ownable.transferOwnership(OWNER.caller, RECIPIENT_CONTRACT),
        ).rejects.toThrow('Ownable: unsafe ownership transfer');
      });

      it('should fail when transferring to zero (accountId)', async () => {
        await expect(
          ownable.transferOwnership(OWNER.caller, ZERO_ACCOUNT),
        ).rejects.toThrow('Ownable: invalid new owner');
      });

      it('should fail when transferring to zero (contract)', async () => {
        await expect(
          ownable.transferOwnership(OWNER.caller, ZERO_CONTRACT),
        ).rejects.toThrow('Ownable: unsafe ownership transfer');
      });

      it('should transfer multiple times', async () => {
        await ownable.transferOwnership(OWNER.caller, NEW_OWNER.either);

        await ownable.transferOwnership(NEW_OWNER.caller, OWNER.either);

        await ownable.transferOwnership(OWNER.caller, NEW_OWNER.either);

        expect(await ownable.owner()).toEqual(NEW_OWNER.either);
      });
    });

    describe('_unsafeTransferOwnership', () => {
      it('should transfer ownership to accountId', async () => {
        await ownable._unsafeTransferOwnership(OWNER.caller, NEW_OWNER.either);
        expect(await ownable.owner()).toEqual(NEW_OWNER.either);

        // Original owner rejected
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: caller is not the owner',
        );

        // New owner can call
        await ownable.assertOnlyOwner(NEW_OWNER.caller);
      });

      it('should transfer ownership to contract', async () => {
        await ownable._unsafeTransferOwnership(OWNER.caller, OWNER_CONTRACT);
        expect(await ownable.owner()).toEqual(OWNER_CONTRACT);

        // No one can authenticate, c2c not supported
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: contract address owner authentication is not yet supported',
        );
      });

      it('should fail when unauthorized transfers ownership', async () => {
        await expect(
          ownable._unsafeTransferOwnership(
            UNAUTHORIZED.caller,
            NEW_OWNER.either,
          ),
        ).rejects.toThrow('Ownable: caller is not the owner');
      });

      it('should fail when transferring to zero (accountId)', async () => {
        await expect(
          ownable._unsafeTransferOwnership(OWNER.caller, ZERO_ACCOUNT),
        ).rejects.toThrow('Ownable: invalid new owner');
      });

      it('should fail when transferring to zero (contract)', async () => {
        await expect(
          ownable._unsafeTransferOwnership(OWNER.caller, ZERO_CONTRACT),
        ).rejects.toThrow('Ownable: invalid new owner');
      });

      it('should enforce permissions after transfer (accountId)', async () => {
        await ownable._unsafeTransferOwnership(OWNER.caller, NEW_OWNER.either);

        // Original owner can no longer call
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: caller is not the owner',
        );

        // Unauthorized still can't call
        await expect(
          ownable.assertOnlyOwner(UNAUTHORIZED.caller),
        ).rejects.toThrow('Ownable: caller is not the owner');

        // New owner can call
        await ownable.assertOnlyOwner(NEW_OWNER.caller);
      });

      it('should transfer multiple times', async () => {
        await ownable._unsafeTransferOwnership(OWNER.caller, NEW_OWNER.either);

        await ownable._unsafeTransferOwnership(NEW_OWNER.caller, OWNER.either);

        await ownable._unsafeTransferOwnership(OWNER.caller, OWNER_CONTRACT);

        expect(await ownable.owner()).toEqual(OWNER_CONTRACT);
      });
    });

    describe('renounceOwnership', () => {
      it('should renounce ownership', async () => {
        expect(await ownable.owner()).toEqual(OWNER.either);

        await ownable.renounceOwnership(OWNER.caller);

        expect(await ownable.owner()).toEqual(ZERO_ACCOUNT);

        // Confirm revoked permissions
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: caller is not the owner',
        );
      });

      it('should fail when renouncing from unauthorized', async () => {
        await expect(
          ownable.renounceOwnership(UNAUTHORIZED.caller),
        ).rejects.toThrow('Ownable: caller is not the owner');
      });

      it('should store canonical zero after renouncing', async () => {
        await ownable.renounceOwnership(OWNER.caller);

        const stored = await ownable.owner();
        expect(stored.is_left).toBe(true);
        expect(stored.left).toEqual(zeroBytes);
        expect(stored.right).toEqual({ bytes: zeroBytes });
      });
    });

    describe('_transferOwnership', () => {
      it('should transfer ownership', async () => {
        await ownable._transferOwnership(NEW_OWNER.either);
        expect(await ownable.owner()).toEqual(NEW_OWNER.either);

        // Original owner can no longer call
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: caller is not the owner',
        );

        // Unauthorized still can't call
        await expect(
          ownable.assertOnlyOwner(UNAUTHORIZED.caller),
        ).rejects.toThrow('Ownable: caller is not the owner');

        // New owner can call
        await ownable.assertOnlyOwner(NEW_OWNER.caller);
      });

      it('should fail when transferring to contract address zero', async () => {
        await expect(ownable._transferOwnership(ZERO_CONTRACT)).rejects.toThrow(
          'Ownable: unsafe ownership transfer',
        );
      });

      it('should fail when transferring to non-zero contract address', async () => {
        await expect(
          ownable._transferOwnership(OWNER_CONTRACT),
        ).rejects.toThrow('Ownable: unsafe ownership transfer');
      });

      it('should transfer multiple times', async () => {
        await ownable._transferOwnership(NEW_OWNER.either);

        await ownable._transferOwnership(OWNER.either);

        await ownable._transferOwnership(NEW_OWNER.either);

        expect(await ownable.owner()).toEqual(NEW_OWNER.either);
      });

      it('should allow transfers to zero', async () => {
        await ownable._transferOwnership(ZERO_ACCOUNT);
        expect(await ownable.owner()).toEqual(ZERO_ACCOUNT);

        // No one can authenticate after zeroing
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: caller is not the owner',
        );
      });
    });

    describe('_unsafeUncheckedTransferOwnership', () => {
      it('should transfer ownership to accountId', async () => {
        await ownable._unsafeUncheckedTransferOwnership(NEW_OWNER.either);
        expect(await ownable.owner()).toEqual(NEW_OWNER.either);

        // Original owner rejected
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: caller is not the owner',
        );

        // New owner can call
        await ownable.assertOnlyOwner(NEW_OWNER.caller);
      });

      it('should transfer ownership to contract', async () => {
        await ownable._unsafeUncheckedTransferOwnership(OWNER_CONTRACT);
        expect(await ownable.owner()).toEqual(OWNER_CONTRACT);

        // No one can authenticate, c2c not supported
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: contract address owner authentication is not yet supported',
        );
      });

      it('should enforce permissions after transfer (accountId)', async () => {
        await ownable._unsafeUncheckedTransferOwnership(NEW_OWNER.either);

        // Original owner can no longer call
        await expect(ownable.assertOnlyOwner(OWNER.caller)).rejects.toThrow(
          'Ownable: caller is not the owner',
        );

        // Unauthorized still can't call
        await expect(
          ownable.assertOnlyOwner(UNAUTHORIZED.caller),
        ).rejects.toThrow('Ownable: caller is not the owner');

        // New owner can call
        await ownable.assertOnlyOwner(NEW_OWNER.caller);
      });

      it('should transfer multiple times', async () => {
        await ownable._unsafeUncheckedTransferOwnership(NEW_OWNER.either);

        await ownable._unsafeUncheckedTransferOwnership(OWNER.either);

        await ownable._unsafeUncheckedTransferOwnership(OWNER_CONTRACT);

        expect(await ownable.owner()).toEqual(OWNER_CONTRACT);
      });

      it('should canonicalize accountId (zero out inactive right side)', async () => {
        // Craft a non-canonical Either: is_left=true but right side has data
        const nonCanonical = {
          is_left: true,
          left: NEW_OWNER.accountId,
          right: utils.encodeToAddress('JUNK_DATA'),
        };

        await ownable._unsafeUncheckedTransferOwnership(nonCanonical);

        const stored = await ownable.owner();
        expect(stored.is_left).toBe(true);
        expect(stored.left).toEqual(NEW_OWNER.accountId);
        expect(stored.right).toEqual({ bytes: zeroBytes });
      });

      it('should canonicalize contract address (zero out inactive left side)', async () => {
        // Craft a non-canonical Either: is_left=false but left side has data
        const nonCanonical = {
          is_left: false,
          left: NEW_OWNER.accountId,
          right: utils.encodeToAddress('OWNER_CONTRACT'),
        };

        await ownable._unsafeUncheckedTransferOwnership(nonCanonical);

        const stored = await ownable.owner();
        expect(stored.is_left).toBe(false);
        expect(stored.left).toEqual(zeroBytes);
        expect(stored.right).toEqual(utils.encodeToAddress('OWNER_CONTRACT'));
      });
    });

    describe('when the caller is the zero account', () => {
      describe('before ownership is renounced', () => {
        it('should reject the zero account', async () => {
          await expect(ownable.assertOnlyOwner(ZERO_CALLER)).rejects.toThrow(
            NOT_OWNER,
          );
        });

        it.each(otherZeroCallers)('should reject the %s', async (_, caller) => {
          await expect(ownable.assertOnlyOwner(caller)).rejects.toThrow(
            NOT_OWNER,
          );
        });
      });

      describe('after ownership is renounced', () => {
        beforeEach(async () => {
          await ownable.renounceOwnership(OWNER.caller);
        });

        it('should store the zero account as owner', async () => {
          expect(await ownable.owner()).toEqual(ZERO_CALLER.identifier);
        });

        it('should reject the zero account in assertOnlyOwner', async () => {
          await expect(ownable.assertOnlyOwner(ZERO_CALLER)).rejects.toThrow(
            NOT_OWNER,
          );
        });

        it('should reject the zero account in transferOwnership', async () => {
          await expect(
            ownable.transferOwnership(ZERO_CALLER, NEW_OWNER.either),
          ).rejects.toThrow(NOT_OWNER);
          expect(await ownable.owner()).toEqual(ZERO_CALLER.identifier);
        });

        it('should reject the zero account in _unsafeTransferOwnership', async () => {
          await expect(
            ownable._unsafeTransferOwnership(ZERO_CALLER, NEW_OWNER.either),
          ).rejects.toThrow(NOT_OWNER);
          expect(await ownable.owner()).toEqual(ZERO_CALLER.identifier);
        });

        it('should reject the zero account in renounceOwnership', async () => {
          await expect(ownable.renounceOwnership(ZERO_CALLER)).rejects.toThrow(
            NOT_OWNER,
          );
        });

        it.each(otherZeroCallers)(
          'should reject the %s in assertOnlyOwner',
          async (_, caller) => {
            await expect(ownable.assertOnlyOwner(caller)).rejects.toThrow(
              NOT_OWNER,
            );
          },
        );
      });
    });

    describe('when the caller is in another account shape', () => {
      describe('before ownership is renounced', () => {
        it.each(otherShapeCallers)(
          'should reject the %s in assertOnlyOwner',
          async (_, caller) => {
            await expect(ownable.assertOnlyOwner(caller)).rejects.toThrow(
              NOT_OWNER,
            );
          },
        );

        it.each(otherShapeCallers)(
          'should reject the %s in transferOwnership',
          async (_, caller) => {
            await expect(
              ownable.transferOwnership(caller, NEW_OWNER.either),
            ).rejects.toThrow(NOT_OWNER);
            expect(await ownable.owner()).toEqual(OWNER.either);
          },
        );

        it.each(otherShapeCallers)(
          'should reject the %s in renounceOwnership',
          async (_, caller) => {
            await expect(ownable.renounceOwnership(caller)).rejects.toThrow(
              NOT_OWNER,
            );
            expect(await ownable.owner()).toEqual(OWNER.either);
          },
        );
      });

      describe('after ownership is renounced', () => {
        beforeEach(async () => {
          await ownable.renounceOwnership(OWNER.caller);
        });

        it.each(otherShapeCallers)(
          'should reject the %s in assertOnlyOwner',
          async (_, caller) => {
            await expect(ownable.assertOnlyOwner(caller)).rejects.toThrow(
              NOT_OWNER,
            );
          },
        );
      });
    });
  });
});
