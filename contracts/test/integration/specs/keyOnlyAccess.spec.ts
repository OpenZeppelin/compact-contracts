import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CrossContractWorld,
  type Deployed,
} from '#test-utils/c2c/CrossContractWorld.js';
import {
  ADMIN,
  DEFAULT_ADMIN_ROLE,
  deployKeyOnlyAccess,
  deployKeyOnlyAccessCaller,
} from '../fixtures/keyOnlyAccess.js';

/**
 * ZOwnablePK and ShieldedAccessControl hide their accounts, and a contract's
 * address is public whenever it acts. Neither admits a contract.
 *
 * The two rejections on a witness are the runtime's: a callee cannot run one.
 */

const CONTRACT_CALLER = 'ShieldedAccessControl: contract caller';
const NO_NONCE_IN_CALLEE = "invoked witness 'wit_secretNonce'";
const NO_PATH_IN_CALLEE = "invoked witness 'wit_getRoleCommitmentPath'";

describe.skipIf(isLiveBackend())('KeyOnlyAccess', () => {
  let world: CrossContractWorld;
  let access: Awaited<ReturnType<typeof deployKeyOnlyAccess>>;
  let caller: Deployed<undefined>;

  const adminRole = [DEFAULT_ADMIN_ROLE, ADMIN.secretKey, ADMIN.blinding];

  beforeEach(async () => {
    world = new CrossContractWorld();
    access = await deployKeyOnlyAccess(world);
    caller = await deployKeyOnlyAccessCaller(world, access.address);
  });

  it('admits the owner key of ZOwnablePK at top level', async () => {
    expect(await world.call(access, 'assertOnlyOwner')).toStrictEqual([]);
  });

  it('fails on the witness when a contract calls the owner check of ZOwnablePK', async () => {
    await expect(world.call(caller, 'callAssertOnlyOwner')).rejects.toThrow(
      NO_NONCE_IN_CALLEE,
    );
  });

  it('admits the key of a role holder of ShieldedAccessControl at top level', async () => {
    expect(await world.call(access, 'assertOnlyRole', adminRole)).toStrictEqual(
      [],
    );
  });

  it('fails on the witness when a contract calls the role check of ShieldedAccessControl with that key', async () => {
    await expect(
      world.call(caller, 'callAssertOnlyRole', adminRole),
    ).rejects.toThrow(NO_PATH_IN_CALLEE);
  });

  it('rejects a contract as the caller of ShieldedAccessControl', async () => {
    await expect(
      world.call(caller, 'callAssertOnlyRoleAsContract', [
        DEFAULT_ADMIN_ROLE,
        ADMIN.blinding,
      ]),
    ).rejects.toThrow(CONTRACT_CALLER);
  });
});
