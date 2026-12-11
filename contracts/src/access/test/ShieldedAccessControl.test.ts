import {
  CompactTypeBytes,
  CompactTypeVector,
  convertBigintToBytes,
  type MerkleTreePath,
  persistentHash,
  type WitnessContext,
} from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Ledger } from '../../../artifacts/access/test/mocks/MockShieldedAccessControl/contract/index.js';
import {
  type Caller,
  ShieldedAccessControlSimulator,
} from './simulators/ShieldedAccessControlSimulator.js';
import type { ShieldedAccessControlPrivateState } from './witnesses/ShieldedAccessControlWitnesses.js';

/**
 * Witnesses bind at deploy on a live node, so a spec that swaps one mid-test
 * with `overrideWitness` is dry-only.
 */
const itDryOnly = it.skipIf(isLiveBackend());

const INSTANCE_SALT = new Uint8Array(32).fill(48473095);
const COMMITMENT_DOMAIN = 'ShieldedAccessControl:commitment';
const NULLIFIER_DOMAIN = 'ShieldedAccessControl:nullifier';
const ACCOUNT_COMMITMENT_DOMAIN = 'ShieldedAccessControl:account';

const DEFAULT_MT_PATH: MerkleTreePath<Uint8Array> = {
  leaf: new Uint8Array(32),
  path: Array.from({ length: 20 }, () => ({
    sibling: { field: 0n },
    goes_left: false,
  })),
};

const RETURN_BAD_PATH = (
  ctx: WitnessContext<Ledger, ShieldedAccessControlPrivateState>,
  _commitment: Uint8Array,
): [ShieldedAccessControlPrivateState, MerkleTreePath<Uint8Array>] => {
  return [ctx.privateState, DEFAULT_MT_PATH];
};

// Helpers
const encodePadded32 = (value: string): Uint8Array => {
  const out = new Uint8Array(32);
  out.set(new TextEncoder().encode(value));
  return out;
};

// Blindings
const BLINDING = Uint8Array.from(Buffer.alloc(32, 'BLINDING'));
const WRONG_BLINDING = Uint8Array.from(Buffer.alloc(32, 'WRONG_BLINDING'));
const NEW_BLINDING = Uint8Array.from(Buffer.alloc(32, 'NEW_BLINDING'));
const ZERO_BLINDING = new Uint8Array(32);

const buildAccountCommitment = (
  account: Uint8Array,
  blinding: Uint8Array = BLINDING,
): Uint8Array => {
  const rt_type = new CompactTypeVector(3, new CompactTypeBytes(32));

  const bDomain = encodePadded32(ACCOUNT_COMMITMENT_DOMAIN);
  return persistentHash(rt_type, [blinding, bDomain, account]);
};

const buildRoleCommitmentHash = (
  role: Uint8Array,
  accountId: Uint8Array,
): Uint8Array => {
  const rt_type = new CompactTypeVector(4, new CompactTypeBytes(32));
  const bDomain = encodePadded32(COMMITMENT_DOMAIN);
  const commitment = persistentHash(rt_type, [
    role,
    accountId,
    INSTANCE_SALT,
    bDomain,
  ]);
  return commitment;
};

const buildNullifierHash = (commitment: Uint8Array): Uint8Array => {
  const rt_type = new CompactTypeVector(2, new CompactTypeBytes(32));
  const bDomain = encodePadded32(NULLIFIER_DOMAIN);

  const nullifier = persistentHash(rt_type, [commitment, bDomain]);
  return nullifier;
};

const zeroBytes = new Uint8Array(32);
const DIRT = new Uint8Array(32).fill(0xff);

const keyAccount = (key: Uint8Array, right: Uint8Array = zeroBytes) => ({
  is_left: true,
  left: key,
  right: { bytes: right },
});

const contractAccount = (
  address: Uint8Array,
  left: Uint8Array = zeroBytes,
) => ({
  is_left: false,
  left,
  right: { bytes: address },
});

const callerOf = (account: Caller['identifier']): Caller => ({
  identifier: account,
});

const makeAccount = (label: string): Uint8Array =>
  Uint8Array.from(Buffer.alloc(32, label));

// Accounts. The mock takes the caller as an argument, so an account is 32
// bytes and no key is involved.
const ADMIN_ACCOUNT = makeAccount('ADMIN_ACCOUNT');
const OTHER_ADMIN_ACCOUNT = makeAccount('OTHER_ADMIN_ACCOUNT');
const OP1_ACCOUNT = makeAccount('OPERATOR_1_ACCOUNT');
const OP2_ACCOUNT = makeAccount('OPERATOR_2_ACCOUNT');
const OP3_ACCOUNT = makeAccount('OPERATOR_3_ACCOUNT');
const UNAUTHORIZED_ACCOUNT = makeAccount('UNAUTHORIZED_ACCOUNT');
const BAD_ACCOUNT = makeAccount('BAD_ACCOUNT');

// Callers
const ADMIN = callerOf(keyAccount(ADMIN_ACCOUNT));
const OTHER_ADMIN = callerOf(keyAccount(OTHER_ADMIN_ACCOUNT));
const OPERATOR_1 = callerOf(keyAccount(OP1_ACCOUNT));
const OPERATOR_2 = callerOf(keyAccount(OP2_ACCOUNT));
const OPERATOR_3 = callerOf(keyAccount(OP3_ACCOUNT));
const UNAUTHORIZED = callerOf(keyAccount(UNAUTHORIZED_ACCOUNT));
const BAD = callerOf(keyAccount(BAD_ACCOUNT));

// Roles
const ROLE_ADMIN = Buffer.from(convertBigintToBytes(32, 0n, ''));
const ROLE_OP1 = Buffer.from(convertBigintToBytes(32, 1n, ''));
const ROLE_OP2 = Buffer.from(convertBigintToBytes(32, 2n, ''));
const ROLE_OP3 = Buffer.from(convertBigintToBytes(32, 3n, ''));
const ROLE_NONEXISTENT = Buffer.from(convertBigintToBytes(32, 555n, ''));

// Account commitments under `BLINDING`
const ADMIN_ACCOUNT_ID = buildAccountCommitment(ADMIN_ACCOUNT);
const OTHER_ADMIN_ACCOUNT_ID = buildAccountCommitment(OTHER_ADMIN_ACCOUNT);
const OP1_ACCOUNT_ID = buildAccountCommitment(OP1_ACCOUNT);
const OP2_ACCOUNT_ID = buildAccountCommitment(OP2_ACCOUNT);
const OP3_ACCOUNT_ID = buildAccountCommitment(OP3_ACCOUNT);
const BAD_ACCOUNT_ID = buildAccountCommitment(BAD_ACCOUNT);
const UNAUTHORIZED_ACCOUNT_ID = buildAccountCommitment(UNAUTHORIZED_ACCOUNT);

// Commitments and nullifiers for common (role, accountId) pairings
const ADMIN_ROLE_COMMITMENT = buildRoleCommitmentHash(
  ROLE_ADMIN,
  ADMIN_ACCOUNT_ID,
);
const ADMIN_ROLE_NULLIFIER = buildNullifierHash(ADMIN_ROLE_COMMITMENT);

const OP1_ROLE_COMMITMENT = buildRoleCommitmentHash(ROLE_OP1, OP1_ACCOUNT_ID);
const OP1_ROLE_NULLIFIER = buildNullifierHash(OP1_ROLE_COMMITMENT);
const OP2_ROLE_NULLIFIER = buildNullifierHash(
  buildRoleCommitmentHash(ROLE_OP2, OP2_ACCOUNT_ID),
);
const OP3_ROLE_NULLIFIER = buildNullifierHash(
  buildRoleCommitmentHash(ROLE_OP3, OP3_ACCOUNT_ID),
);
const NEVER_GRANTED_NULLIFIER = buildNullifierHash(
  buildRoleCommitmentHash(ROLE_NONEXISTENT, UNAUTHORIZED_ACCOUNT_ID),
);

let contract: ShieldedAccessControlSimulator;

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** `_grantedRoleNullifiers` as sorted `[nullifier, role]` hex pairs. */
const grantedNullifiers = async (): Promise<[string, string][]> =>
  [
    ...(await contract.getPublicState())
      .ShieldedAccessControl__grantedRoleNullifiers,
  ]
    .map(([nullifier, role]): [string, string] => [hex(nullifier), hex(role)])
    .sort();

