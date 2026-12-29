/**
 * Compatibility claims for `AccessControl`.
 *
 * A deployed contract takes a new version of this module by replacing verifier
 * keys. That works only while its ledger layout stays, and its callers keep
 * working only while each circuit keeps its name and parameters. This suite
 * pins both against literals.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX. Revert, or accept deliberately and
 * change the literal in the same commit; post-release it is a migration.
 */

import { describe, expect, it } from 'vitest';
import {
  type CompactTypeInfo,
  type Exhaustive,
  ledgerSlots,
  type NamedCompactType,
  type NameOf,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import type { Circuits } from '../../../artifacts/access/test/mocks/MockAccessControl/contract/index.js';

const BOOLEAN: CompactTypeInfo = { 'type-name': 'Boolean' };
const BYTES_32: CompactTypeInfo = { 'type-name': 'Bytes', length: 32 };

const IDENTIFIER: CompactTypeInfo = {
  'type-name': 'Struct',
  name: 'Either',
  elements: [
    { name: 'is_left', type: BOOLEAN },
    { name: 'left', type: BYTES_32 },
    {
      name: 'right',
      type: {
        'type-name': 'Struct',
        name: 'ContractAddress',
        elements: [{ name: 'bytes', type: BYTES_32 }],
      },
    },
  ],
};

const CALLER: CompactTypeInfo = {
  'type-name': 'Struct',
  name: 'Caller',
  elements: [{ name: 'identifier', type: IDENTIFIER }],
};

const ROLE_ID: NamedCompactType = { name: 'roleId', type: BYTES_32 };
const ACCOUNT: NamedCompactType = { name: 'account', type: IDENTIFIER };

const CIRCUITS: Exhaustive<
  NameOf<Circuits<never>>,
  readonly NamedCompactType[]
> = {
  DEFAULT_ADMIN_ROLE: [],
  hasRole: [ROLE_ID, ACCOUNT],
  assertOnlyRole: [{ name: 'caller', type: CALLER }, ROLE_ID],
  _checkRole: [ROLE_ID, ACCOUNT],
  getRoleAdmin: [ROLE_ID],
  grantRole: [{ name: 'caller', type: CALLER }, ROLE_ID, ACCOUNT],
  revokeRole: [{ name: 'caller', type: CALLER }, ROLE_ID, ACCOUNT],
  renounceRole: [
    { name: 'caller', type: CALLER },
    ROLE_ID,
    { name: 'callerConfirmation', type: IDENTIFIER },
  ],
  _setRoleAdmin: [ROLE_ID, { name: 'adminRole', type: BYTES_32 }],
  _grantRole: [ROLE_ID, ACCOUNT],
  _unsafeGrantRole: [ROLE_ID, ACCOUNT],
  _revokeRole: [ROLE_ID, ACCOUNT],
};

describe('AccessControl compatibility', () => {
  const contractInfo = () =>
    readContractInfo('access/test/mocks/MockAccessControl');

  it('keeps the pinned ledger layout', () => {
    expect(ledgerSlots(contractInfo())).toStrictEqual([
      {
        name: '_operatorRoles',
        index: 0,
        exported: false,
        storage: 'Map',
        key: BYTES_32,
        value: { 'type-name': 'Map', key: IDENTIFIER, value: BOOLEAN },
      },
      {
        name: '_adminRoles',
        index: 1,
        exported: false,
        storage: 'Map',
        key: BYTES_32,
        value: BYTES_32,
      },
    ]);
  });

  it('keeps the pinned name and parameters of every circuit', () => {
    expect(
      Object.fromEntries(
        contractInfo().circuits.map((circuit) => [
          circuit.name,
          circuit.arguments,
        ]),
      ),
    ).toStrictEqual(CIRCUITS);
  });
});
