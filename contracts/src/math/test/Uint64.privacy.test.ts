/**
 * Privacy claims for math/Uint64, read from its source. The module reads only
 * its arguments, declares no witness, publishes nothing, and fails only
 * through its own asserts and the compiler's casts, so what a caller divides
 * or roots stays with the caller.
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

  it('should declare no witness', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
  });

  it('should import nothing', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([]);
  });

  it('should not disclose', () => {
    expect(linesMatching(/\bdisclose\s*\(/)).toStrictEqual([]);
  });

  it('should fail only through its own messages and casts', () => {
    const messages = linesMatching(/\bassert\s*\(/).map(
      (line) => line.match(/"([^"]*)"/)?.[1],
    );

    expect(messages).toStrictEqual([
      'Uint64: division by zero',
      'Uint64: division by zero',
      'Uint64: invalid remainder',
      'Uint64: invalid quotient',
      'Uint64: division by zero',
      'Uint64: invalid quotient',
      'Uint64: sqrt overestimate',
      'Uint64: sqrt underestimate',
    ]);
  });

  it('should export every circuit as pure', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual([
      'divRem',
      'verifyDivRem',
      'div',
      'verifyDiv',
      'rem',
      'sqrt',
      'verifySqrt',
      'min',
      'max',
    ]);
  });

  it('should not export an impure circuit', () => {
    expect(linesMatching(/^export circuit\b/)).toStrictEqual([]);
  });

  it('should keep the long-division state private', () => {
    expect(linesMatching(/\bstruct Division\b/)).toStrictEqual([
      'struct Division {',
    ]);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });
});
