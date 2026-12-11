import { beforeEach, describe, expect, it } from 'vitest';
import { padTag } from '#test-utils/fixtures/elgamal.js';
import {
  type AuthenticatedShieldedAccessControlSimulator,
  actAs,
  deploy,
} from '../fixtures/authenticatedShieldedAccessControl.js';
import {
  makeShieldedUser,
  OTHER_CALLER_SALT,
} from '../fixtures/authentication.js';

/**
 * ShieldedAccessControl takes its caller and the caller's blinding factor as
 * arguments, and its unit suite passes both in.
 * `AuthenticatedShieldedAccessControl` puts the AuthPrfPseudonym
 * authenticator in front of it and reads the blinding from its own witness,
 * the way a deployed contract does. This suite covers what only the
 * composition can show:
 *
 *  - the account commitment a client derives from a key and a blinding is
 *    the one the circuit derives, so the holder of both passes;
 *  - another key, or the right key under another blinding, fails at every
 *    guarded entry point;
 *  - a zero blinding read from the witness is rejected;
 *  - the salt separates instances.
 *
 * ShieldedAccessControl's own branches are covered in
 * `src/access/test/ShieldedAccessControl.test.ts`.
 */

const ADMIN = makeShieldedUser('ADMIN');
const OPERATOR = makeShieldedUser('OPERATOR');
const STRANGER = makeShieldedUser('STRANGER');

const DEFAULT_ADMIN_ROLE = new Uint8Array(32);
const OPERATOR_ROLE = padTag('OPERATOR_ROLE');

const UNAUTHORIZED = 'ShieldedAccessControl: unauthorized account';
const BAD_CONFIRMATION = 'ShieldedAccessControl: bad confirmation';

describe('AuthenticatedShieldedAccessControl', () => {
  let roles: AuthenticatedShieldedAccessControlSimulator;

  // ADMIN deploys and grants OPERATOR its role, so every case starts with one
  // grant made through the authenticator and the blinding witness.
  beforeEach(async () => {
    roles = await deploy(ADMIN.accountCommitment, ADMIN);
    await roles.grantRole(OPERATOR_ROLE, OPERATOR.accountCommitment);
  });

  describe('when the caller holds the admin key and blinding', () => {
    it('should pass assertOnlyRole for the admin role', async () => {
      await roles.assertOnlyRole(DEFAULT_ADMIN_ROLE);
    });

    it('should revoke the role', async () => {
      await roles.revokeRole(OPERATOR_ROLE, OPERATOR.accountCommitment);

      await actAs(roles, OPERATOR);
      expect(await roles.canProveRole(OPERATOR_ROLE)).toBe(false);
    });

    it('should revoke the role by the nullifier its grant stored', async () => {
      const [[roleNullifier]] = [
        ...(await roles.getPublicState())
          .ShieldedAccessControl__grantedRoleNullifiers,
      ].filter(([, role]) => Buffer.from(role).equals(OPERATOR_ROLE));

      await roles.revokeRoleByNullifier(roleNullifier);

      await actAs(roles, OPERATOR);
      expect(await roles.canProveRole(OPERATOR_ROLE)).toBe(false);
    });
  });

  describe('when the caller holds the key and blinding of a granted commitment', () => {
    beforeEach(async () => {
      await actAs(roles, OPERATOR);
    });

    it('should pass assertOnlyRole for its role', async () => {
      await roles.assertOnlyRole(OPERATOR_ROLE);
    });

    it('should return true from canProveRole for its role', async () => {
      expect(await roles.canProveRole(OPERATOR_ROLE)).toBe(true);
    });

    it('should fail assertOnlyRole for a role it was not granted', async () => {
      await expect(roles.assertOnlyRole(DEFAULT_ADMIN_ROLE)).rejects.toThrow(
        UNAUTHORIZED,
      );
    });

    it('should renounce its role with its own commitment as confirmation', async () => {
      await roles.renounceRole(OPERATOR_ROLE, OPERATOR.accountCommitment);
      expect(await roles.canProveRole(OPERATOR_ROLE)).toBe(false);
    });
  });

  describe.each([
    ['another key', STRANGER, STRANGER.blinding],
    ["a holder's key under another blinding", OPERATOR, STRANGER.blinding],
    ["another key under a holder's blinding", STRANGER, OPERATOR.blinding],
  ])('when the caller holds %s', (_, user, blinding) => {
    beforeEach(async () => {
      await actAs(roles, user, blinding);
    });

    it('should fail in assertOnlyRole', async () => {
      await expect(roles.assertOnlyRole(OPERATOR_ROLE)).rejects.toThrow(
        UNAUTHORIZED,
      );
    });

    it('should return false from canProveRole', async () => {
      expect(await roles.canProveRole(OPERATOR_ROLE)).toBe(false);
    });

    it('should fail in grantRole', async () => {
      await expect(
        roles.grantRole(OPERATOR_ROLE, STRANGER.accountCommitment),
      ).rejects.toThrow(UNAUTHORIZED);

      await actAs(roles, STRANGER);
      expect(await roles.canProveRole(OPERATOR_ROLE)).toBe(false);
    });

    it('should fail in revokeRole', async () => {
      await expect(
        roles.revokeRole(OPERATOR_ROLE, OPERATOR.accountCommitment),
      ).rejects.toThrow(UNAUTHORIZED);

      await actAs(roles, OPERATOR);
      expect(await roles.canProveRole(OPERATOR_ROLE)).toBe(true);
    });

    it("should fail in renounceRole with the holder's commitment as confirmation", async () => {
      await expect(
        roles.renounceRole(OPERATOR_ROLE, OPERATOR.accountCommitment),
      ).rejects.toThrow(BAD_CONFIRMATION);

      await actAs(roles, OPERATOR);
      expect(await roles.canProveRole(OPERATOR_ROLE)).toBe(true);
    });
  });

  describe('when the blinding is zero', () => {
    beforeEach(async () => {
      await actAs(roles, OPERATOR, new Uint8Array(32));
    });

    it.each([
      ['assertOnlyRole', () => roles.assertOnlyRole(OPERATOR_ROLE)],
      ['canProveRole', () => roles.canProveRole(OPERATOR_ROLE)],
      [
        'grantRole',
        () => roles.grantRole(OPERATOR_ROLE, STRANGER.accountCommitment),
      ],
      [
        'revokeRole',
        () => roles.revokeRole(OPERATOR_ROLE, OPERATOR.accountCommitment),
      ],
      [
        'renounceRole',
        () => roles.renounceRole(OPERATOR_ROLE, OPERATOR.accountCommitment),
      ],
    ])('should fail in %s', async (_, call) => {
      await expect(call()).rejects.toThrow(
        'ShieldedAccessControl: zero blinding',
      );
    });
  });

  describe('when an instance is deployed under another salt', () => {
    it('should fail for the admin key when the admin commitment was derived under the first salt', async () => {
      const other = await deploy(
        ADMIN.accountCommitment,
        ADMIN,
        OTHER_CALLER_SALT,
      );

      await expect(other.assertOnlyRole(DEFAULT_ADMIN_ROLE)).rejects.toThrow(
        UNAUTHORIZED,
      );
    });

    it('should pass for the admin key when the admin commitment was derived under its own salt', async () => {
      const admin = makeShieldedUser('ADMIN', OTHER_CALLER_SALT);
      const other = await deploy(
        admin.accountCommitment,
        admin,
        OTHER_CALLER_SALT,
      );

      await other.assertOnlyRole(DEFAULT_ADMIN_ROLE);
    });
  });
});
