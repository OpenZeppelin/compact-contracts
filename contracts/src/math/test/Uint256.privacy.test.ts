/**
 * Privacy claims for math/Uint256, read from its source. The module reads
 * only its arguments, declares no witness, publishes nothing, and fails only
 * through its own asserts, so what a caller adds, multiplies or divides stays
 * with the caller.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
  new URL('../Uint256.compact', import.meta.url),
  'utf8',
);

/** Source lines that are code, not comments. */
const CODE_LINES = SOURCE.split('\n')
  .map((line) => line.trim())
  .filter(
    (line) =>
      !line.startsWith('/*') && !line.startsWith('*') && !line.startsWith('//'),
  );

const CODE = CODE_LINES.join('\n');

const linesMatching = (pattern: RegExp): string[] =>
  CODE_LINES.filter((line) => pattern.test(line));

describe.skipIf(isLiveBackend())('Uint256 privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare no witness', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
  });

  it('should import Uint128 and nothing else', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([
      'import "./Uint128" prefix Uint128_;',
    ]);
  });

  it('should not disclose', () => {
    expect(linesMatching(/\bdisclose\s*\(/)).toStrictEqual([]);
  });

  it('should fail only through its own messages', () => {
    // An assert's message may sit on a continuation line, so match across
    // lines: nothing before the message contains a quote.
    const messages = [...CODE.matchAll(/\bassert\([^"]*?"([^"]*)"/g)].map(
      (match) => match[1],
    );

    expect(messages).toStrictEqual([
      'Uint256: addition overflow',
      'Uint256: subtraction underflow',
      'Uint256: invalid product',
      'Uint256: invalid product',
      'Uint256: invalid product',
      'Uint256: invalid product',
      'Uint256: invalid product',
      'Uint256: multiplication overflow',
      'Uint256: multiplication overflow',
      'Uint256: multiplication overflow',
      'Uint256: multiplication overflow',
      'Uint256: invalid product',
      'Uint256: division by zero',
      'Uint256: invalid remainder',
      'Uint256: invalid remainder',
      'Uint256: invalid quotient',
      'Uint256: sqrt overestimate',
      'Uint256: sqrt underestimate',
    ]);
  });

  it('should export every circuit as pure', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual([
      'fromUint128',
      'isZero',
      'eq',
      'lt',
      'lte',
      'gt',
      'gte',
      'min',
      'max',
      'add',
      'sub',
      'mulWide',
      'verifyMulWide',
      'mul',
      'verifyMul',
      'verifyDivRem',
      'verifySqrt',
    ]);
  });

  it('should not export an impure circuit', () => {
    expect(linesMatching(/^export circuit\b/)).toStrictEqual([]);
  });

  it('should never compare whole values in Field', () => {
    // The only Field equation is the bounded one in verifyMulWide; every
    // other Field product is cast back to a Uint before any comparison.
    expect(linesMatching(/== \(product\.hi as Field\)/)).toHaveLength(1);
    expect(
      linesMatching(/\(x as Field\) \* \(y\.hi as Field\)\) as Uint<192>/),
    ).toHaveLength(2);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });
});
