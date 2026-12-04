/**
 * Privacy claims for math/Uint128, read from its source. The module reads its
 * arguments and three witnesses, publishes nothing, and fails only through
 * its own asserts and the compiler's range checks, so what a caller
 * multiplies, divides or roots stays with the caller.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
  new URL('../Uint128.compact', import.meta.url),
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

describe.skipIf(isLiveBackend())('Uint128 privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare exactly the split, division and square root witnesses', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([
      'witness wit_Uint128Halves(x: Uint<128>): Halves;',
      'witness wit_Uint128DivRem(a: Uint<128>, b: Uint<128>): DivRem;',
      'witness wit_Uint128Sqrt(n: Uint<128>): Uint<64>;',
    ]);
  });

  it('should not disclose', () => {
    expect(linesMatching(/\bdisclose\s*\(/)).toStrictEqual([]);
  });

  it('should fail only through its own messages and casts', () => {
    const messages = linesMatching(/\bassert\s*\(/).map(
      (line) => line.match(/"([^"]*)"/)?.[1],
    );

    expect(messages).toStrictEqual([
      'Uint128: invalid halves',
      'Uint128: division by zero',
      'Uint128: invalid remainder',
      'Uint128: invalid quotient',
      'Uint128: invalid quotient',
      'Uint128: sqrt overestimate',
      'Uint128: sqrt underestimate',
    ]);
  });

  it('should export the witness-backed circuits as impure', () => {
    const names = linesMatching(/^export circuit /).map(
      (line) => line.match(/^export circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual([
      'halves',
      'mulChecked',
      'divRem',
      'div',
      'rem',
      'isMultiple',
      'sqrt',
    ]);
  });

  it('should export min and max as pure circuits', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual(['min', 'max']);
  });

  it('should call each witness from one circuit only', () => {
    expect(linesMatching(/wit_Uint128Halves\(/)).toStrictEqual([
      'witness wit_Uint128Halves(x: Uint<128>): Halves;',
      'const result = wit_Uint128Halves(x);',
    ]);
    expect(linesMatching(/wit_Uint128DivRem\(/)).toStrictEqual([
      'witness wit_Uint128DivRem(a: Uint<128>, b: Uint<128>): DivRem;',
      'const result = wit_Uint128DivRem(a, b);',
    ]);
    expect(linesMatching(/wit_Uint128Sqrt\(/)).toStrictEqual([
      'witness wit_Uint128Sqrt(n: Uint<128>): Uint<64>;',
      'const root = wit_Uint128Sqrt(n);',
    ]);
  });

  it('should bound the quotient before recombining in Field', () => {
    const bound = CODE_LINES.findIndex((line) =>
      /quotient \* bh\.hi < 18446744073709551616/.test(line),
    );
    const recombine = CODE_LINES.findIndex((line) =>
      /const product = /.test(line),
    );

    expect(bound).toBeGreaterThan(-1);
    expect(recombine).toBeGreaterThan(bound);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });
});
