/**
 * Privacy claims for math/Uint64, read from its source. The module reads its
 * arguments and two witnesses, publishes nothing, and fails only through its
 * own asserts, so what a caller divides or roots stays with the caller.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
  new URL('../Uint64.compact', import.meta.url),
  'utf8',
);

/** Source lines that are code, not comments. */
const CODE_LINES = SOURCE.split('\n')
  .map((line) => line.trim())
  .filter(
    (line) =>
      !line.startsWith('/*') && !line.startsWith('*') && !line.startsWith('//'),
  );

const linesMatching = (pattern: RegExp): string[] =>
  CODE_LINES.filter((line) => pattern.test(line));

describe.skipIf(isLiveBackend())('Uint64 privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare exactly the division and square root witnesses', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([
      'witness wit_Uint64DivRem(a: Uint<64>, b: Uint<64>): DivRem;',
      'witness wit_Uint64Sqrt(n: Uint<64>): Uint<32>;',
    ]);
  });

  it('should not disclose', () => {
    expect(linesMatching(/\bdisclose\s*\(/)).toStrictEqual([]);
  });

  it('should fail only through its own messages', () => {
    const messages = linesMatching(/\bassert\s*\(/).map(
      (line) => line.match(/"([^"]*)"/)?.[1],
    );

    expect(messages).toStrictEqual([
      'Uint64: division by zero',
      'Uint64: invalid remainder',
      'Uint64: invalid quotient',
      'Uint64: sqrt overestimate',
      'Uint64: sqrt underestimate',
    ]);
  });

  it('should export the witness-backed circuits as impure', () => {
    const names = linesMatching(/^export circuit /).map(
      (line) => line.match(/^export circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual(['divRem', 'div', 'rem', 'isMultiple', 'sqrt']);
  });

  it('should export min and max as pure circuits', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual(['min', 'max']);
  });

  it('should call each witness from one circuit only', () => {
    expect(linesMatching(/wit_Uint64DivRem\(/)).toStrictEqual([
      'witness wit_Uint64DivRem(a: Uint<64>, b: Uint<64>): DivRem;',
      'const result = wit_Uint64DivRem(a, b);',
    ]);
    expect(linesMatching(/wit_Uint64Sqrt\(/)).toStrictEqual([
      'witness wit_Uint64Sqrt(n: Uint<64>): Uint<32>;',
      'const root = wit_Uint64Sqrt(n);',
    ]);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });
});
