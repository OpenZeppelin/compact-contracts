/**
 * Compatibility claims for `Ownable`.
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
import type { Circuits } from '../../../artifacts/access/test/mocks/MockOwnable/contract/index.js';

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

const CIRCUITS: Exhaustive<
  NameOf<Circuits<never>>,
  readonly NamedCompactType[]
> = {
  initialize: [{ name: 'initialOwner', type: IDENTIFIER }],
  owner: [],
  transferOwnership: [
    { name: 'caller', type: CALLER },
    { name: 'newOwner', type: IDENTIFIER },
  ],
  _unsafeTransferOwnership: [
    { name: 'caller', type: CALLER },
    { name: 'newOwner', type: IDENTIFIER },
  ],
  renounceOwnership: [{ name: 'caller', type: CALLER }],
  assertOnlyOwner: [{ name: 'caller', type: CALLER }],
  _transferOwnership: [{ name: 'newOwner', type: IDENTIFIER }],
  _unsafeUncheckedTransferOwnership: [{ name: 'newOwner', type: IDENTIFIER }],
};

describe('Ownable compatibility', () => {
  const contractInfo = () => readContractInfo('access/test/mocks/MockOwnable');

  it('keeps the pinned ledger layout', () => {
    expect(ledgerSlots(contractInfo())).toStrictEqual([
      {
        name: '_isInitialized',
        index: 0,
        exported: false,
        storage: 'Cell',
        type: BOOLEAN,
      },
      {
        name: '_owner',
        index: 1,
        exported: false,
        storage: 'Cell',
        type: IDENTIFIER,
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
