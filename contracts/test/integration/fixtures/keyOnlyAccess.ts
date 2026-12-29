import {
  CompactTypeBytes,
  CompactTypeVector,
  type ContractAddress,
  persistentHash,
} from '@midnightntwrk/compact-runtime-v1';
import type {
  CrossContractWorld,
  Deployed,
} from '#test-utils/c2c/CrossContractWorld.js';
import * as KeyOnlyAccess from '../../../artifacts/integration/KeyOnlyAccess/contract/index.js';
import * as KeyOnlyAccessCaller from '../../../artifacts/integration/KeyOnlyAccessCaller/contract/index.js';
import { ShieldedAccessControlWitnesses } from '../../../src/access/test/witnesses/ShieldedAccessControlWitnesses.js';
import {
  ZOwnablePKPrivateState,
  ZOwnablePKWitnesses,
} from '../../../src/access/test/witnesses/ZOwnablePKWitnesses.js';
import { accountCommitment } from './authentication.js';
import { contractRef, digest32, makeKeyUser, SALT } from './crossContract.js';

/**
 * Integration fixture for `test/integration/_mocks/KeyOnlyAccess`, ZOwnablePK
 * and ShieldedAccessControl in one contract, and for `KeyOnlyAccessCaller`,
 * which calls it.
 */

/** Holds the admin role of ShieldedAccessControl. */
export const ADMIN = {
  ...makeKeyUser('SHIELDED_ADMIN'),
  blinding: digest32('SHIELDED_ADMIN_BLINDING'),
};

export const DEFAULT_ADMIN_ROLE = new Uint8Array(32);

const OWNER_NONCE = digest32('OWNER_NONCE');

/** Every call in `CrossContractWorld` has this coin public key. */
const COIN_PUBLIC_KEY = new Uint8Array(32);

/** Mirrors `ZOwnablePK._computeOwnerId(pk, nonce)`. */
const ownerId = persistentHash(
  new CompactTypeVector(2, new CompactTypeBytes(32)),
  [COIN_PUBLIC_KEY, OWNER_NONCE],
);

/**
 * Deploys the contract, owned by the coin public key of every call and
 * administered by {@link ADMIN}.
 */
export const deployKeyOnlyAccess = (
  world: CrossContractWorld,
): Promise<Deployed<ZOwnablePKPrivateState>> =>
  world.deploy(KeyOnlyAccess, {
    witnesses: {
      ...ZOwnablePKWitnesses<KeyOnlyAccess.Ledger>(),
      ...ShieldedAccessControlWitnesses<
        KeyOnlyAccess.Ledger,
        ZOwnablePKPrivateState
      >(),
    },
    privateState: ZOwnablePKPrivateState.withNonce(Buffer.from(OWNER_NONCE)),
    args: [
      SALT,
      digest32('INSTANCE_SALT'),
      ownerId,
      accountCommitment(ADMIN.identifier.left, ADMIN.blinding),
    ],
  });

/** Deploys a contract that forwards to the one at `access`. */
export const deployKeyOnlyAccessCaller = (
  world: CrossContractWorld,
  access: ContractAddress,
): Promise<Deployed<undefined>> =>
  world.deploy(KeyOnlyAccessCaller, { args: [contractRef(access)] });
