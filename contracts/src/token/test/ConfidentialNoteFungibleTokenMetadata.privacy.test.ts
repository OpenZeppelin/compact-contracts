/**
 * Privacy claims for the ConfidentialNoteFungibleToken core's metadata.
 *
 * The metadata holds three public constants and takes no per-call data, so the
 * claims are on the source: what it discloses, what it declares, and that no
 * circuit but `initialize` writes a field. Most claims read only the metadata
 * part of the core: its four ledger fields and its circuits.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';

const CORE_SOURCE = readFileSync(
  new URL('../ConfidentialNoteFungibleToken.compact', import.meta.url),
  'utf8',
);

/** Source lines with doc and line comments dropped. */
const codeLines = (source: string): string[] =>
  source
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        !line.startsWith('*') &&
        !line.startsWith('/*') &&
        !line.startsWith('//'),
    );

/**
 * The metadata part of the core: from the `_isInitialized` declaration to the
 * end of the `decimals` circuit. Throws if a marker is missing, so an empty
 * slice cannot pass a negative check.
 */
const metadataSource = (source: string): string => {
  const lines = source.split('\n');
  const start = lines.findIndex(
    (line) => line.trim() === 'export ledger _isInitialized: Boolean;',
  );
  const getter = lines.findIndex((line) =>
    line.trim().startsWith('export circuit decimals(): Uint<8> {'),
  );
  const end = lines.findIndex(
    (line, index) => index > getter && line.trim() === '}',
  );
  if (start < 0 || getter < start || end < 0) {
    throw new Error('metadata markers not found in the core source');
  }
  return lines.slice(start, end + 1).join('\n');
};

const CODE = codeLines(metadataSource(CORE_SOURCE));

describe.skipIf(isLiveBackend())(
  'ConfidentialNoteFungibleToken metadata privacy: the disclose surface',
  () => {
    it('should disclose only the three constructor arguments', () => {
      const sites = CODE.filter((line) => line.includes('disclose('));

      expect(sites).toStrictEqual([
        '_name = disclose(name_);',
        '_symbol = disclose(symbol_);',
        '_decimals = disclose(decimals_);',
      ]);
    });

    it('should declare the flag and three sealed fields only', () => {
      const ledgerFields = CODE.filter((line) =>
        /^export (sealed )?ledger /.test(line),
      );

      expect(ledgerFields).toStrictEqual([
        'export ledger _isInitialized: Boolean;',
        'export sealed ledger _name: Opaque<"string">;',
        'export sealed ledger _symbol: Opaque<"string">;',
        'export sealed ledger _decimals: Uint<8>;',
      ]);
    });

    // Reads the whole core: no note circuit writes a metadata field either.
    it('should write each field at one site', () => {
      const writes = codeLines(CORE_SOURCE).filter((line) =>
        /^_(isInitialized|name|symbol|decimals) = /.test(line),
      );

      expect(writes).toStrictEqual([
        '_isInitialized = true;',
        '_name = disclose(name_);',
        '_symbol = disclose(symbol_);',
        '_decimals = disclose(decimals_);',
      ]);
    });

    it('should assert only the two init reasons', () => {
      const reasons = new Set(
        [
          ...CODE.join('\n').matchAll(
            /"ConfidentialNoteFungibleToken: ([^"]+)"/g,
          ),
        ].map((match) => match[1]),
      );

      expect(reasons).toStrictEqual(
        new Set(['contract already initialized', 'contract not initialized']),
      );
    });

    it("should keep the core's metadata free of branches and loops", () => {
      const branching = CODE.filter(
        (line) => /\bif\s*\(/.test(line) || /\bfor\s*\(/.test(line),
      );

      expect(branching).toStrictEqual([]);
    });
  },
);
