import { beforeEach, describe, expect, it } from 'vitest';
import {
  type AuthenticatedOwnableSimulator,
  actAs,
  deploy,
} from '../fixtures/authenticatedOwnable.js';
import {
  deriveIdentifier,
  makeUser,
  OTHER_CALLER_SALT,
} from '../fixtures/authentication.js';

/**
 * Ownable takes its caller as an argument, and its unit suite passes one in.
 * `AuthenticatedOwnable` puts the AuthPrfPseudonym authenticator in front of
 * it, the way a deployed contract does. This suite covers what only the
 * composition can show:
 *
 *  - the identifier a client derives from a key is the one the circuit
 *    derives, so the owner's key passes;
 *  - another key fails at every guarded entry point;
 *  - the salt separates instances.
 *
 * Ownable's own branches are covered in `src/access/test/Ownable.test.ts`.
 */

const OWNER = makeUser('OWNER');
const NEW_OWNER = makeUser('NEW_OWNER');
const STRANGER = makeUser('STRANGER');

const ZERO_ACCOUNT = {
  is_left: true,
  left: new Uint8Array(32),
  right: { bytes: new Uint8Array(32) },
};

const NOT_OWNER = 'Ownable: caller is not the owner';

describe('AuthenticatedOwnable', () => {
  let ownable: AuthenticatedOwnableSimulator;

  beforeEach(async () => {
    ownable = await deploy(OWNER.identifier, OWNER);
  });

  describe('when the caller holds the owner key', () => {
    it('should pass assertOnlyOwner', async () => {
      await ownable.assertOnlyOwner();
    });

    it('should transfer ownership', async () => {
      await ownable.transferOwnership(NEW_OWNER.identifier);
      expect(await ownable.owner()).toEqual(NEW_OWNER.identifier);
    });

    it('should transfer ownership through _unsafeTransferOwnership', async () => {
      await ownable._unsafeTransferOwnership(NEW_OWNER.identifier);
      expect(await ownable.owner()).toEqual(NEW_OWNER.identifier);
    });

    it('should renounce ownership', async () => {
      await ownable.renounceOwnership();
      expect(await ownable.owner()).toEqual(ZERO_ACCOUNT);
    });
  });

  describe('when the caller holds another key', () => {
    beforeEach(async () => {
      await actAs(ownable, STRANGER);
    });

    it.each([
      ['assertOnlyOwner', () => ownable.assertOnlyOwner()],
      [
        'transferOwnership',
        () => ownable.transferOwnership(STRANGER.identifier),
      ],
      [
        '_unsafeTransferOwnership',
        () => ownable._unsafeTransferOwnership(STRANGER.identifier),
      ],
      ['renounceOwnership', () => ownable.renounceOwnership()],
    ])('should fail in %s', async (_, call) => {
      await expect(call()).rejects.toThrow(NOT_OWNER);
      expect(await ownable.owner()).toEqual(OWNER.identifier);
    });
  });

  describe('after ownership moves to another key', () => {
    beforeEach(async () => {
      await ownable.transferOwnership(NEW_OWNER.identifier);
    });

    it('should pass for the new owner key', async () => {
      await actAs(ownable, NEW_OWNER);
      await ownable.assertOnlyOwner();
    });

    it('should fail for the previous owner key', async () => {
      await expect(ownable.assertOnlyOwner()).rejects.toThrow(NOT_OWNER);
    });
  });

  describe('when an instance is deployed under another salt', () => {
    it('should fail for the owner key when the owner was derived under the first salt', async () => {
      const other = await deploy(OWNER.identifier, OWNER, OTHER_CALLER_SALT);

      await expect(other.assertOnlyOwner()).rejects.toThrow(NOT_OWNER);
    });

    it('should pass for the owner key when the owner was derived under its own salt', async () => {
      const other = await deploy(
        deriveIdentifier(OWNER.secretKey, OTHER_CALLER_SALT),
        OWNER,
        OTHER_CALLER_SALT,
      );

      await other.assertOnlyOwner();
    });
  });
});
