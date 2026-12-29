import type { ContractAddress } from '@midnightntwrk/compact-runtime-v1';
import {
  CrossContractWorld,
  type Deployed,
} from '#test-utils/c2c/CrossContractWorld.js';
import * as DualCallerAccessControl from '../../../artifacts/integration/DualCallerAccessControl/contract/index.js';
import * as RoleHolderContract from '../../../artifacts/integration/RoleHolderContract/contract/index.js';
import { AuthPrfPseudonymWitnesses } from './AuthPrfPseudonymWitnesses.js';
import type { Identifier } from './authentication.js';
import {
  as,
  contractAccount,
  contractRef,
  digest32,
  type Guarded,
  type KeyHolder,
  type KeyUser,
  makeKeyUser,
  SALT,
} from './crossContract.js';

/**
 * Integration fixture for `test/integration/_mocks/DualCallerAccessControl`,
 * AccessControl behind both authenticators, and for `RoleHolderContract`,
 * which calls it.
 */

export const UNAUTHORIZED = 'AccessControl: unauthorized account';

export const DEFAULT_ADMIN_ROLE = new Uint8Array(32);
/** Has no admin entry, so the default admins manage it. */
export const ROLE = digest32('ROLE');

/** Constructor arguments that give no role an admin role of its own. */
export const NO_ADMIN_ROLE = [DEFAULT_ADMIN_ROLE, DEFAULT_ADMIN_ROLE] as const;

export const MANAGED_ROLE = digest32('MANAGED_ROLE');
export const MANAGER_ROLE = digest32('MANAGER_ROLE');
/** Constructor arguments that make `MANAGER_ROLE` the admin role of `MANAGED_ROLE`. */
export const MANAGED_BY_MANAGERS = [MANAGED_ROLE, MANAGER_ROLE] as const;

export const ADMIN = makeKeyUser('ADMIN');
export const GRANTEE = makeKeyUser('GRANTEE');
export const STRANGER = makeKeyUser('STRANGER');

/** A guarded circuit called by a default admin, and a role it leaves behind. */
export interface GuardedByAdmin extends Guarded {
  /** What the calling contract takes: it confirms a renounce by itself. */
  readonly forwarded: readonly unknown[];
  /** Whether `account` holds `role` after the call. */
  readonly after: {
    readonly role: Uint8Array;
    readonly account: Identifier;
    readonly holds: boolean;
  };
}

/** The guarded circuits of AccessControl, as `admin` calls them for itself. */
export const guardedBy = (admin: Identifier): readonly GuardedByAdmin[] => [
  {
    circuit: 'assertOnlyRole',
    args: [DEFAULT_ADMIN_ROLE],
    forwarded: [DEFAULT_ADMIN_ROLE],
    after: { role: DEFAULT_ADMIN_ROLE, account: admin, holds: true },
  },
  {
    circuit: 'grantRole',
    args: [ROLE, GRANTEE.identifier],
    forwarded: [ROLE, GRANTEE.identifier],
    after: { role: ROLE, account: GRANTEE.identifier, holds: true },
  },
  {
    circuit: 'revokeRole',
    args: [DEFAULT_ADMIN_ROLE, admin],
    forwarded: [DEFAULT_ADMIN_ROLE, admin],
    after: { role: DEFAULT_ADMIN_ROLE, account: admin, holds: false },
  },
  {
    circuit: 'renounceRole',
    args: [DEFAULT_ADMIN_ROLE, admin],
    forwarded: [DEFAULT_ADMIN_ROLE],
    after: { role: DEFAULT_ADMIN_ROLE, account: admin, holds: false },
  },
];

/** Deploys the managed contract. Its calls act as ADMIN unless told otherwise. */
export const deployAccessControl = (
  world: CrossContractWorld,
  admin: Identifier = ADMIN.identifier,
  adminRole: readonly [Uint8Array, Uint8Array] = NO_ADMIN_ROLE,
): Promise<KeyHolder> =>
  world.deploy(DualCallerAccessControl, {
    ...as(ADMIN),
    witnesses: AuthPrfPseudonymWitnesses<DualCallerAccessControl.Ledger>(),
    args: [SALT, admin, ...adminRole],
  });

/** Deploys a contract that forwards to the one at `accessControl`. */
export const deployRoleHolder = (
  world: CrossContractWorld,
  accessControl: ContractAddress,
  address?: ContractAddress,
): Promise<Deployed<undefined>> =>
  world.deploy(RoleHolderContract, {
    address,
    args: [contractRef(accessControl)],
  });

/** The contract that {@link deployManagedByContract} makes the only admin. */
export const ADMIN_CONTRACT: ContractAddress = 'ad'.repeat(32);

/** A managed contract and the contract that is its only admin. */
export const deployManagedByContract = async () => {
  const world = new CrossContractWorld();
  const accessControl = await deployAccessControl(
    world,
    contractAccount(ADMIN_CONTRACT),
  );
  const adminContract = await deployRoleHolder(
    world,
    accessControl.address,
    ADMIN_CONTRACT,
  );
  return { world, accessControl, adminContract };
};

export const hasRole = (
  world: CrossContractWorld,
  accessControl: KeyHolder,
  role: Uint8Array,
  account: Identifier,
): Promise<boolean> =>
  world.call<boolean, unknown>(accessControl, 'hasRole', [role, account]);

/** One party of a race: a contract instance whose witness answers with `user`'s key. */
export const accessControlParty = (user: KeyUser) =>
  new DualCallerAccessControl.Contract<undefined>({
    wit_SecretKey: ({ privateState }) => [privateState, user.secretKey],
  });
