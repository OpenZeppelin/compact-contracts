/**
 * Privacy claims for math/Bits, read from its source. The module reads only
 * its arguments and publishes nothing, so the value a caller shifts stays
 * with the caller.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { codeLines } from '#test-utils/compiler/sourceLines.js';

const SOURCE = readFileSync(
  new URL('../Bits.compact', import.meta.url),
  'utf8',
);

const CODE_LINES = codeLines(SOURCE);

const linesMatching = (pattern: RegExp): string[] =>
  CODE_LINES.filter((line) => pattern.test(line));

describe.skipIf(isLiveBackend())('Bits privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare no witness', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
  });

  it('should not disclose', () => {
    expect(linesMatching(/\bdisclose\s*\(/)).toStrictEqual([]);
  });

  // Neither assert reads `x`, so a failure tells nothing about it.
  it('should assert only the widths, the shift and the exponent', () => {
    expect(linesMatching(/\bassert\s*\(/)).toStrictEqual([
      'assert(R + k >= N, "Bits: R must be at least N - k");',
      'assert(k <= 254, "Bits: k must be at most 254");',
    ]);
  });

  it('should import nothing', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([]);
  });

  it('should declare the state of shr alone and export no type', () => {
    expect(linesMatching(/\b(struct|enum)\b/)).toStrictEqual([
      'struct ShrState {',
    ]);
    expect(linesMatching(/^export \{/)).toStrictEqual([]);
  });

  it('should export HALF, shr and exp2 alone, with every circuit pure', () => {
    expect(linesMatching(/\bcircuit\b/)).toStrictEqual([
      'export pure circuit HALF(): Field {',
      'export pure circuit shr<#R>(x: Uint<N>, k: Uint<8>): Uint<R> {',
      'pure circuit shrStep(state: ShrState, k: Uint<8>): ShrState {',
      'export pure circuit exp2(k: Uint<8>): Field {',
    ]);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });
});