describe('ShieldedAccessControl', () => {
  describe('when not initialized', () => {
    beforeEach(async () => {
      contract = await ShieldedAccessControlSimulator.create(
        INSTANCE_SALT,
        false,
      );
    });

    const circuitsRequiringInit: [string, unknown[]][] = [
      ['canProveRole', [ADMIN, ROLE_ADMIN, BLINDING]],
      ['assertOnlyRole', [ADMIN, ROLE_ADMIN, BLINDING]],
      ['grantRole', [ADMIN, ROLE_ADMIN, ADMIN_ACCOUNT_ID, BLINDING]],
      ['revokeRole', [ADMIN, ROLE_ADMIN, ADMIN_ACCOUNT_ID, BLINDING]],
      ['renounceRole', [ADMIN, ROLE_ADMIN, ADMIN_ACCOUNT_ID, BLINDING]],
      ['_grantRole', [ROLE_ADMIN, ADMIN_ACCOUNT_ID]],
      ['_revokeRole', [ROLE_ADMIN, ADMIN_ACCOUNT_ID]],
      ['revokeRoleByNullifier', [ADMIN, ADMIN_ROLE_NULLIFIER, BLINDING]],
      ['_revokeRoleByNullifier', [ADMIN_ROLE_NULLIFIER]],
      ['_setRoleAdmin', [ROLE_ADMIN, ROLE_ADMIN]],
    ];

    it.each(circuitsRequiringInit)(
      '%s should fail',
      async (circuitName, args) => {
        await expect(
          (
            contract[circuitName as keyof ShieldedAccessControlSimulator] as (
              ...a: unknown[]
            ) => Promise<unknown>
          )(...args),
        ).rejects.toThrow('ShieldedAccessControl: contract not initialized');
      },
    );

    it('_grantRole should independently check initialization', async () => {
      await expect(
        contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID),
      ).rejects.toThrow('ShieldedAccessControl: contract not initialized');
    });

    it('_revokeRole should independently check initialization', async () => {
      await expect(
        contract._revokeRole(ROLE_OP1, OP1_ACCOUNT_ID),
      ).rejects.toThrow('ShieldedAccessControl: contract not initialized');
    });

    const circuitsNotRequiringInit: [string, unknown[]][] = [
      ['getRoleAdmin', [ROLE_ADMIN]],
      ['computeRoleCommitment', [ROLE_ADMIN, ADMIN_ACCOUNT_ID]],
      ['computeNullifier', [ADMIN_ROLE_COMMITMENT]],
      ['DEFAULT_ADMIN_ROLE', []],
    ];

    it.each(circuitsNotRequiringInit)(
      '%s should succeed',
      async (circuitName, args) => {
        await (
          contract[circuitName as keyof ShieldedAccessControlSimulator] as (
            ...a: unknown[]
          ) => Promise<unknown>
        )(...args);
      },
    );

    it('should fail with zero instanceSalt', async () => {
      await expect(
        ShieldedAccessControlSimulator.create(new Uint8Array(32), true),
      ).rejects.toThrow('ShieldedAccessControl: Instance salt must not be 0');
    });
  });

  describe('after initialization', () => {
    beforeEach(async () => {
      contract = await ShieldedAccessControlSimulator.create(
        INSTANCE_SALT,
        true,
      );
    });

    describe('DEFAULT_ADMIN_ROLE', () => {
      it('should return zero bytes', async () => {
        expect(await contract.DEFAULT_ADMIN_ROLE()).toStrictEqual(
          new Uint8Array(32),
        );
      });
    });

    describe('computeRoleCommitment', () => {
      it('should match pre-computed commitment', async () => {
        expect(
          await contract.computeRoleCommitment(ROLE_ADMIN, ADMIN_ACCOUNT_ID),
        ).toEqual(ADMIN_ROLE_COMMITMENT);
      });

      it('should differ with wrong role', async () => {
        expect(
          await contract.computeRoleCommitment(ROLE_OP1, ADMIN_ACCOUNT_ID),
        ).not.toEqual(ADMIN_ROLE_COMMITMENT);
      });

      it('should differ with wrong accountId', async () => {
        expect(
          await contract.computeRoleCommitment(ROLE_ADMIN, BAD_ACCOUNT_ID),
        ).not.toEqual(ADMIN_ROLE_COMMITMENT);
      });

      it('should differ with different instanceSalt', async () => {
        const newContract = await ShieldedAccessControlSimulator.create(
          new Uint8Array(32).fill(1),
          true,
        );
        expect(
          await newContract.computeRoleCommitment(ROLE_ADMIN, ADMIN_ACCOUNT_ID),
        ).not.toEqual(ADMIN_ROLE_COMMITMENT);
      });
    });

    describe('computeNullifier', () => {
      it('should match pre-computed nullifier', async () => {
        expect(await contract.computeNullifier(ADMIN_ROLE_COMMITMENT)).toEqual(
          ADMIN_ROLE_NULLIFIER,
        );
      });

      it('should differ with wrong commitment', async () => {
        expect(
          await contract.computeNullifier(OP1_ROLE_COMMITMENT),
        ).not.toEqual(ADMIN_ROLE_NULLIFIER);
      });
    });

    describe('computeAccountCommitment', () => {
      it('should match pre-computed account commitment', async () => {
        expect(
          await contract.computeAccountCommitment(ADMIN_ACCOUNT, BLINDING),
        ).toEqual(ADMIN_ACCOUNT_ID);
      });

      it('should differ with another blinding', async () => {
        expect(
          await contract.computeAccountCommitment(ADMIN_ACCOUNT, NEW_BLINDING),
        ).not.toEqual(ADMIN_ACCOUNT_ID);
      });

      it('should differ with another account', async () => {
        expect(
          await contract.computeAccountCommitment(OP1_ACCOUNT, BLINDING),
        ).not.toEqual(ADMIN_ACCOUNT_ID);
      });

      it('should fail with a zero blinding', async () => {
        await expect(
          contract.computeAccountCommitment(ADMIN_ACCOUNT, ZERO_BLINDING),
        ).rejects.toThrow('ShieldedAccessControl: zero blinding');
      });

      it('should fail with a zero account', async () => {
        await expect(
          contract.computeAccountCommitment(new Uint8Array(32), BLINDING),
        ).rejects.toThrow('ShieldedAccessControl: zero account');
      });
    });

    describe('assertOnlyRole', () => {
      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
      });

      describe('should fail', () => {
        itDryOnly(
          'when witness returns path for a different commitment',
          async () => {
            await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
            contract.overrideWitness('wit_getRoleCommitmentPath', (ctx) => {
              const path =
                ctx.ledger.ShieldedAccessControl__operatorRoles.findPathForLeaf(
                  OP1_ROLE_COMMITMENT,
                );
              if (path) return [ctx.privateState, path];
              throw new Error('Path should be defined');
            });

            await expect(
              contract.assertOnlyRole(ADMIN, ROLE_ADMIN, BLINDING),
            ).rejects.toThrow(
              'ShieldedAccessControl: Path must contain leaf matching computed role commitment for the provided role, accountCommitment pairing',
            );
          },
        );

        it('when caller is another account', async () => {
          await expect(
            contract.assertOnlyRole(UNAUTHORIZED, ROLE_ADMIN, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when caller has wrong blinding', async () => {
          await expect(
            contract.assertOnlyRole(ADMIN, ROLE_ADMIN, WRONG_BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        itDryOnly('when witness provides invalid path', async () => {
          contract.overrideWitness(
            'wit_getRoleCommitmentPath',
            RETURN_BAD_PATH,
          );
          await expect(
            contract.assertOnlyRole(ADMIN, ROLE_ADMIN, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when role is revoked', async () => {
          await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
          await expect(
            contract.assertOnlyRole(ADMIN, ROLE_ADMIN, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when role was never granted to anyone', async () => {
          await expect(
            contract.assertOnlyRole(ADMIN, ROLE_NONEXISTENT, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });
      });

      describe('should succeed', () => {
        it('when caller holds the role and the path is valid', async () => {
          await contract.assertOnlyRole(ADMIN, ROLE_ADMIN, BLINDING);
        });

        it('when caller holds multiple roles', async () => {
          await contract._grantRole(ROLE_OP1, ADMIN_ACCOUNT_ID);
          await contract._grantRole(ROLE_OP2, ADMIN_ACCOUNT_ID);
          await contract._grantRole(ROLE_OP3, ADMIN_ACCOUNT_ID);

          await contract.assertOnlyRole(ADMIN, ROLE_ADMIN, BLINDING);
          await contract.assertOnlyRole(ADMIN, ROLE_OP1, BLINDING);
          await contract.assertOnlyRole(ADMIN, ROLE_OP2, BLINDING);
          await contract.assertOnlyRole(ADMIN, ROLE_OP3, BLINDING);
        });

        it('when role is revoked and re-issued with new accountId', async () => {
          await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

          await contract._grantRole(ROLE_ADMIN, OTHER_ADMIN_ACCOUNT_ID);

          await contract.assertOnlyRole(OTHER_ADMIN, ROLE_ADMIN, BLINDING);
        });
      });
    });

    describe('canProveRole', () => {
      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
      });

      itDryOnly(
        'should fail when witness returns path for a different commitment',
        async () => {
          await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
          contract.overrideWitness('wit_getRoleCommitmentPath', (ctx) => {
            const path =
              ctx.ledger.ShieldedAccessControl__operatorRoles.findPathForLeaf(
                OP1_ROLE_COMMITMENT,
              );
            if (path) return [ctx.privateState, path];
            throw new Error('Path should be defined');
          });

          await expect(
            contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING),
          ).rejects.toThrow(
            'ShieldedAccessControl: Path must contain leaf matching computed role commitment for the provided role, accountCommitment pairing',
          );
        },
      );

      describe('should return true', () => {
        it('when caller has role', async () => {
          expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
            true,
          );
        });

        it('when caller holds multiple roles', async () => {
          await contract._grantRole(ROLE_OP1, ADMIN_ACCOUNT_ID);
          await contract._grantRole(ROLE_OP2, ADMIN_ACCOUNT_ID);
          await contract._grantRole(ROLE_OP3, ADMIN_ACCOUNT_ID);

          expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
            true,
          );
          expect(await contract.canProveRole(ADMIN, ROLE_OP1, BLINDING)).toBe(
            true,
          );
          expect(await contract.canProveRole(ADMIN, ROLE_OP2, BLINDING)).toBe(
            true,
          );
          expect(await contract.canProveRole(ADMIN, ROLE_OP3, BLINDING)).toBe(
            true,
          );
        });

        it('when role is revoked and re-issued with new accountId', async () => {
          await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

          await contract._grantRole(ROLE_ADMIN, OTHER_ADMIN_ACCOUNT_ID);

          expect(
            await contract.canProveRole(OTHER_ADMIN, ROLE_ADMIN, BLINDING),
          ).toBe(true);
        });

        it('when multiple users hold the same role', async () => {
          await contract._grantRole(ROLE_OP1, ADMIN_ACCOUNT_ID);

          // User 2
          await contract._grantRole(ROLE_OP1, OP2_ACCOUNT_ID);

          // User 3
          await contract._grantRole(ROLE_OP1, OP3_ACCOUNT_ID);

          // Prove as admin (who holds OP1)
          expect(await contract.canProveRole(ADMIN, ROLE_OP1, BLINDING)).toBe(
            true,
          );

          // Prove as user 2
          expect(
            await contract.canProveRole(OPERATOR_2, ROLE_OP1, BLINDING),
          ).toBe(true);

          // Prove as user 3
          expect(
            await contract.canProveRole(OPERATOR_3, ROLE_OP1, BLINDING),
          ).toBe(true);
        });
      });

      describe('should return false', () => {
        it('when caller does not have role', async () => {
          expect(await contract.canProveRole(ADMIN, ROLE_OP1, BLINDING)).toBe(
            false,
          );
        });

        it('when caller is another account', async () => {
          expect(await contract.canProveRole(BAD, ROLE_ADMIN, BLINDING)).toBe(
            false,
          );
        });

        it('when caller has wrong blinding', async () => {
          expect(
            await contract.canProveRole(ADMIN, ROLE_ADMIN, WRONG_BLINDING),
          ).toBe(false);
        });

        it('when role is revoked', async () => {
          await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
          expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
            false,
          );
        });

        itDryOnly('when witness provides invalid path', async () => {
          contract.overrideWitness(
            'wit_getRoleCommitmentPath',
            RETURN_BAD_PATH,
          );
          expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
            false,
          );
        });

        itDryOnly(
          'when invalid witness path is provided for a revoked role',
          async () => {
            await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
            contract.overrideWitness(
              'wit_getRoleCommitmentPath',
              RETURN_BAD_PATH,
            );
            expect(
              await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING),
            ).toBe(false);
          },
        );
      });
    });

    describe('grantRole', () => {
      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
      });

      describe('should fail', () => {
        it('when caller does not have admin role', async () => {
          await expect(
            contract.grantRole(
              UNAUTHORIZED,
              ROLE_OP1,
              OP1_ACCOUNT_ID,
              BLINDING,
            ),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when granting to an already-revoked accountId', async () => {
          await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
          await contract._revokeRole(ROLE_OP1, OP1_ACCOUNT_ID);

          await expect(
            contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
        });

        it('when admin provides wrong blinding', async () => {
          await expect(
            contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, WRONG_BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        itDryOnly('when admin provides invalid witness path', async () => {
          contract.overrideWitness(
            'wit_getRoleCommitmentPath',
            RETURN_BAD_PATH,
          );
          await expect(
            contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when admin role has been reassigned via _setRoleAdmin', async () => {
          await contract._setRoleAdmin(ROLE_OP2, ROLE_OP1);
          // ADMIN holds DEFAULT_ADMIN_ROLE but not ROLE_OP1
          await expect(
            contract.grantRole(ADMIN, ROLE_OP2, OP2_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        itDryOnly(
          'when witness returns path for a different commitment',
          async () => {
            await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
            contract.overrideWitness('wit_getRoleCommitmentPath', (ctx) => {
              const path =
                ctx.ledger.ShieldedAccessControl__operatorRoles.findPathForLeaf(
                  OP1_ROLE_COMMITMENT,
                );
              if (path) return [ctx.privateState, path];
              throw new Error('Path should be defined');
            });

            await expect(
              contract.grantRole(ADMIN, ROLE_ADMIN, ADMIN_ACCOUNT_ID, BLINDING),
            ).rejects.toThrow(
              'ShieldedAccessControl: Path must contain leaf matching computed role commitment for the provided role, accountCommitment pairing',
            );
          },
        );

        it('when admin with duplicate grants is revoked', async () => {
          await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID); // duplicate
          await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

          await expect(
            contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });
      });

      describe('should succeed', () => {
        it('when caller has admin role', async () => {
          await contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING);
          expect(
            await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
          ).toBe(true);
        });

        it('when granting the same role multiple times to the same accountId', async () => {
          const slotsBefore = (
            await contract.getPublicState()
          ).ShieldedAccessControl__operatorRoles.firstFree();

          await contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING);
          await contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING);
          await contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING);

          const slotsAfter = (
            await contract.getPublicState()
          ).ShieldedAccessControl__operatorRoles.firstFree();
          expect(slotsAfter).toBe(slotsBefore + 1n);

          expect(
            await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
          ).toBe(true);
        });

        it('when caller has custom admin role', async () => {
          await contract._setRoleAdmin(ROLE_OP2, ROLE_OP1);
          await contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING);

          // Switch to operator 1
          await contract.grantRole(
            OPERATOR_1,
            ROLE_OP2,
            OP2_ACCOUNT_ID,
            BLINDING,
          );
          expect(
            await contract.canProveRole(OPERATOR_2, ROLE_OP2, BLINDING),
          ).toBe(true);
        });

        it('when admin role is revoked and re-issued with new accountId', async () => {
          await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

          await contract._grantRole(ROLE_ADMIN, OTHER_ADMIN_ACCOUNT_ID);

          await contract.grantRole(
            OTHER_ADMIN,
            ROLE_OP1,
            OP1_ACCOUNT_ID,
            BLINDING,
          );
          expect(
            await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
          ).toBe(true);
        });

        it('when multiple admins exist', async () => {
          await contract._grantRole(ROLE_ADMIN, OP1_ACCOUNT_ID);
          await contract._grantRole(ROLE_ADMIN, OP2_ACCOUNT_ID);

          // Admin 1 can grant
          await contract.grantRole(
            OPERATOR_1,
            ROLE_OP1,
            OP1_ACCOUNT_ID,
            BLINDING,
          );

          // Admin 2 can grant
          await contract.grantRole(
            OPERATOR_2,
            ROLE_OP2,
            OP2_ACCOUNT_ID,
            BLINDING,
          );
        });

        it('when admin holds multiple roles', async () => {
          await contract._grantRole(ROLE_OP1, ADMIN_ACCOUNT_ID);
          await contract._grantRole(ROLE_OP2, ADMIN_ACCOUNT_ID);

          await contract.grantRole(ADMIN, ROLE_OP3, OP3_ACCOUNT_ID, BLINDING);
          expect(
            await contract.canProveRole(OPERATOR_3, ROLE_OP3, BLINDING),
          ).toBe(true);
        });

        it('when re-granting an active role (duplicate)', async () => {
          await contract.grantRole(
            ADMIN,
            ROLE_ADMIN,
            ADMIN_ACCOUNT_ID,
            BLINDING,
          );
          expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
            true,
          );
        });
      });
    });

    describe('_grantRole', () => {
      it('should insert commitment into Merkle tree', async () => {
        let root = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.root();
        expect(root.field).toBe(0n);

        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

        root = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.root();
        expect(root.field).not.toBe(0n);

        const path = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.findPathForLeaf(
          ADMIN_ROLE_COMMITMENT,
        );
        expect(path).toBeDefined();
        expect(path?.leaf).toStrictEqual(ADMIN_ROLE_COMMITMENT);
      });

      it('should insert multiple commitments into Merkle tree', async () => {
        const root = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.root();
        expect(root.field).toBe(0n);

        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        const root1 = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.root();
        expect(root1.field).not.toBe(root.field);

        await contract._grantRole(ROLE_ADMIN, OP1_ACCOUNT_ID);
        const root2 = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.root();
        expect(root2.field).not.toBe(root.field);
        expect(root2.field).not.toBe(root1.field);
      });

      it('should not insert a second leaf for the same (role, accountId)', async () => {
        const rootBefore = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.root();

        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
        const rootAfterFirst = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.root();

        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
        const rootAfterSecond = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.root();

        expect(rootAfterFirst).not.toEqual(rootBefore);
        expect(rootAfterSecond).toEqual(rootAfterFirst);
      });

      it('should map the nullifier to its role on a first grant', async () => {
        expect(await grantedNullifiers()).toStrictEqual([]);

        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

        expect(await grantedNullifiers()).toStrictEqual([
          [hex(ADMIN_ROLE_NULLIFIER), hex(ROLE_ADMIN)],
        ]);
      });

      it('should leave the nullifier map unchanged on a repeated grant', async () => {
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
        const afterFirst = await grantedNullifiers();

        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);

        expect(afterFirst).toStrictEqual([
          [hex(OP1_ROLE_NULLIFIER), hex(ROLE_OP1)],
        ]);
        expect(await grantedNullifiers()).toStrictEqual(afterFirst);
      });

      it('should consume one slot per distinct pairing under repeated grants', async () => {
        const slotsBefore = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.firstFree();

        for (let i = 0; i < 20; i++) {
          await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
        }
        const slotsAfterRepeats = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.firstFree();
        expect(slotsAfterRepeats).toBe(slotsBefore + 1n);

        await contract._grantRole(ROLE_OP1, OP2_ACCOUNT_ID);
        const slotsAfterDistinct = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.firstFree();
        expect(slotsAfterDistinct).toBe(slotsBefore + 2n);

        expect(
          await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
        ).toBe(true);
      });

      it('should invalidate all duplicates with a single revocation', async () => {
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);

        expect(
          await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
        ).toBe(true);

        await contract._revokeRole(ROLE_OP1, OP1_ACCOUNT_ID);

        expect(
          await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
        ).toBe(false);
      });

      it('should throw when granting to a revoked accountId', async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

        await expect(
          contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID),
        ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
      });

      it('should throw when re-granting a repeatedly granted then revoked pairing', async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

        const slotsBefore = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.firstFree();
        await expect(
          contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID),
        ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
        const slotsAfter = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.firstFree();
        expect(slotsAfter).toBe(slotsBefore);
      });

      it('should not update tree when granting to a revoked accountId', async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

        const rootBefore = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.root();
        await expect(
          contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID),
        ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
        const rootAfter = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.root();
        expect(rootBefore).toEqual(rootAfter);
      });

      it('should allow granting same role to new accountId after revoking different accountId', async () => {
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
        await contract._revokeRole(ROLE_OP1, OP1_ACCOUNT_ID);

        // Different accountId for the same role
        await contract._grantRole(ROLE_OP1, OP2_ACCOUNT_ID);
        expect(
          await contract.canProveRole(OPERATOR_2, ROLE_OP1, BLINDING),
        ).toBe(true);
      });
    });

    describe('revokeRole', () => {
      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
      });

      describe('should fail', () => {
        it('when caller does not have admin role', async () => {
          await expect(
            contract.revokeRole(
              UNAUTHORIZED,
              ROLE_OP1,
              OP1_ACCOUNT_ID,
              BLINDING,
            ),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when re-revoking an already revoked role', async () => {
          await contract.revokeRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING);
          await expect(
            contract.revokeRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
        });

        it('when revoking a role that was never granted', async () => {
          await expect(
            contract.revokeRole(
              ADMIN,
              ROLE_NONEXISTENT,
              ADMIN_ACCOUNT_ID,
              BLINDING,
            ),
          ).rejects.toThrow('ShieldedAccessControl: role was never granted');
        });

        it('when revoking a role from an accountCommitment that never held it', async () => {
          await expect(
            contract.revokeRole(
              ADMIN,
              ROLE_OP1,
              UNAUTHORIZED_ACCOUNT_ID,
              BLINDING,
            ),
          ).rejects.toThrow('ShieldedAccessControl: role was never granted');
        });

        it('when revoking a never-granted role should not update nullifier set', async () => {
          await expect(
            contract.revokeRole(
              ADMIN,
              ROLE_NONEXISTENT,
              OP2_ACCOUNT_ID,
              BLINDING,
            ),
          ).rejects.toThrow();
          expect(
            (
              await contract.getPublicState()
            ).ShieldedAccessControl__roleCommitmentNullifiers.size(),
          ).toBe(0n);
        });

        it('when admin provides wrong blinding', async () => {
          await expect(
            contract.revokeRole(
              ADMIN,
              ROLE_OP1,
              OP1_ACCOUNT_ID,
              WRONG_BLINDING,
            ),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        itDryOnly('when admin provides invalid witness path', async () => {
          contract.overrideWitness(
            'wit_getRoleCommitmentPath',
            RETURN_BAD_PATH,
          );
          await expect(
            contract.revokeRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        itDryOnly(
          'when witness returns path for a different commitment',
          async () => {
            contract.overrideWitness('wit_getRoleCommitmentPath', (ctx) => {
              const path =
                ctx.ledger.ShieldedAccessControl__operatorRoles.findPathForLeaf(
                  OP1_ROLE_COMMITMENT,
                );
              if (path) return [ctx.privateState, path];
              throw new Error('Path should be defined');
            });

            await expect(
              contract.revokeRole(
                ADMIN,
                ROLE_ADMIN,
                ADMIN_ACCOUNT_ID,
                BLINDING,
              ),
            ).rejects.toThrow(
              'ShieldedAccessControl: Path must contain leaf matching computed role commitment for the provided role, accountCommitment pairing',
            );
          },
        );
      });

      describe('should succeed', () => {
        it('when caller has admin role', async () => {
          await contract.revokeRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING);
          expect(
            await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
          ).toBe(false);
        });

        it('when caller has custom admin role', async () => {
          await contract._setRoleAdmin(ROLE_OP2, ROLE_OP1);
          await contract._grantRole(ROLE_OP2, OP2_ACCOUNT_ID);

          await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);

          await contract.revokeRole(
            OPERATOR_1,
            ROLE_OP2,
            OP2_ACCOUNT_ID,
            BLINDING,
          );
          expect(
            await contract.canProveRole(OPERATOR_2, ROLE_OP2, BLINDING),
          ).toBe(false);
        });

        it('when admin self-revokes then cannot further grant or revoke', async () => {
          await contract.revokeRole(
            ADMIN,
            ROLE_ADMIN,
            ADMIN_ACCOUNT_ID,
            BLINDING,
          );

          await expect(
            contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
          await expect(
            contract.revokeRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when granting a pairing whose revocation was rejected', async () => {
          await expect(
            contract.revokeRole(ADMIN, ROLE_OP2, OP2_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: role was never granted');

          await contract.grantRole(ADMIN, ROLE_OP2, OP2_ACCOUNT_ID, BLINDING);
          expect(
            await contract.canProveRole(OPERATOR_2, ROLE_OP2, BLINDING),
          ).toBe(true);
        });

        it('when admin role is revoked and re-issued then can revoke again', async () => {
          await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

          await contract._grantRole(ROLE_ADMIN, OTHER_ADMIN_ACCOUNT_ID);

          await contract.revokeRole(
            OTHER_ADMIN,
            ROLE_OP1,
            OP1_ACCOUNT_ID,
            BLINDING,
          );
          expect(
            await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
          ).toBe(false);
        });
      });
    });

    describe('_revokeRole', () => {
      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
      });

      it('should insert nullifier into set', async () => {
        expect(
          (
            await contract.getPublicState()
          ).ShieldedAccessControl__roleCommitmentNullifiers.size(),
        ).toBe(0n);

        await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

        expect(
          (
            await contract.getPublicState()
          ).ShieldedAccessControl__roleCommitmentNullifiers.size(),
        ).toBe(1n);
        expect(
          (
            await contract.getPublicState()
          ).ShieldedAccessControl__roleCommitmentNullifiers.member(
            ADMIN_ROLE_NULLIFIER,
          ),
        ).toBe(true);
      });

      it('should throw when re-revoking', async () => {
        await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await expect(
          contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID),
        ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
      });

      it('should not update nullifier set when re-revoking', async () => {
        await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        const sizeBefore = (
          await contract.getPublicState()
        ).ShieldedAccessControl__roleCommitmentNullifiers.size();

        await expect(
          contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID),
        ).rejects.toThrow();
        const sizeAfter = (
          await contract.getPublicState()
        ).ShieldedAccessControl__roleCommitmentNullifiers.size();
        expect(sizeBefore).toEqual(sizeAfter);
      });

      it('should throw when revoking a role that was never granted', async () => {
        await expect(
          contract._revokeRole(ROLE_NONEXISTENT, ADMIN_ACCOUNT_ID),
        ).rejects.toThrow('ShieldedAccessControl: role was never granted');
      });

      it('should not update nullifier set when revoking a never-granted pairing', async () => {
        await expect(
          contract._revokeRole(ROLE_NONEXISTENT, ADMIN_ACCOUNT_ID),
        ).rejects.toThrow();
        expect(
          (
            await contract.getPublicState()
          ).ShieldedAccessControl__roleCommitmentNullifiers.size(),
        ).toBe(0n);
      });

      it('should allow granting a pairing whose revocation was rejected', async () => {
        await expect(
          contract._revokeRole(ROLE_OP1, OP1_ACCOUNT_ID),
        ).rejects.toThrow('ShieldedAccessControl: role was never granted');

        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
        expect(
          await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
        ).toBe(true);
      });
    });

    describe('revokeRoleByNullifier', () => {
      // ROLE_OP1 administers ROLE_OP2. OP1's account also holds ROLE_OP3.
      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._setRoleAdmin(ROLE_OP2, ROLE_OP1);
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP2, OP2_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP3, OP3_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP3, OP1_ACCOUNT_ID);
      });

      describe('should fail', () => {
        it('when caller does not have admin role', async () => {
          await expect(
            contract.revokeRoleByNullifier(
              UNAUTHORIZED,
              OP1_ROLE_NULLIFIER,
              BLINDING,
            ),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when caller holds the role but not its admin role', async () => {
          await expect(
            contract.revokeRoleByNullifier(
              OPERATOR_2,
              OP2_ROLE_NULLIFIER,
              BLINDING,
            ),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when a custom admin revokes a nullifier of another role', async () => {
          await expect(
            contract.revokeRoleByNullifier(
              OPERATOR_1,
              OP3_ROLE_NULLIFIER,
              BLINDING,
            ),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when a custom admin revokes a DEFAULT_ADMIN_ROLE nullifier', async () => {
          await expect(
            contract.revokeRoleByNullifier(
              OPERATOR_1,
              ADMIN_ROLE_NULLIFIER,
              BLINDING,
            ),
          ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        });

        it('when the nullifier was never granted', async () => {
          await expect(
            contract.revokeRoleByNullifier(
              ADMIN,
              NEVER_GRANTED_NULLIFIER,
              BLINDING,
            ),
          ).rejects.toThrow('ShieldedAccessControl: role was never granted');
        });

        it('when the nullifier is already revoked', async () => {
          await contract.revokeRoleByNullifier(
            ADMIN,
            OP1_ROLE_NULLIFIER,
            BLINDING,
          );
          await expect(
            contract.revokeRoleByNullifier(ADMIN, OP1_ROLE_NULLIFIER, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
        });

        it('when the pairing was revoked by its commitment', async () => {
          await contract.revokeRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING);
          await expect(
            contract.revokeRoleByNullifier(ADMIN, OP1_ROLE_NULLIFIER, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
        });
      });

      describe('should succeed', () => {
        it('when caller has admin role', async () => {
          await contract.revokeRoleByNullifier(
            ADMIN,
            OP1_ROLE_NULLIFIER,
            BLINDING,
          );
          expect(
            await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
          ).toBe(false);
        });

        it('when caller has custom admin role', async () => {
          await contract.revokeRoleByNullifier(
            OPERATOR_1,
            OP2_ROLE_NULLIFIER,
            BLINDING,
          );
          expect(
            await contract.canProveRole(OPERATOR_2, ROLE_OP2, BLINDING),
          ).toBe(false);
        });
      });

      describe('after revoking by nullifier', () => {
        beforeEach(async () => {
          await contract.revokeRoleByNullifier(
            ADMIN,
            OP1_ROLE_NULLIFIER,
            BLINDING,
          );
        });

        it('should not re-grant the pairing', async () => {
          await expect(
            contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
        });

        it('should not revoke the pairing again by its commitment', async () => {
          await expect(
            contract.revokeRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
        });

        it('should keep other roles held under the same commitment', async () => {
          await contract.assertOnlyRole(OPERATOR_1, ROLE_OP3, BLINDING);
        });

        it('should keep the nullifier mapped to its role', async () => {
          const state = await contract.getPublicState();
          expect(
            state.ShieldedAccessControl__roleCommitmentNullifiers.member(
              OP1_ROLE_NULLIFIER,
            ),
          ).toBe(true);
          expect(
            hex(
              state.ShieldedAccessControl__grantedRoleNullifiers.lookup(
                OP1_ROLE_NULLIFIER,
              ),
            ),
          ).toBe(hex(ROLE_OP1));
        });
      });

      // The dry concurrency harness replays pinned reads only. The ledger also
      // holds a call to the gas it declared, so only a node shows that two
      // revocations in flight together both land.
      it.runIf(isLiveBackend())(
        'should land two revocations of different nullifiers submitted together once one has landed',
        async () => {
          await contract._revokeRoleByNullifier(OP2_ROLE_NULLIFIER);

          await Promise.all([
            contract.revokeRoleByNullifier(ADMIN, OP1_ROLE_NULLIFIER, BLINDING),
            contract.revokeRoleByNullifier(ADMIN, OP3_ROLE_NULLIFIER, BLINDING),
          ]);

          const revoked = (await contract.getPublicState())
            .ShieldedAccessControl__roleCommitmentNullifiers;
          expect(revoked.member(OP1_ROLE_NULLIFIER)).toBe(true);
          expect(revoked.member(OP3_ROLE_NULLIFIER)).toBe(true);
        },
      );
    });

    describe('_revokeRoleByNullifier', () => {
      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
      });

      it('should insert nullifier into set', async () => {
        await contract._revokeRoleByNullifier(ADMIN_ROLE_NULLIFIER);

        const nullifiers = (await contract.getPublicState())
          .ShieldedAccessControl__roleCommitmentNullifiers;
        expect(nullifiers.size()).toBe(1n);
        expect(nullifiers.member(ADMIN_ROLE_NULLIFIER)).toBe(true);
        expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
          false,
        );
      });

      it('should throw when re-revoking', async () => {
        await contract._revokeRoleByNullifier(ADMIN_ROLE_NULLIFIER);
        await expect(
          contract._revokeRoleByNullifier(ADMIN_ROLE_NULLIFIER),
        ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
      });

      it('should throw when revoking a nullifier that was never granted', async () => {
        await expect(
          contract._revokeRoleByNullifier(NEVER_GRANTED_NULLIFIER),
        ).rejects.toThrow('ShieldedAccessControl: role was never granted');
        expect(
          (
            await contract.getPublicState()
          ).ShieldedAccessControl__roleCommitmentNullifiers.size(),
        ).toBe(0n);
      });
    });

    describe('renounceRole', () => {
      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
      });

      it('should allow caller to renounce their own role', async () => {
        await contract.renounceRole(
          ADMIN,
          ROLE_ADMIN,
          ADMIN_ACCOUNT_ID,
          BLINDING,
        );
        expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
          false,
        );
      });

      it('should update nullifier set', async () => {
        expect(
          (
            await contract.getPublicState()
          ).ShieldedAccessControl__roleCommitmentNullifiers.size(),
        ).toBe(0n);
        await contract.renounceRole(
          ADMIN,
          ROLE_ADMIN,
          ADMIN_ACCOUNT_ID,
          BLINDING,
        );
        expect(
          (
            await contract.getPublicState()
          ).ShieldedAccessControl__roleCommitmentNullifiers.size(),
        ).toBe(1n);
        expect(
          (
            await contract.getPublicState()
          ).ShieldedAccessControl__roleCommitmentNullifiers.member(
            ADMIN_ROLE_NULLIFIER,
          ),
        ).toBe(true);
      });

      it('should fail when caller provides wrong accountId', async () => {
        await expect(
          contract.renounceRole(ADMIN, ROLE_ADMIN, BAD_ACCOUNT_ID, BLINDING),
        ).rejects.toThrow('ShieldedAccessControl: bad confirmation');
      });

      it('should fail when caller is another account', async () => {
        await expect(
          contract.renounceRole(
            UNAUTHORIZED,
            ROLE_ADMIN,
            ADMIN_ACCOUNT_ID,
            BLINDING,
          ),
        ).rejects.toThrow('ShieldedAccessControl: bad confirmation');
      });

      it('should fail when caller has wrong blinding', async () => {
        await expect(
          contract.renounceRole(
            ADMIN,
            ROLE_ADMIN,
            ADMIN_ACCOUNT_ID,
            WRONG_BLINDING,
          ),
        ).rejects.toThrow('ShieldedAccessControl: bad confirmation');
      });

      it('should throw when role is already revoked', async () => {
        await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await expect(
          contract.renounceRole(ADMIN, ROLE_ADMIN, ADMIN_ACCOUNT_ID, BLINDING),
        ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
      });

      it('should permanently block re-grant to same accountId', async () => {
        await contract.renounceRole(
          ADMIN,
          ROLE_ADMIN,
          ADMIN_ACCOUNT_ID,
          BLINDING,
        );
        await expect(
          contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID),
        ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
      });

      it('should allow re-grant with new accountId after renounce', async () => {
        await contract.renounceRole(
          ADMIN,
          ROLE_ADMIN,
          ADMIN_ACCOUNT_ID,
          BLINDING,
        );

        await contract._grantRole(ROLE_ADMIN, OTHER_ADMIN_ACCOUNT_ID);

        expect(
          await contract.canProveRole(OTHER_ADMIN, ROLE_ADMIN, BLINDING),
        ).toBe(true);
      });

      it('should not affect other roles held by same accountId', async () => {
        await contract._grantRole(ROLE_OP1, ADMIN_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP2, ADMIN_ACCOUNT_ID);

        await contract.renounceRole(
          ADMIN,
          ROLE_ADMIN,
          ADMIN_ACCOUNT_ID,
          BLINDING,
        );

        expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
          false,
        );
        expect(await contract.canProveRole(ADMIN, ROLE_OP1, BLINDING)).toBe(
          true,
        );
        expect(await contract.canProveRole(ADMIN, ROLE_OP2, BLINDING)).toBe(
          true,
        );
      });

      it('should throw when renouncing a role never granted to this accountId', async () => {
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);

        await expect(
          contract.renounceRole(ADMIN, ROLE_OP1, ADMIN_ACCOUNT_ID, BLINDING),
        ).rejects.toThrow('ShieldedAccessControl: role was never granted');

        expect(
          await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
        ).toBe(true);
      });

      it('should not update nullifier set when renouncing a never-granted role', async () => {
        await expect(
          contract.renounceRole(ADMIN, ROLE_OP1, ADMIN_ACCOUNT_ID, BLINDING),
        ).rejects.toThrow();
        expect(
          (
            await contract.getPublicState()
          ).ShieldedAccessControl__roleCommitmentNullifiers.size(),
        ).toBe(0n);
      });

      it('should allow granting a role whose renunciation was rejected', async () => {
        await expect(
          contract.renounceRole(ADMIN, ROLE_OP1, ADMIN_ACCOUNT_ID, BLINDING),
        ).rejects.toThrow('ShieldedAccessControl: role was never granted');

        await contract._grantRole(ROLE_OP1, ADMIN_ACCOUNT_ID);
        expect(await contract.canProveRole(ADMIN, ROLE_OP1, BLINDING)).toBe(
          true,
        );
      });
    });

    describe('getRoleAdmin', () => {
      it('should return DEFAULT_ADMIN_ROLE when no admin set', async () => {
        expect(await contract.getRoleAdmin(ROLE_OP1)).toStrictEqual(
          new Uint8Array(32),
        );
        expect(await contract.getRoleAdmin(ROLE_OP1)).toStrictEqual(
          await contract.DEFAULT_ADMIN_ROLE(),
        );
      });

      it('should restore DEFAULT_ADMIN_ROLE grant/revoke authority after reset to zero bytes', async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);

        // Reassign OP1's admin to OP2
        await contract._setRoleAdmin(ROLE_OP1, ROLE_OP2);

        // DEFAULT_ADMIN_ROLE holder cannot grant ROLE_OP1 anymore
        await expect(
          contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
        ).rejects.toThrow('ShieldedAccessControl: unauthorized account');

        // Reset OP1's admin back to DEFAULT_ADMIN_ROLE
        await contract._setRoleAdmin(ROLE_OP1, new Uint8Array(32));

        // DEFAULT_ADMIN_ROLE holder can grant ROLE_OP1 again
        await contract.grantRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING);
        expect(
          await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
        ).toBe(true);

        // And can revoke
        await contract.revokeRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING);
        expect(
          await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
        ).toBe(false);
      });

      it('should return admin role after _setRoleAdmin', async () => {
        await contract._setRoleAdmin(ROLE_OP1, ROLE_ADMIN);
        expect(await contract.getRoleAdmin(ROLE_OP1)).toEqual(
          new Uint8Array(ROLE_ADMIN),
        );
      });
    });

    describe('_setRoleAdmin', () => {
      it('should set admin role', async () => {
        await contract._setRoleAdmin(ROLE_OP1, ROLE_ADMIN);
        expect(await contract.getRoleAdmin(ROLE_OP1)).toEqual(
          new Uint8Array(ROLE_ADMIN),
        );
      });

      it('should update _adminRoles map', async () => {
        expect(
          (
            await contract.getPublicState()
          ).ShieldedAccessControl__adminRoles.isEmpty(),
        ).toBe(true);

        await contract._setRoleAdmin(ROLE_OP1, ROLE_ADMIN);
        await contract._setRoleAdmin(ROLE_OP2, ROLE_ADMIN);
        await contract._setRoleAdmin(ROLE_OP3, ROLE_ADMIN);

        const adminRoles = (await contract.getPublicState())
          .ShieldedAccessControl__adminRoles;
        expect(adminRoles.size()).toBe(3n);
        for (const role of [ROLE_OP1, ROLE_OP2, ROLE_OP3]) {
          expect(adminRoles.lookup(role)).toEqual(new Uint8Array(ROLE_ADMIN));
        }
      });

      it('should override existing admin role', async () => {
        await contract._setRoleAdmin(ROLE_OP1, ROLE_ADMIN);
        await contract._setRoleAdmin(ROLE_OP1, ROLE_OP2);
        expect(await contract.getRoleAdmin(ROLE_OP1)).toEqual(
          new Uint8Array(ROLE_OP2),
        );
      });

      it('should return DEFAULT_ADMIN_ROLE when reset to zero bytes', async () => {
        await contract._setRoleAdmin(ROLE_OP1, ROLE_ADMIN);
        await contract._setRoleAdmin(ROLE_OP1, new Uint8Array(32));
        expect(await contract.getRoleAdmin(ROLE_OP1)).toStrictEqual(
          await contract.DEFAULT_ADMIN_ROLE(),
        );
      });

      it('should allow a role to be its own admin', async () => {
        await contract._setRoleAdmin(ROLE_OP1, ROLE_OP1);
        expect(await contract.getRoleAdmin(ROLE_OP1)).toEqual(
          new Uint8Array(ROLE_OP1),
        );
      });

      it('when new admin revokes after _setRoleAdmin reassignment', async () => {
        await contract._setRoleAdmin(ROLE_OP2, ROLE_OP1);
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP2, OP2_ACCOUNT_ID);

        // Switch to operator 1 who is now admin of ROLE_OP2
        await contract.revokeRole(
          OPERATOR_1,
          ROLE_OP2,
          OP2_ACCOUNT_ID,
          BLINDING,
        );
        expect(
          await contract.canProveRole(OPERATOR_2, ROLE_OP2, BLINDING),
        ).toBe(false);
      });

      it('admin authority should not be transitive across role hierarchies', async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._setRoleAdmin(ROLE_OP2, ROLE_OP1);
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);

        // ADMIN can grant ROLE_OP1 (admin is DEFAULT_ADMIN_ROLE)
        await contract.grantRole(ADMIN, ROLE_OP1, OP2_ACCOUNT_ID, BLINDING);

        // But ADMIN cannot directly grant ROLE_OP2 (admin is ROLE_OP1, not DEFAULT_ADMIN_ROLE)
        await expect(
          contract.grantRole(ADMIN, ROLE_OP2, OP3_ACCOUNT_ID, BLINDING),
        ).rejects.toThrow('ShieldedAccessControl: unauthorized account');

        // OP1 holder can grant ROLE_OP2
        await contract.grantRole(
          OPERATOR_1,
          ROLE_OP2,
          OP3_ACCOUNT_ID,
          BLINDING,
        );
      });
    });

    describe('single account across multiple roles', () => {
      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP1, ADMIN_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP2, ADMIN_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP3, ADMIN_ACCOUNT_ID);
      });

      it('should prove all roles with the same account', async () => {
        expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
          true,
        );
        expect(await contract.canProveRole(ADMIN, ROLE_OP1, BLINDING)).toBe(
          true,
        );
        expect(await contract.canProveRole(ADMIN, ROLE_OP2, BLINDING)).toBe(
          true,
        );
        expect(await contract.canProveRole(ADMIN, ROLE_OP3, BLINDING)).toBe(
          true,
        );
      });

      it('revoking one role should not affect others', async () => {
        await contract._revokeRole(ROLE_OP2, ADMIN_ACCOUNT_ID);

        expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
          true,
        );
        expect(await contract.canProveRole(ADMIN, ROLE_OP1, BLINDING)).toBe(
          true,
        );
        expect(await contract.canProveRole(ADMIN, ROLE_OP2, BLINDING)).toBe(
          false,
        );
        expect(await contract.canProveRole(ADMIN, ROLE_OP3, BLINDING)).toBe(
          true,
        );
      });

      it('should consume one slot per role for the same accountId', async () => {
        const slots = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.firstFree();
        expect(slots).toBe(4n);

        await contract._grantRole(ROLE_OP1, ADMIN_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP2, ADMIN_ACCOUNT_ID);

        const slotsAfter = (
          await contract.getPublicState()
        ).ShieldedAccessControl__operatorRoles.firstFree();
        expect(slotsAfter).toBe(4n);
      });
    });

    describe('same account under a new blinding', () => {
      const NEW_ADMIN_ACCOUNT_COMMITMENT = buildAccountCommitment(
        ADMIN_ACCOUNT,
        NEW_BLINDING,
      );

      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._revokeRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
      });

      it('should give another account commitment', () => {
        expect(NEW_ADMIN_ACCOUNT_COMMITMENT).not.toEqual(ADMIN_ACCOUNT_ID);
      });

      it('should keep the revoked pairing revoked', async () => {
        await contract._grantRole(ROLE_ADMIN, NEW_ADMIN_ACCOUNT_COMMITMENT);

        await expect(
          contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID),
        ).rejects.toThrow('ShieldedAccessControl: role is already revoked');
        expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
          false,
        );
      });

      it('should pass once re-granted under the new account commitment', async () => {
        await contract._grantRole(ROLE_ADMIN, NEW_ADMIN_ACCOUNT_COMMITMENT);

        await contract.assertOnlyRole(ADMIN, ROLE_ADMIN, NEW_BLINDING);
      });

      it('should prove roles held under the old commitment only with the old blinding', async () => {
        await contract._grantRole(ROLE_OP1, ADMIN_ACCOUNT_ID);
        await contract._grantRole(ROLE_ADMIN, NEW_ADMIN_ACCOUNT_COMMITMENT);

        expect(await contract.canProveRole(ADMIN, ROLE_OP1, BLINDING)).toBe(
          true,
        );
        expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
          false,
        );

        expect(await contract.canProveRole(ADMIN, ROLE_OP1, NEW_BLINDING)).toBe(
          false,
        );
        expect(
          await contract.canProveRole(ADMIN, ROLE_ADMIN, NEW_BLINDING),
        ).toBe(true);
      });
    });

    // ADMIN and OTHER_ADMIN are default admins. Whoever holds ADMIN's key and
    // blinding grants the admin role to a second commitment of ADMIN's account.
    describe('when a compromised admin grants itself a second commitment', () => {
      const SECOND_ADMIN_COMMITMENT = buildAccountCommitment(
        ADMIN_ACCOUNT,
        NEW_BLINDING,
      );

      /** Nullifiers the attacker's grant added, read from the ledger alone. */
      let published: [string, string][];

      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._grantRole(ROLE_ADMIN, OTHER_ADMIN_ACCOUNT_ID);
        const before = new Set(
          (await grantedNullifiers()).map(([nullifier]) => nullifier),
        );
        await contract.grantRole(
          ADMIN,
          ROLE_ADMIN,
          SECOND_ADMIN_COMMITMENT,
          BLINDING,
        );
        published = (await grantedNullifiers()).filter(
          ([nullifier]) => !before.has(nullifier),
        );
      });

      it('should keep the second commitment after the first is revoked', async () => {
        await contract.revokeRole(
          OTHER_ADMIN,
          ROLE_ADMIN,
          ADMIN_ACCOUNT_ID,
          BLINDING,
        );

        await contract.assertOnlyRole(ADMIN, ROLE_ADMIN, NEW_BLINDING);
      });

      it('should let another admin revoke the second commitment by the nullifier its grant published', async () => {
        expect(published.map(([, role]) => role)).toStrictEqual([
          hex(ROLE_ADMIN),
        ]);
        await contract.revokeRole(
          OTHER_ADMIN,
          ROLE_ADMIN,
          ADMIN_ACCOUNT_ID,
          BLINDING,
        );

        await contract.revokeRoleByNullifier(
          OTHER_ADMIN,
          Buffer.from(published[0][0], 'hex'),
          BLINDING,
        );

        await expect(
          contract.assertOnlyRole(ADMIN, ROLE_ADMIN, NEW_BLINDING),
        ).rejects.toThrow('ShieldedAccessControl: unauthorized account');
        await contract.assertOnlyRole(OTHER_ADMIN, ROLE_ADMIN, BLINDING);
      });
    });

    describe('cross-contract isolation', () => {
      it('should not validate a role granted on a different contract instance', async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        expect(await contract.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
          true,
        );

        // Deploy a different contract with a different salt
        const differentSalt = new Uint8Array(32).fill(99);
        const contractB = await ShieldedAccessControlSimulator.create(
          differentSalt,
          true,
        );

        // The role was never granted on B
        expect(await contractB.canProveRole(ADMIN, ROLE_ADMIN, BLINDING)).toBe(
          false,
        );
      });

      it('should give the same account commitment but different role commitments for one account and blinding across instances', async () => {
        const contractB = await ShieldedAccessControlSimulator.create(
          new Uint8Array(32).fill(99),
          true,
        );

        const accountCommitmentA = await contract.computeAccountCommitment(
          ADMIN_ACCOUNT,
          BLINDING,
        );
        const accountCommitmentB = await contractB.computeAccountCommitment(
          ADMIN_ACCOUNT,
          BLINDING,
        );
        expect(accountCommitmentA).toEqual(accountCommitmentB);

        expect(
          await contract.computeRoleCommitment(ROLE_ADMIN, accountCommitmentA),
        ).not.toEqual(
          await contractB.computeRoleCommitment(ROLE_ADMIN, accountCommitmentB),
        );
      });
    });

    // Callers no authenticator produces (the zero account, a non-canonical
    // account, a contract) and a zero blinding.
    describe('abnormal callers', () => {
      const ZERO_ACCOUNT_ERROR = 'ShieldedAccessControl: zero account';
      const ZERO_BLINDING_ERROR = 'ShieldedAccessControl: zero blinding';

      beforeEach(async () => {
        await contract._grantRole(ROLE_ADMIN, ADMIN_ACCOUNT_ID);
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);
      });

      describe('when the blinding is zero', () => {
        it('should reject the holder in assertOnlyRole', async () => {
          await expect(
            contract.assertOnlyRole(OPERATOR_1, ROLE_OP1, ZERO_BLINDING),
          ).rejects.toThrow(ZERO_BLINDING_ERROR);
        });

        it('should reject the holder in canProveRole', async () => {
          await expect(
            contract.canProveRole(OPERATOR_1, ROLE_OP1, ZERO_BLINDING),
          ).rejects.toThrow(ZERO_BLINDING_ERROR);
        });

        it('should reject the admin in grantRole', async () => {
          await expect(
            contract.grantRole(ADMIN, ROLE_OP1, OP2_ACCOUNT_ID, ZERO_BLINDING),
          ).rejects.toThrow(ZERO_BLINDING_ERROR);
          expect(
            await contract.canProveRole(OPERATOR_2, ROLE_OP1, BLINDING),
          ).toBe(false);
        });

        it('should reject the admin in revokeRole', async () => {
          await expect(
            contract.revokeRole(ADMIN, ROLE_OP1, OP1_ACCOUNT_ID, ZERO_BLINDING),
          ).rejects.toThrow(ZERO_BLINDING_ERROR);
          expect(
            await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
          ).toBe(true);
        });

        it('should reject the holder in renounceRole', async () => {
          await expect(
            contract.renounceRole(
              OPERATOR_1,
              ROLE_OP1,
              OP1_ACCOUNT_ID,
              ZERO_BLINDING,
            ),
          ).rejects.toThrow(ZERO_BLINDING_ERROR);
          expect(
            await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
          ).toBe(true);
        });

        it('should reject the holder even when its zero-blinding commitment was granted', async () => {
          const holder = OPERATOR_2;
          await contract._grantRole(
            ROLE_OP1,
            buildAccountCommitment(OP2_ACCOUNT, ZERO_BLINDING),
          );

          await expect(
            contract.assertOnlyRole(holder, ROLE_OP1, ZERO_BLINDING),
          ).rejects.toThrow(ZERO_BLINDING_ERROR);
        });
      });

      describe.each([
        ['zero account', keyAccount(zeroBytes)],
        ['non-canonical zero account', keyAccount(zeroBytes, DIRT)],
      ])('when the caller is the %s', (_, account) => {
        const caller = callerOf(account);

        describe.each([
          ['a fresh blinding', NEW_BLINDING],
          ["a holder's blinding", BLINDING],
          ['a zero blinding', ZERO_BLINDING],
        ])('with %s', (_, blinding) => {
          it.each([
            [
              'assertOnlyRole',
              () => contract.assertOnlyRole(caller, ROLE_OP1, blinding),
            ],
            [
              'canProveRole',
              () => contract.canProveRole(caller, ROLE_OP1, blinding),
            ],
            [
              'grantRole',
              () =>
                contract.grantRole(caller, ROLE_OP1, OP2_ACCOUNT_ID, blinding),
            ],
            [
              'renounceRole',
              () =>
                contract.renounceRole(
                  caller,
                  ROLE_OP1,
                  buildAccountCommitment(zeroBytes, blinding),
                  blinding,
                ),
            ],
            [
              'revokeRole',
              () =>
                contract.revokeRole(caller, ROLE_OP1, OP1_ACCOUNT_ID, blinding),
            ],
          ])('should reject it in %s', async (_, call) => {
            await expect(call()).rejects.toThrow(ZERO_ACCOUNT_ERROR);
          });
        });

        it('should reject it even when a commitment over the zero key was granted', async () => {
          await contract._grantRole(
            ROLE_OP1,
            buildAccountCommitment(zeroBytes, BLINDING),
          );

          await expect(
            contract.assertOnlyRole(caller, ROLE_OP1, BLINDING),
          ).rejects.toThrow(ZERO_ACCOUNT_ERROR);
          await expect(
            contract.canProveRole(caller, ROLE_OP1, BLINDING),
          ).rejects.toThrow(ZERO_ACCOUNT_ERROR);
        });
      });

      describe.each([
        ['contract', contractAccount(new Uint8Array(32).fill(4))],
        ['contract-arm zero account', contractAccount(zeroBytes)],
        [
          "contract carrying a holder's key in its inactive arm",
          contractAccount(new Uint8Array(32).fill(4), OP1_ACCOUNT),
        ],
      ])('when the caller is a %s', (_, account) => {
        const caller = callerOf(account);

        it.each([
          [
            'assertOnlyRole',
            () => contract.assertOnlyRole(caller, ROLE_OP1, BLINDING),
          ],
          [
            'canProveRole',
            () => contract.canProveRole(caller, ROLE_OP1, BLINDING),
          ],
          [
            'grantRole',
            () =>
              contract.grantRole(caller, ROLE_OP1, OP2_ACCOUNT_ID, BLINDING),
          ],
          [
            'renounceRole',
            () =>
              contract.renounceRole(caller, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ],
          [
            'revokeRole',
            () =>
              contract.revokeRole(caller, ROLE_OP1, OP1_ACCOUNT_ID, BLINDING),
          ],
        ])('should reject it in %s', async (_, call) => {
          await expect(call()).rejects.toThrow(
            'ShieldedAccessControl: contract caller',
          );
        });
      });

      describe('when the caller account is not canonical', () => {
        const operator = callerOf(keyAccount(OP1_ACCOUNT, DIRT));

        it('should pass assertOnlyRole as its key', async () => {
          await contract.assertOnlyRole(operator, ROLE_OP1, BLINDING);
        });

        it('should return true from canProveRole as its key', async () => {
          expect(
            await contract.canProveRole(operator, ROLE_OP1, BLINDING),
          ).toBe(true);
        });

        it('should pass grantRole as its key', async () => {
          await contract.grantRole(
            callerOf(keyAccount(ADMIN_ACCOUNT, DIRT)),
            ROLE_OP1,
            OP2_ACCOUNT_ID,
            BLINDING,
          );
          expect(
            await contract.canProveRole(OPERATOR_2, ROLE_OP1, BLINDING),
          ).toBe(true);
        });

        it('should renounce the role of its key', async () => {
          await contract.renounceRole(
            operator,
            ROLE_OP1,
            OP1_ACCOUNT_ID,
            BLINDING,
          );
          expect(
            await contract.canProveRole(OPERATOR_1, ROLE_OP1, BLINDING),
          ).toBe(false);
        });
      });
    });
  });

  describe('privateState helpers', () => {
    beforeEach(async () => {
      contract = await ShieldedAccessControlSimulator.create(
        INSTANCE_SALT,
        true,
      );
    });

    describe('getCommitmentPathWithFindForLeaf', () => {
      it('should return undefined when the commitment is not in the tree', async () => {
        const absentCommitment = buildRoleCommitmentHash(
          ROLE_NONEXISTENT,
          BAD_ACCOUNT_ID,
        );

        expect(
          await contract.privateState.getCommitmentPathWithFindForLeaf(
            absentCommitment,
          ),
        ).toBeUndefined();
      });

      it('should return a path when the commitment is in the tree', async () => {
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);

        const path =
          await contract.privateState.getCommitmentPathWithFindForLeaf(
            OP1_ROLE_COMMITMENT,
          );

        expect(path).toBeDefined();
        expect(path?.leaf).toEqual(OP1_ROLE_COMMITMENT);
      });
    });

    describe('getCommitmentPathWithWitnessImpl', () => {
      it('should return a default path when the commitment is not in the tree', async () => {
        const absentCommitment = buildRoleCommitmentHash(
          ROLE_NONEXISTENT,
          BAD_ACCOUNT_ID,
        );

        const path =
          await contract.privateState.getCommitmentPathWithWitnessImpl(
            absentCommitment,
          );

        expect(path.leaf).toEqual(new Uint8Array(32));
      });

      it('should return a path matching findPathForLeaf when the commitment is in the tree', async () => {
        await contract._grantRole(ROLE_OP1, OP1_ACCOUNT_ID);

        const witnessPath =
          await contract.privateState.getCommitmentPathWithWitnessImpl(
            OP1_ROLE_COMMITMENT,
          );
        const findPath =
          await contract.privateState.getCommitmentPathWithFindForLeaf(
            OP1_ROLE_COMMITMENT,
          );

        expect(witnessPath.leaf).toEqual(findPath?.leaf);
      });
    });
  });
});
