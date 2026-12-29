import { convertBigintToBytes } from '@midnightntwrk/compact-runtime-v1';
import { beforeEach, describe, expect, it } from 'vitest';
import * as utils from '#test-utils/fixtures/address.js';
import {
  AccessControlSimulator,
  type Caller,
} from './simulators/AccessControlSimulator.js';

// Helpers
const zeroBytes = utils.zeroUint8Array();

const eitherCommitment = (commitment: Uint8Array) => {
  return {
    is_left: true,
    left: commitment,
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

const callerOf = (account: Caller['identifier']): Caller => ({
  identifier: account,
});

// The mock takes the caller as an argument, so a user is an account
// identifier and the caller that carries it. No key is involved.
const makeUser = (label: string) => {
  const accountId = createTestAccountId(label);
  const either = eitherCommitment(accountId);
  const caller = callerOf(either);
  return { accountId, either, caller };
};

// Users
const ADMIN = makeUser('ADMIN');
const CUSTOM_ADMIN = makeUser('CUSTOM_ADMIN');
const OP1 = makeUser('OP1');
const OP2 = makeUser('OP2');
const OP3 = makeUser('OP3');
const UNAUTHORIZED = makeUser('UNAUTHORIZED');

// Contract addresses
const OP1_CONTRACT = eitherContract('CONTRACT_ADDRESS');
const OP2_CONTRACT = eitherContract('OTHER_CONTRACT_ADDRESS');

// Roles
const DEFAULT_ADMIN_ROLE = utils.zeroUint8Array();
const OPERATOR_ROLE_1 = convertBigintToBytes(32, 1n, '');
const OPERATOR_ROLE_2 = convertBigintToBytes(32, 2n, '');
const OPERATOR_ROLE_3 = convertBigintToBytes(32, 3n, '');
const CUSTOM_ADMIN_ROLE = convertBigintToBytes(32, 4n, '');
const UNINITIALIZED_ROLE = convertBigintToBytes(32, 5n, '');

// Lists
const operatorRolesList = [OPERATOR_ROLE_1, OPERATOR_ROLE_2];
const commitmentOperators = [OP1.either, OP2.either, OP3.either];
const allOperators = [...commitmentOperators, OP1_CONTRACT];

// Zero accounts
const zeroKeyAccounts = [
  ['zero account', eitherCommitment(zeroBytes)],
  [
    'non-canonical zero account',
    {
      is_left: true,
      left: zeroBytes,
      right: { bytes: new Uint8Array(32).fill(0xff) },
    },
  ],
] as const;
const zeroAccounts = [
  ...zeroKeyAccounts,
  [
    'contract-arm zero account',
    { is_left: false, left: zeroBytes, right: { bytes: zeroBytes } },
  ],
] as const;

let accessControl: AccessControlSimulator;

const operatorTypes = [
  ['contract', OP1_CONTRACT],
  ['commitment', OP1.either],
] as const;

describe('AccessControl', () => {
  beforeEach(async () => {
    accessControl = await AccessControlSimulator.create();
  });

  describe('hasRole', () => {
    beforeEach(async () => {
      await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either);
    });

    it('should return true when operator has a role', async () => {
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
    });

    it('should return false when unauthorized', async () => {
      expect(
        await accessControl.hasRole(OPERATOR_ROLE_1, UNAUTHORIZED.either),
      ).toBe(false);
    });

    it('should return false when role does not exist', async () => {
      expect(await accessControl.hasRole(UNINITIALIZED_ROLE, OP1.either)).toBe(
        false,
      );
    });

    it('should return true when queried with dirty Either (canonicalization)', async () => {
      const dirtyEither = {
        is_left: true,
        left: OP1.accountId,
        right: { bytes: new Uint8Array(32).fill(0xff) },
      };
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, dirtyEither)).toBe(
        true,
      );
    });

    it('should return false when dirty Either has wrong accountId', async () => {
      const dirtyEither = {
        is_left: true,
        left: UNAUTHORIZED.accountId,
        right: { bytes: new Uint8Array(32).fill(0xff) },
      };
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, dirtyEither)).toBe(
        false,
      );
    });

    it('should match hasRole with dirty left side on contract address', async () => {
      await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);

      const dirtyContract = {
        is_left: false,
        left: new Uint8Array(32).fill(0xff),
        right: OP1_CONTRACT.right,
      };
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, dirtyContract)).toBe(
        true,
      );
    });
  });

  describe('assertOnlyRole', () => {
    beforeEach(async () => {
      await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either);
    });

    it('should allow operator with role to call', async () => {
      await accessControl.assertOnlyRole(OP1.caller, OPERATOR_ROLE_1);
    });

    it('should fail if caller is unauthorized', async () => {
      await expect(
        accessControl.assertOnlyRole(UNAUTHORIZED.caller, OPERATOR_ROLE_1),
      ).rejects.toThrow('AccessControl: unauthorized account');
    });

    it('should fail when contract address matches accountId bytes but is right variant', async () => {
      // Grant role to a contract address whose bytes match ADMIN's accountId
      const contractWithSameBytes = {
        is_left: false,
        left: zeroBytes,
        right: { bytes: ADMIN.accountId },
      };

      await accessControl._unsafeGrantRole(
        OPERATOR_ROLE_1,
        contractWithSameBytes,
      );
      expect(
        await accessControl.hasRole(OPERATOR_ROLE_1, contractWithSameBytes),
      ).toBe(true);

      // ADMIN's account is the left variant of the same bytes, a different
      // Either variant than the one the role was granted to
      await expect(
        accessControl.assertOnlyRole(ADMIN.caller, OPERATOR_ROLE_1),
      ).rejects.toThrow('AccessControl: unauthorized account');
    });
  });

  describe('_checkRole', () => {
    beforeEach(async () => {
      await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either);
      await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);
    });

    it('should not fail if user has role', async () => {
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );

      await accessControl._checkRole(OPERATOR_ROLE_1, OP1.either);
    });

    it('should not fail if contract has role', async () => {
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1_CONTRACT)).toBe(
        true,
      );

      await accessControl._checkRole(OPERATOR_ROLE_1, OP1_CONTRACT);
    });

    it('should fail if operator is unauthorized', async () => {
      await expect(
        accessControl._checkRole(OPERATOR_ROLE_1, UNAUTHORIZED.either),
      ).rejects.toThrow('AccessControl: unauthorized account');
    });
  });

  describe('DEFAULT_ADMIN_ROLE', () => {
    it('should return zero bytes', async () => {
      expect(await accessControl.DEFAULT_ADMIN_ROLE()).toEqual(
        DEFAULT_ADMIN_ROLE,
      );
    });
  });

  describe('getRoleAdmin', () => {
    it('should return default admin role if admin role not set', async () => {
      expect(await accessControl.getRoleAdmin(OPERATOR_ROLE_1)).toEqual(
        DEFAULT_ADMIN_ROLE,
      );
    });

    it('should return custom admin role if set', async () => {
      await accessControl._setRoleAdmin(OPERATOR_ROLE_1, CUSTOM_ADMIN_ROLE);
      expect(await accessControl.getRoleAdmin(OPERATOR_ROLE_1)).toEqual(
        CUSTOM_ADMIN_ROLE,
      );
    });
  });

  describe('grantRole', () => {
    beforeEach(async () => {
      await accessControl._grantRole(DEFAULT_ADMIN_ROLE, ADMIN.either);
    });

    it('admin should grant role', async () => {
      await accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
    });

    it('admin should grant multiple roles', async () => {
      for (let i = 0; i < operatorRolesList.length; i++) {
        for (let j = 0; j < commitmentOperators.length; j++) {
          await accessControl.grantRole(
            ADMIN.caller,
            operatorRolesList[i],
            commitmentOperators[j],
          );
          expect(
            await accessControl.hasRole(
              operatorRolesList[i],
              commitmentOperators[j],
            ),
          ).toBe(true);
        }
      }
    });

    it('should fail if unauthorized grants role', async () => {
      await expect(
        accessControl.grantRole(
          UNAUTHORIZED.caller,
          OPERATOR_ROLE_1,
          OP1.either,
        ),
      ).rejects.toThrow('AccessControl: unauthorized account');
    });

    it('should fail if operator grants role', async () => {
      await accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either);

      await expect(
        accessControl.grantRole(OP1.caller, OPERATOR_ROLE_1, OP2.either),
      ).rejects.toThrow('AccessControl: unauthorized account');
    });

    it('should fail if admin grants role to ContractAddress', async () => {
      await expect(
        accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, OP1_CONTRACT),
      ).rejects.toThrow('AccessControl: unsafe role approval');
    });

    it('admin should not be able to grant after self-revocation', async () => {
      await accessControl.revokeRole(
        ADMIN.caller,
        DEFAULT_ADMIN_ROLE,
        ADMIN.either,
      );

      await expect(
        accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either),
      ).rejects.toThrow('AccessControl: unauthorized account');
    });

    it('admin should not be able to grant after renouncing role', async () => {
      await accessControl.renounceRole(
        ADMIN.caller,
        DEFAULT_ADMIN_ROLE,
        ADMIN.either,
      );

      await expect(
        accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either),
      ).rejects.toThrow('AccessControl: unauthorized account');
    });

    it('admin authority should not be transitive across role hierarchies', async () => {
      await accessControl._setRoleAdmin(OPERATOR_ROLE_2, OPERATOR_ROLE_1);
      await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either);

      // ADMIN holds DEFAULT_ADMIN_ROLE but not OPERATOR_ROLE_1
      await expect(
        accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_2, OP2.either),
      ).rejects.toThrow('AccessControl: unauthorized account');

      // OP1 holds OPERATOR_ROLE_1 which is admin of OPERATOR_ROLE_2
      await accessControl.grantRole(OP1.caller, OPERATOR_ROLE_2, OP2.either);
    });

    it('admin should re-grant a role after revoking it', async () => {
      await accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );

      await accessControl.revokeRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        false,
      );

      await accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
    });

    it('should be idempotent when granting an already-held role', async () => {
      await accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );

      // Second grant should not throw or corrupt state
      await accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );

      // Revoke should still work normally after double-grant
      await accessControl.revokeRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        false,
      );
    });

    it.each(zeroKeyAccounts)(
      'should fail if admin grants role to the %s',
      async (_, account) => {
        await expect(
          accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, account),
        ).rejects.toThrow('AccessControl: invalid account');
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, account)).toBe(
          false,
        );
      },
    );
  });

  describe('revokeRole', () => {
    beforeEach(async () => {
      await accessControl._grantRole(DEFAULT_ADMIN_ROLE, ADMIN.either);
      await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either);
      await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);
    });

    describe.each(operatorTypes)(
      'when the operator is a %s',
      (_operatorType, _operator) => {
        it('admin should revoke role', async () => {
          await accessControl.revokeRole(
            ADMIN.caller,
            OPERATOR_ROLE_1,
            _operator,
          );
          expect(await accessControl.hasRole(OPERATOR_ROLE_1, _operator)).toBe(
            false,
          );
        });
      },
    );

    it('should fail if unauthorized revokes role', async () => {
      await expect(
        accessControl.revokeRole(
          UNAUTHORIZED.caller,
          OPERATOR_ROLE_1,
          OP1.either,
        ),
      ).rejects.toThrow('AccessControl: unauthorized account');
    });

    it('should fail if operator revokes role', async () => {
      await expect(
        accessControl.revokeRole(OP1.caller, OPERATOR_ROLE_1, OP2.either),
      ).rejects.toThrow('AccessControl: unauthorized account');
    });

    it('admin should revoke multiple roles', async () => {
      for (let i = 0; i < operatorRolesList.length; i++) {
        for (let j = 0; j < allOperators.length; j++) {
          await accessControl._unsafeGrantRole(
            operatorRolesList[i],
            allOperators[j],
          );
          await accessControl.revokeRole(
            ADMIN.caller,
            operatorRolesList[i],
            allOperators[j],
          );
          expect(
            await accessControl.hasRole(operatorRolesList[i], allOperators[j]),
          ).toBe(false);
        }
      }
    });

    it('should not corrupt state when revoking a never-granted role', async () => {
      // Revoke a role that was never granted to OP2
      await accessControl.revokeRole(ADMIN.caller, OPERATOR_ROLE_2, OP2.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_2, OP2.either)).toBe(
        false,
      );

      // Subsequent grant should still work
      await accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_2, OP2.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_2, OP2.either)).toBe(
        true,
      );
    });
  });

  describe('renounceRole', () => {
    beforeEach(async () => {
      await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either);
    });

    it('should allow operator to renounce own role', async () => {
      await accessControl.renounceRole(OP1.caller, OPERATOR_ROLE_1, OP1.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        false,
      );
    });

    it('rejects a key caller that confirms with a contract address', async () => {
      await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);

      await expect(
        accessControl.renounceRole(ADMIN.caller, OPERATOR_ROLE_1, OP1_CONTRACT),
      ).rejects.toThrow('AccessControl: bad confirmation');
    });

    it('should fail when unauthorized renounces role', async () => {
      await expect(
        accessControl.renounceRole(
          UNAUTHORIZED.caller,
          OPERATOR_ROLE_1,
          OP1.either,
        ),
      ).rejects.toThrow('AccessControl: bad confirmation');
    });

    it('should not fail when renouncing a role not held', async () => {
      // Confirm role not already held
      expect(await accessControl.hasRole(OPERATOR_ROLE_3, OP1.either)).toBe(
        false,
      );

      await accessControl.renounceRole(OP1.caller, OPERATOR_ROLE_3, OP1.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_3, OP1.either)).toBe(
        false,
      );
    });
  });

  describe('_setRoleAdmin', () => {
    beforeEach(async () => {
      await accessControl._setRoleAdmin(OPERATOR_ROLE_1, CUSTOM_ADMIN_ROLE);
    });

    it('should set role admin', async () => {
      expect(await accessControl.getRoleAdmin(OPERATOR_ROLE_1)).toEqual(
        CUSTOM_ADMIN_ROLE,
      );
    });

    it('should set multiple role admins', async () => {
      await accessControl._setRoleAdmin(OPERATOR_ROLE_2, CUSTOM_ADMIN_ROLE);
      await accessControl._setRoleAdmin(OPERATOR_ROLE_3, CUSTOM_ADMIN_ROLE);

      expect(await accessControl.getRoleAdmin(OPERATOR_ROLE_1)).toEqual(
        CUSTOM_ADMIN_ROLE,
      );
      expect(await accessControl.getRoleAdmin(OPERATOR_ROLE_2)).toEqual(
        CUSTOM_ADMIN_ROLE,
      );
      expect(await accessControl.getRoleAdmin(OPERATOR_ROLE_3)).toEqual(
        CUSTOM_ADMIN_ROLE,
      );
    });

    it('should authorize new admin to grant / revoke roles', async () => {
      await accessControl._grantRole(CUSTOM_ADMIN_ROLE, CUSTOM_ADMIN.either);
      await accessControl._setRoleAdmin(OPERATOR_ROLE_1, CUSTOM_ADMIN_ROLE);

      // Grant role and check it's been granted
      await accessControl.grantRole(
        CUSTOM_ADMIN.caller,
        OPERATOR_ROLE_1,
        OP1.either,
      );
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );

      // Revoke role and check it's been revoked
      await accessControl.revokeRole(
        CUSTOM_ADMIN.caller,
        OPERATOR_ROLE_1,
        OP1.either,
      );
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        false,
      );
    });

    it('should disallow previous admin from granting / revoking roles', async () => {
      await accessControl._grantRole(DEFAULT_ADMIN_ROLE, ADMIN.either);
      await accessControl._grantRole(CUSTOM_ADMIN_ROLE, CUSTOM_ADMIN.either);
      await accessControl._setRoleAdmin(OPERATOR_ROLE_1, CUSTOM_ADMIN_ROLE);

      await expect(
        accessControl.grantRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either),
      ).rejects.toThrow('AccessControl: unauthorized account');

      await expect(
        accessControl.revokeRole(ADMIN.caller, OPERATOR_ROLE_1, OP1.either),
      ).rejects.toThrow('AccessControl: unauthorized account');
    });

    it('should allow overwriting admin role and transfer authority', async () => {
      const NEW_ADMIN_ROLE = convertBigintToBytes(32, 99n, '');
      const NEW_ADMIN = makeUser('NEW_ADMIN');

      await accessControl._grantRole(CUSTOM_ADMIN_ROLE, CUSTOM_ADMIN.either);
      await accessControl._grantRole(NEW_ADMIN_ROLE, NEW_ADMIN.either);
      await accessControl._setRoleAdmin(OPERATOR_ROLE_1, CUSTOM_ADMIN_ROLE);

      // CUSTOM_ADMIN can grant
      await accessControl.grantRole(
        CUSTOM_ADMIN.caller,
        OPERATOR_ROLE_1,
        OP1.either,
      );

      // Overwrite admin role
      await accessControl._setRoleAdmin(OPERATOR_ROLE_1, NEW_ADMIN_ROLE);

      // CUSTOM_ADMIN should lose authority
      await expect(
        accessControl.grantRole(
          CUSTOM_ADMIN.caller,
          OPERATOR_ROLE_1,
          OP2.either,
        ),
      ).rejects.toThrow('AccessControl: unauthorized account');

      // NEW_ADMIN should gain authority
      await accessControl.grantRole(
        NEW_ADMIN.caller,
        OPERATOR_ROLE_1,
        OP2.either,
      );
    });
  });

  describe('_grantRole', () => {
    it('should grant role', async () => {
      expect(await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
    });

    it('should return false if hasRole already', async () => {
      expect(await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );

      expect(await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        false,
      );
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
    });

    it('should fail to grant role to a ContractAddress', async () => {
      await expect(
        accessControl._grantRole(OPERATOR_ROLE_1, OP1_CONTRACT),
      ).rejects.toThrow('AccessControl: unsafe role approval');
    });

    it('should grant multiple roles', async () => {
      for (let i = 0; i < operatorRolesList.length; i++) {
        for (let j = 0; j < commitmentOperators.length; j++) {
          await accessControl._grantRole(
            operatorRolesList[i],
            commitmentOperators[j],
          );
          expect(
            await accessControl.hasRole(
              operatorRolesList[i],
              commitmentOperators[j],
            ),
          ).toBe(true);
        }
      }
    });

    it('should allow regranting a revoked role', async () => {
      await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either);
      await accessControl._revokeRole(OPERATOR_ROLE_1, OP1.either);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        false,
      );

      expect(await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
    });

    it.each(zeroKeyAccounts)(
      'should fail to grant role to the %s',
      async (_, account) => {
        await expect(
          accessControl._grantRole(OPERATOR_ROLE_1, account),
        ).rejects.toThrow('AccessControl: invalid account');
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, account)).toBe(
          false,
        );
      },
    );
  });

  describe('_unsafeGrantRole', () => {
    it('should grant role', async () => {
      expect(
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1.either),
      ).toBe(true);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
    });

    it('should return false if hasRole already', async () => {
      expect(
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1.either),
      ).toBe(true);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );

      expect(
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1.either),
      ).toBe(false);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        true,
      );
    });

    it('should grant role to a ContractAddress', async () => {
      expect(
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT),
      ).toBe(true);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1_CONTRACT)).toBe(
        true,
      );
    });

    it('should grant multiple roles', async () => {
      for (let i = 0; i < operatorRolesList.length; i++) {
        for (let j = 0; j < allOperators.length; j++) {
          expect(
            await accessControl._unsafeGrantRole(
              operatorRolesList[i],
              allOperators[j],
            ),
          ).toBe(true);
          expect(
            await accessControl.hasRole(operatorRolesList[i], allOperators[j]),
          ).toBe(true);
        }
      }
    });

    it('should match on subsequent hasRole with clean Either after dirty grant', async () => {
      const dirtyEither = {
        is_left: true,
        left: OP2.accountId,
        right: { bytes: new Uint8Array(32).fill(0xff) },
      };
      await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, dirtyEither);

      // Clean Either should find the role
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP2.either)).toBe(
        true,
      );
    });

    it('should match on subsequent hasRole with dirty Either after clean grant', async () => {
      await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP2.either);

      const dirtyEither = {
        is_left: true,
        left: OP2.accountId,
        right: { bytes: new Uint8Array(32).fill(0xff) },
      };
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, dirtyEither)).toBe(
        true,
      );
    });

    it('should return false for duplicate grant with dirty Either', async () => {
      // Init granted role
      await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1.either);

      const dirtyEither = {
        is_left: true,
        left: OP1.accountId,
        right: { bytes: new Uint8Array(32).fill(0xff) },
      };

      // Dirty Either should still detect the existing grant
      expect(
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, dirtyEither),
      ).toBe(false);
    });

    it.each(zeroAccounts)(
      'should fail to grant role to the %s',
      async (_, account) => {
        await expect(
          accessControl._unsafeGrantRole(OPERATOR_ROLE_1, account),
        ).rejects.toThrow('AccessControl: invalid account');
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, account)).toBe(
          false,
        );
      },
    );
  });

  describe('_revokeRole', () => {
    describe.each(operatorTypes)(
      'when the operator is a %s',
      (_, _operator) => {
        it('should revoke role', async () => {
          await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, _operator);
          expect(
            await accessControl._revokeRole(OPERATOR_ROLE_1, _operator),
          ).toBe(true);
          expect(await accessControl.hasRole(OPERATOR_ROLE_1, _operator)).toBe(
            false,
          );
        });
      },
    );

    it('should return false if account does not have role', async () => {
      expect(await accessControl._revokeRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        false,
      );
    });

    it('should revoke multiple roles', async () => {
      for (let i = 0; i < operatorRolesList.length; i++) {
        for (let j = 0; j < allOperators.length; j++) {
          await accessControl._unsafeGrantRole(
            operatorRolesList[i],
            allOperators[j],
          );
          expect(
            await accessControl._revokeRole(
              operatorRolesList[i],
              allOperators[j],
            ),
          ).toBe(true);
          expect(
            await accessControl.hasRole(operatorRolesList[i], allOperators[j]),
          ).toBe(false);
        }
      }
    });

    it('should revoke with dirty Either after clean grant', async () => {
      await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1.either);

      const dirtyEither = {
        is_left: true,
        left: OP1.accountId,
        right: { bytes: new Uint8Array(32).fill(0xff) },
      };

      expect(
        await accessControl._revokeRole(OPERATOR_ROLE_1, dirtyEither),
      ).toBe(true);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
        false,
      );
    });

    it('should return false when revoking ungranted role with dirty Either', async () => {
      const dirtyEither = {
        is_left: true,
        left: OP2.accountId,
        right: { bytes: new Uint8Array(32).fill(0xff) },
      };
      expect(
        await accessControl._revokeRole(OPERATOR_ROLE_1, dirtyEither),
      ).toBe(false);
    });

    it('should revoke with dirty left side on contract address', async () => {
      await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);

      const dirtyContract = {
        is_left: false,
        left: new Uint8Array(32).fill(0xff),
        right: OP1_CONTRACT.right,
      };
      expect(
        await accessControl._revokeRole(OPERATOR_ROLE_1, dirtyContract),
      ).toBe(true);
      expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1_CONTRACT)).toBe(
        false,
      );
    });
  });

  // Callers no authenticator produces: the zero account, a non-canonical
  // account and a contract.
  describe('abnormal callers', () => {
    const DIRT = new Uint8Array(32).fill(0xff);

    const keyAccount = (key: Uint8Array, right: Uint8Array = zeroBytes) => ({
      is_left: true,
      left: key,
      right: { bytes: right },
    });

    // Each role with the account `grantRoles` grants it to.
    const roles = [
      ['DEFAULT_ADMIN_ROLE', DEFAULT_ADMIN_ROLE, ADMIN.either],
      ['an operator role', OPERATOR_ROLE_1, OP1.either],
    ] as const;

    const UNAUTHORIZED_ERROR = 'AccessControl: unauthorized account';

    const grantRoles = async () => {
      await accessControl._grantRole(DEFAULT_ADMIN_ROLE, ADMIN.either);
      await accessControl._grantRole(OPERATOR_ROLE_1, OP1.either);
    };

    const setups = [
      ['no role is granted', async () => {}],
      ['other accounts hold roles', grantRoles],
    ] as const;

    describe.each(zeroAccounts)('when the caller is the %s', (_, account) => {
      const caller = callerOf(account);

      describe.each(setups)('and %s', (_, setup) => {
        beforeEach(setup);

        it.each(roles)(
          'should reject it in assertOnlyRole for %s',
          async (_, roleId) => {
            await expect(
              accessControl.assertOnlyRole(caller, roleId),
            ).rejects.toThrow(UNAUTHORIZED_ERROR);
          },
        );

        it.each(roles)(
          'should reject it in grantRole for %s',
          async (_, roleId) => {
            await expect(
              accessControl.grantRole(caller, roleId, OP2.either),
            ).rejects.toThrow(UNAUTHORIZED_ERROR);
            expect(await accessControl.hasRole(roleId, OP2.either)).toBe(false);
          },
        );

        it.each(roles)(
          'should reject it in revokeRole for %s',
          async (_, roleId, holder) => {
            const held = await accessControl.hasRole(roleId, holder);
            await expect(
              accessControl.revokeRole(caller, roleId, holder),
            ).rejects.toThrow(UNAUTHORIZED_ERROR);
            expect(await accessControl.hasRole(roleId, holder)).toBe(held);
          },
        );

        it.each(roles)(
          'should change nothing in renounceRole for %s',
          async (_, roleId, holder) => {
            const held = await accessControl.hasRole(roleId, holder);
            await accessControl.renounceRole(caller, roleId, account);
            expect(await accessControl.hasRole(roleId, holder)).toBe(held);
            expect(await accessControl.hasRole(roleId, account)).toBe(false);
          },
        );
      });
    });

    describe('when the caller account is not canonical', () => {
      const operator = callerOf(keyAccount(OP1.accountId, DIRT));

      beforeEach(grantRoles);

      it('should pass assertOnlyRole as its active arm', async () => {
        await accessControl.assertOnlyRole(operator, OPERATOR_ROLE_1);
      });

      it('should pass grantRole as its active arm', async () => {
        await accessControl.grantRole(
          callerOf(keyAccount(ADMIN.accountId, DIRT)),
          OPERATOR_ROLE_1,
          OP2.either,
        );
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP2.either)).toBe(
          true,
        );
      });

      it('should reject renounceRole with the canonical account as confirmation', async () => {
        await expect(
          accessControl.renounceRole(operator, OPERATOR_ROLE_1, OP1.either),
        ).rejects.toThrow('AccessControl: bad confirmation');
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
          true,
        );
      });

      it('should revoke the canonical account in renounceRole with its own account as confirmation', async () => {
        await accessControl.renounceRole(
          operator,
          OPERATOR_ROLE_1,
          operator.identifier,
        );
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
          false,
        );
      });
    });

    describe('when the caller is a contract', () => {
      const contract = callerOf(OP1_CONTRACT);

      beforeEach(grantRoles);

      it('should reject it in assertOnlyRole before a grant', async () => {
        await expect(
          accessControl.assertOnlyRole(contract, OPERATOR_ROLE_1),
        ).rejects.toThrow(UNAUTHORIZED_ERROR);
      });

      it('should pass assertOnlyRole for a role granted through _unsafeGrantRole', async () => {
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);
        await accessControl.assertOnlyRole(contract, OPERATOR_ROLE_1);
      });

      it('passes assertOnlyRole as its contract arm when its key arm is not zero', async () => {
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);

        await accessControl.assertOnlyRole(
          callerOf({ ...OP1_CONTRACT, left: OP1.accountId }),
          OPERATOR_ROLE_1,
        );
        await expect(
          accessControl.assertOnlyRole(
            callerOf({ ...OP2_CONTRACT, left: OP1.accountId }),
            OPERATOR_ROLE_1,
          ),
        ).rejects.toThrow(UNAUTHORIZED_ERROR);
      });

      it('should reject it in assertOnlyRole for a role it was not granted', async () => {
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);
        await expect(
          accessControl.assertOnlyRole(contract, DEFAULT_ADMIN_ROLE),
        ).rejects.toThrow(UNAUTHORIZED_ERROR);
      });

      it('grants a role to a key and revokes it as a contract admin', async () => {
        await accessControl._unsafeGrantRole(DEFAULT_ADMIN_ROLE, OP1_CONTRACT);

        await accessControl.grantRole(contract, OPERATOR_ROLE_1, OP2.either);
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP2.either)).toBe(
          true,
        );

        await accessControl.revokeRole(contract, OPERATOR_ROLE_1, OP2.either);
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP2.either)).toBe(
          false,
        );
      });

      it('rejects a contract recipient in grantRole when a contract admin calls', async () => {
        await accessControl._unsafeGrantRole(DEFAULT_ADMIN_ROLE, OP1_CONTRACT);

        await expect(
          accessControl.grantRole(contract, OPERATOR_ROLE_1, OP2_CONTRACT),
        ).rejects.toThrow('AccessControl: unsafe role approval');
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP2_CONTRACT)).toBe(
          false,
        );
      });

      it('renounces its own role with its own address as confirmation', async () => {
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);

        await accessControl.renounceRole(
          contract,
          OPERATOR_ROLE_1,
          OP1_CONTRACT,
        );
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1_CONTRACT)).toBe(
          false,
        );
      });

      it.each([
        ['another contract', OP2_CONTRACT],
        ['a key', OP1.either],
      ])(
        'rejects renounceRole with %s as confirmation',
        async (_, confirmation) => {
          await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);

          await expect(
            accessControl.renounceRole(contract, OPERATOR_ROLE_1, confirmation),
          ).rejects.toThrow('AccessControl: bad confirmation');
          expect(
            await accessControl.hasRole(OPERATOR_ROLE_1, OP1_CONTRACT),
          ).toBe(true);
        },
      );

      it('rejects a contract that holds the role but not its admin role in grantRole', async () => {
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);

        await expect(
          accessControl.grantRole(contract, OPERATOR_ROLE_1, OP2.either),
        ).rejects.toThrow(UNAUTHORIZED_ERROR);
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP2.either)).toBe(
          false,
        );
      });

      it('rejects a contract that holds the role but not its admin role in revokeRole', async () => {
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);

        await expect(
          accessControl.revokeRole(contract, OPERATOR_ROLE_1, OP1.either),
        ).rejects.toThrow(UNAUTHORIZED_ERROR);
        expect(await accessControl.hasRole(OPERATOR_ROLE_1, OP1.either)).toBe(
          true,
        );
      });

      it('rejects a contract at the bytes of the key that holds the role', async () => {
        const twin = {
          is_left: false,
          left: zeroBytes,
          right: { bytes: OP1.accountId },
        };
        await accessControl.assertOnlyRole(OP1.caller, OPERATOR_ROLE_1);

        await expect(
          accessControl.assertOnlyRole(callerOf(twin), OPERATOR_ROLE_1),
        ).rejects.toThrow(UNAUTHORIZED_ERROR);
      });

      it('rejects a key at the bytes of the contract that holds the role', async () => {
        const twin = eitherCommitment(OP1_CONTRACT.right.bytes);
        await accessControl._unsafeGrantRole(OPERATOR_ROLE_1, OP1_CONTRACT);
        await accessControl.assertOnlyRole(contract, OPERATOR_ROLE_1);

        await expect(
          accessControl.assertOnlyRole(callerOf(twin), OPERATOR_ROLE_1),
        ).rejects.toThrow(UNAUTHORIZED_ERROR);
      });
    });
  });
});
