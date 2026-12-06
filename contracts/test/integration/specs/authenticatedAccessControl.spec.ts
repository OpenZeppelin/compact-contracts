import { beforeEach, describe, expect, it } from 'vitest';
import { padTag } from '#test-utils/fixtures/elgamal.js';
import {
  type AuthenticatedAccessControlSimulator,
  actAs,
  deploy,
} from '../fixtures/authenticatedAccessControl.js';
import {
  deriveIdentifier,
  makeUser,
  OTHER_CALLER_SALT,
} from '../fixtures/authentication.js';

/**
 * AccessControl takes its caller as an argument, and its unit suite passes
 * one in. `AuthenticatedAccessControl` puts the AuthPrfPseudonym
 * authenticator in front of it, the way a deployed contract does. This suite
 * covers what only the composition can show:
 *
 *  - the identifier a client derives from a key is the one the circuit
 *    derives, so the key behind a granted account passes;
 *  - another key fails at every guarded entry point;
 *  - the salt separates instances.
 *
 * AccessControl's own branches are covered in
 * `src/access/test/AccessControl.test.ts`.
 */

const ADMIN = makeUser('ADMIN');
const OPERATOR = makeUser('OPERATOR');
const STRANGER = makeUser('STRANGER');

const DEFAULT_ADMIN_ROLE = new Uint8Array(32);
const OPERATOR_ROLE = padTag('OPERATOR_ROLE');

const UNAUTHORIZED = 'AccessControl: unauthorized account';

describe('AuthenticatedAccessControl', () => {
  let accessControl: AuthenticatedAccessControlSimulator;

  // ADMIN deploys and grants OPERATOR its role, so every case starts with one
  // grant made through the authenticator.
  beforeEach(async () => {
    accessControl = await deploy(ADMIN.identifier, ADMIN);
    await accessControl.grantRole(OPERATOR_ROLE, OPERATOR.identifier);
  });

  describe('when the caller holds the admin key', () => {
    it('should pass assertOnlyRole for the admin role', async () => {
      await accessControl.assertOnlyRole(DEFAULT_ADMIN_ROLE);
    });

    it('should have granted the role', async () => {
      expect(
        await accessControl.hasRole(OPERATOR_ROLE, OPERATOR.identifier),
      ).toBe(true);
    });

    it('should revoke the role', async () => {
      await accessControl.revokeRole(OPERATOR_ROLE, OPERATOR.identifier);
      expect(
        await accessControl.hasRole(OPERATOR_ROLE, OPERATOR.identifier),
      ).toBe(false);
    });
  });

  describe('when the caller holds the key of a granted account', () => {
    beforeEach(async () => {
      await actAs(accessControl, OPERATOR);
    });

    it('should pass assertOnlyRole for its role', async () => {
      await accessControl.assertOnlyRole(OPERATOR_ROLE);
    });

    it('should fail assertOnlyRole for a role it was not granted', async () => {
      await expect(
        accessControl.assertOnlyRole(DEFAULT_ADMIN_ROLE),
      ).rejects.toThrow(UNAUTHORIZED);
    });

    it('should renounce its role with its own identifier as confirmation', async () => {
      await accessControl.renounceRole(OPERATOR_ROLE, OPERATOR.identifier);
      expect(
        await accessControl.hasRole(OPERATOR_ROLE, OPERATOR.identifier),
      ).toBe(false);
    });
  });

  describe('when the caller holds another key', () => {
    beforeEach(async () => {
      await actAs(accessControl, STRANGER);
    });

    it('should fail in assertOnlyRole', async () => {
      await expect(accessControl.assertOnlyRole(OPERATOR_ROLE)).rejects.toThrow(
        UNAUTHORIZED,
      );
    });

    it('should fail in grantRole', async () => {
      await expect(
        accessControl.grantRole(OPERATOR_ROLE, STRANGER.identifier),
      ).rejects.toThrow(UNAUTHORIZED);
      expect(
        await accessControl.hasRole(OPERATOR_ROLE, STRANGER.identifier),
      ).toBe(false);
    });

    it('should fail in revokeRole', async () => {
      await expect(
        accessControl.revokeRole(OPERATOR_ROLE, OPERATOR.identifier),
      ).rejects.toThrow(UNAUTHORIZED);
      expect(
        await accessControl.hasRole(OPERATOR_ROLE, OPERATOR.identifier),
      ).toBe(true);
    });

    it("should fail in renounceRole with a holder's identifier as confirmation", async () => {
      await expect(
        accessControl.renounceRole(OPERATOR_ROLE, OPERATOR.identifier),
      ).rejects.toThrow('AccessControl: bad confirmation');
      expect(
        await accessControl.hasRole(OPERATOR_ROLE, OPERATOR.identifier),
      ).toBe(true);
    });
  });

  describe('when an instance is deployed under another salt', () => {
    it('should fail for the admin key when the admin was derived under the first salt', async () => {
      const other = await deploy(ADMIN.identifier, ADMIN, OTHER_CALLER_SALT);

      await expect(other.assertOnlyRole(DEFAULT_ADMIN_ROLE)).rejects.toThrow(
        UNAUTHORIZED,
      );
    });

    it('should pass for the admin key when the admin was derived under its own salt', async () => {
      const other = await deploy(
        deriveIdentifier(ADMIN.secretKey, OTHER_CALLER_SALT),
        ADMIN,
        OTHER_CALLER_SALT,
      );

      await other.assertOnlyRole(DEFAULT_ADMIN_ROLE);
    });
  });
});
