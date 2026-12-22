/**
 * Privacy claims for math/UintN, read from its source. The module reads only
 * its arguments and publishes nothing, so whether a call wrapped stays private
 * to the caller. Only `pow` can fail, on its result width or its exponent * N bound.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { codeLines } from '#test-utils/compiler/sourceLines.js';

const SOURCE = readFileSync(
  new URL('../UintN.compact', import.meta.url),
  'utf8',
);

const CODE_LINES = codeLines(SOURCE);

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

  it('should assert only the pow bound on exponent * N', () => {
    expect(linesMatching(/\bassert\s*\(/)).toStrictEqual([
      'assert(N * exponent <= 254, "UintN: exponent * N must be at most 254");',
    ]);
  });

  it('should import Bits and nothing else', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([
      'import "./Bits"<N> prefix Bits_;',
    ]);
  });

  it('should export MODULUS, MAX, min, max, wrappingAdd, wrappingSub and pow as pure circuits', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual([
      'MODULUS',
      'MAX',
      'min',
      'max',
      'wrappingAdd',
      'wrappingSub',
      'pow',
    ]);
  });

  it('should not export an impure circuit', () => {
    expect(linesMatching(/^export circuit\b/)).toStrictEqual([]);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });

  // The last line is a step of `pow`: its select is over `Field` values.
  it('should cast each wrapping select as a whole, outside its arms', () => {
    expect(linesMatching(/\?.*\bas\b/)).toStrictEqual([
      'return (wraps ? sum - modulus : sum) as Uint<N>;',
      'return (a < b ? diff + MODULUS() : diff) as Uint<N>;',
      '[acc[1] < exponent ? acc[0] * (base as Field) : acc[0], (acc[1] + 1) as Uint<8>],',
    ]);
  });

  it('should select min and max between the operands, without a cast', () => {
    expect(linesMatching(/\?(?!.*\bas\b)/)).toStrictEqual([
      'return a < b ? a : b;',
      'return a < b ? b : a;',
    ]);
  });
});
