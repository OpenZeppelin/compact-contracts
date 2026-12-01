/**
 * Privacy claims on the `Freezelist` source: what it discloses, what it
 * asserts and what public state it writes.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
  new URL('../Freezelist.compact', import.meta.url),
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

describe('Freezelist privacy: the disclose surface', () => {
  // `assertNotFrozen` reads through `isFrozen`, so it adds no site.
  it('should disclose only at the three reviewed sites', () => {
    const sites = codeLines(SOURCE).filter((line) =>
      line.includes('disclose('),
    );

    expect(sites).toStrictEqual([
      'return _frozen.member(disclose(canonId));',
      '_frozen.insert(disclose(canonId));',
      '_frozen.remove(disclose(canonId));',
    ]);
  });

  it('should not disclose a witness value directly', () => {
    expect(SOURCE).not.toMatch(/disclose\(\s*wit_/);
  });

  it('should fail its one assert with a fixed message under the module prefix', () => {
    const code = codeLines(SOURCE).join('\n');
    const messages = [
      ...code.matchAll(/\bassert\([^;]*?,\s*"([^"]*)"\s*\);/g),
    ].map(([, message]) => message);

    expect(code.match(/\bassert\(/g) ?? []).toHaveLength(1);
    expect(messages).toStrictEqual(['Freezelist: frozen']);
  });

  it('should write no public state outside the frozen set', () => {
    const ledgerFields = codeLines(SOURCE).filter((line) =>
      /^export (sealed )?ledger /.test(line),
    );

    expect(ledgerFields).toStrictEqual([
      'export ledger _frozen: Set<Identifier>;',
    ]);
  });

  it('should keep the module free of branches and loops', () => {
    const branching = codeLines(SOURCE).filter(
      (line) => /\bif\s*\(/.test(line) || /\bfor\s*\(/.test(line),
    );

    expect(branching).toStrictEqual([]);
  });
});
