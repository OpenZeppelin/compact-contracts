import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';

const EXTENSION_SOURCE = readFileSync(
  new URL('../ConfidentialNoteFungibleTokenDelivery.compact', import.meta.url),
  'utf8',
);

/** Source lines that are code, not doc comments. */
const codeLines = (source: string): string[] =>
  source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('*') && !line.startsWith('//'));

// ---------------------------------------------------------------------------
// The disclose surface
// ---------------------------------------------------------------------------

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleTokenDelivery privacy: the disclose surface',
  () => {
    // Every crossing of the privacy boundary is one `disclose()`. Pinning the
    // exact set means a new one fails a test instead of relying on review.
    it('should disclose only at the reviewed site', () => {
      const sites = codeLines(EXTENSION_SOURCE).filter((line) =>
        line.includes('disclose('),
      );

      expect(sites).toStrictEqual([
        '_deliveries.pushFront(disclose(delivery));',
      ]);
    });

    it('should not disclose a witness value directly', () => {
      expect(EXTENSION_SOURCE).not.toMatch(/disclose\(\s*wit_/);
    });

    it('should write no public state outside the deliveries list', () => {
      const ledgerFields = codeLines(EXTENSION_SOURCE).filter((line) =>
        /^export (sealed )?ledger /.test(line),
      );

      expect(ledgerFields).toStrictEqual([
        'export ledger _deliveries: List<Delivery>;',
      ]);
    });

    // A conditional push would make the entry count a private predicate's
    // shadow. The pads' two `?:` live in `math/UintN`, both arms `Field`
    // arithmetic.
    it('should keep the extension free of branches and loops', () => {
      const branching = codeLines(EXTENSION_SOURCE).filter(
        (line) => /\bif\s*\(/.test(line) || /\bfor\s*\(/.test(line),
      );

      expect(branching).toStrictEqual([]);
    });
  },
);
