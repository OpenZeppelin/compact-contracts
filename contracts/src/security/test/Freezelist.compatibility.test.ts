/**
 * Compatibility claims for `Freezelist`: the compiled ledger layout.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX. Revert, or accept deliberately and
 * regenerate in the same commit; post-release it is a migration.
 *
 * PROVENANCE. Recorded under compiler 0.36.0 (language 0.28.0, runtime
 * 0.21.0), the CI compiler.
 */

import { describe, expect, it } from 'vitest';
import {
  ledgerSlots,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';

const IDENTIFIER_TYPE = {
  'type-name': 'Struct',
  name: 'Either',
  elements: [
    { name: 'is_left', type: { 'type-name': 'Boolean' } },
    { name: 'left', type: { 'type-name': 'Bytes', length: 32 } },
    {
      name: 'right',
      type: {
        'type-name': 'Struct',
        name: 'ContractAddress',
        elements: [
          { name: 'bytes', type: { 'type-name': 'Bytes', length: 32 } },
        ],
      },
    },
  ],
};

describe('Freezelist compatibility: published surface', () => {
  it('should keep the pinned ledger layout', () => {
    const info = readContractInfo('security/test/mocks/MockFreezelist');

    expect(ledgerSlots(info)).toStrictEqual([
      {
        name: '_frozen',
        index: 0,
        exported: true,
        storage: 'Set',
        type: IDENTIFIER_TYPE,
      },
    ]);
  });
});
