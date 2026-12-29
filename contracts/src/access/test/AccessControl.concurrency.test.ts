/**
 * Concurrency claims for the admin entry of a role in `AccessControl`.
 *
 * Every case builds a call against one snapshot, lands `_setRoleAdmin` calls,
 * then applies the built call. See `#test-utils/concurrency/types.ts` for why
 * that reproduces a real conflict deterministically.
 *
 * `grantRole` and `revokeRole` pin whether the role has an admin entry and the
 * value it holds. `assertOnlyRole` and `renounceRole` pin neither.
 *
 * SCOPE. A dry replay checks pinned reads and ignores the gas budget, so
 * "pins no read that changed" does not promise that a node lands both calls.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { createConcurrencyHarness } from '#test-utils/concurrency/backend.js';
import { labelledSecret } from '#test-utils/concurrency/parties.js';
import { race } from '#test-utils/concurrency/race.js';
import type {
  Call,
  ConcurrencyHarness,
} from '#test-utils/concurrency/types.js';
import {
  type Caller,
  Contract as MockAccessControl,
} from '../../../artifacts/access/test/mocks/MockAccessControl/contract/index.js';

type PrivateState = Record<string, never>;

type Account = Caller['identifier'];

const keyAccount = (label: string): Account => ({
  is_left: true,
  left: labelledSecret(label),
  right: { bytes: new Uint8Array(32) },
});

const ADMIN = keyAccount('ADMIN');
const HOLDER = keyAccount('HOLDER');
const CANDIDATE = keyAccount('CANDIDATE');

const DEFAULT_ADMIN_ROLE = new Uint8Array(32);
const ROLE = labelledSecret('ROLE');
const OTHER_ROLE = labelledSecret('OTHER_ROLE');
const ADMIN_ROLE = labelledSecret('ADMIN_ROLE');
const NEW_ADMIN_ROLE = labelledSecret('NEW_ADMIN_ROLE');

const MISMATCH = 'mismatch between expected';

const call = (circuitId: string, ...args: unknown[]): Call => ({
  actor: 'anyone',
  circuitId,
  args,
});

const setRoleAdmin = (role: Uint8Array, adminRole: Uint8Array): Call =>
  call('_setRoleAdmin', role, adminRole);

const GRANT = call('grantRole', { identifier: ADMIN }, ROLE, CANDIDATE);
const REVOKE = call('revokeRole', { identifier: ADMIN }, ROLE, HOLDER);
const CHECK = call('assertOnlyRole', { identifier: HOLDER }, ROLE);
const RENOUNCE = call('renounceRole', { identifier: HOLDER }, ROLE, HOLDER);

/** Each managing call with the account it changes, and what that account holds before and after. */
const managingCalls = [
  ['grantRole', GRANT, CANDIDATE, false, true],
  ['revokeRole', REVOKE, HOLDER, true, false],
] as const;

describe.skipIf(isLiveBackend())('AccessControl: concurrency', () => {
  /** `ADMIN` holds `adminRole` and `HOLDER` holds `ROLE`, which has no admin entry. */
  const deploy = async (adminRole: Uint8Array): Promise<ConcurrencyHarness> => {
    const harness = await createConcurrencyHarness<PrivateState>({
      contracts: { anyone: new MockAccessControl<PrivateState>({}) },
      privateState: {},
    });
    await harness.apply(call('_grantRole', adminRole, ADMIN));
    await harness.apply(call('_grantRole', ROLE, HOLDER));
    return harness;
  };

  /** Like {@link deploy}, with `ADMIN_ROLE` stored as the admin of `ROLE`. */
  const deployWithAdminEntry = async (): Promise<ConcurrencyHarness> => {
    const harness = await deploy(ADMIN_ROLE);
    await harness.apply(setRoleAdmin(ROLE, ADMIN_ROLE));
    return harness;
  };

  const holds = (harness: ConcurrencyHarness, account: Account) =>
    harness.apply<boolean>(call('hasRole', ROLE, account));

  describe.each(managingCalls)(
    'an in-flight %s',
    (_, inFlight, account, before, after) => {
      it('is rejected once a role without an admin entry gets another admin', async () => {
        const harness = await deploy(DEFAULT_ADMIN_ROLE);

        expect(
          await race(harness, setRoleAdmin(ROLE, NEW_ADMIN_ROLE), inFlight),
        ).toStrictEqual({
          outcome: 'second-rejected',
          reason: expect.stringContaining(MISMATCH),
        });
        expect(await holds(harness, account)).toBe(before);
      });

      it('is rejected once a role without an admin entry stores the default admin', async () => {
        const harness = await deploy(DEFAULT_ADMIN_ROLE);

        expect(
          await race(harness, setRoleAdmin(ROLE, DEFAULT_ADMIN_ROLE), inFlight),
        ).toStrictEqual({
          outcome: 'second-rejected',
          reason: expect.stringContaining(MISMATCH),
        });
        expect(await holds(harness, account)).toBe(before);
      });

      it('pins no read that storing the same admin again changes', async () => {
        const harness = await deployWithAdminEntry();

        expect(
          await race(harness, setRoleAdmin(ROLE, ADMIN_ROLE), inFlight),
        ).toStrictEqual({ outcome: 'both-landed' });
        expect(await holds(harness, account)).toBe(after);
      });

      it('is rejected while the admin differs and valid once it is changed back', async () => {
        const harness = await deployWithAdminEntry();
        const pending = await harness.build(inFlight, await harness.snapshot());

        await harness.apply(setRoleAdmin(ROLE, NEW_ADMIN_ROLE));
        expect(await harness.attempt(pending)).toStrictEqual({
          outcome: 'rejected',
          reason: expect.stringContaining(MISMATCH),
        });

        await harness.apply(setRoleAdmin(ROLE, ADMIN_ROLE));
        expect(await harness.attempt(pending)).toStrictEqual({
          outcome: 'landed',
        });
        expect(await holds(harness, account)).toBe(after);
      });

      it('pins no read that a new admin of another role changes', async () => {
        const harness = await deploy(DEFAULT_ADMIN_ROLE);

        expect(
          await race(
            harness,
            setRoleAdmin(OTHER_ROLE, NEW_ADMIN_ROLE),
            inFlight,
          ),
        ).toStrictEqual({ outcome: 'both-landed' });
        expect(await holds(harness, account)).toBe(after);
      });
    },
  );

  it.each([
    ['assertOnlyRole', CHECK, true],
    ['renounceRole', RENOUNCE, false],
  ] as const)(
    'an in-flight %s pins no read that a new admin of its role changes',
    async (_, inFlight, after) => {
      const harness = await deploy(DEFAULT_ADMIN_ROLE);

      expect(
        await race(harness, setRoleAdmin(ROLE, NEW_ADMIN_ROLE), inFlight),
      ).toStrictEqual({ outcome: 'both-landed' });
      expect(await holds(harness, HOLDER)).toBe(after);
    },
  );
});
