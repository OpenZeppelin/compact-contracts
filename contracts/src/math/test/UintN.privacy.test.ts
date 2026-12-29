/**
 * Privacy claims for math/UintN, read from its source. The module reads only
 * its arguments and publishes nothing, so whether a call wrapped stays private
 * to the caller.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
  new URL('../UintN.compact', import.meta.url),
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

describe.skipIf(isLiveBackend())('UintN privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare no witness', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
  });

  it('should not disclose', () => {
    expect(linesMatching(/\bdisclose\s*\(/)).toStrictEqual([]);
  });

  // It does not read `x`, so a failure tells nothing about it.
  it('should assert only the shift', () => {
    expect(linesMatching(/\bassert\s*\(/)).toStrictEqual([
      'assert(k < N, "UintN: k must be below N");',
    ]);
  });

  it('should import Fq alone', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([
      'import "./Fq" prefix Fq_;',
    ]);
  });

  it('should export every circuit as pure', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual([
      'wrappingAdd',
      'wrappingSub',
      'shr',
      'unboundedShr',
    ]);
  });

  it('should not export an impure circuit', () => {
    expect(linesMatching(/^export circuit\b/)).toStrictEqual([]);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });

  it('should cast each wrapping select as a whole, outside its arms', () => {
    expect(linesMatching(/^return \((wraps|a < b) \?/)).toStrictEqual([
      'return (wraps ? sum - modulus : sum) as Uint<N>;',
      'return (a < b ? diff + Fq_exp2(N) : diff) as Uint<N>;',
    ]);
  });
});
