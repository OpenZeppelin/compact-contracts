/**
 * Privacy claims for math/Fq, read from its source. The module reads only
 * its arguments and publishes nothing, so the value a caller raises stays
 * with the caller.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { codeLines } from '#test-utils/compiler/sourceLines.js';

const SOURCE = readFileSync(new URL('../Fq.compact', import.meta.url), 'utf8');

const CODE_LINES = codeLines(SOURCE);

const linesMatching = (pattern: RegExp): string[] =>
  CODE_LINES.filter((line) => pattern.test(line));

describe.skipIf(isLiveBackend())('Fq privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare no witness', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
  });

  it('should not disclose', () => {
    expect(linesMatching(/\bdisclose\s*\(/)).toStrictEqual([]);
  });

  // The assert reads no `base`, so a failure tells nothing about it.
  it('should assert only the exponent of exp2', () => {
    expect(linesMatching(/\bassert\s*\(/)).toStrictEqual([
      'assert(exponent <= 254, "Fq: exponent must be at most 254");',
    ]);
  });

  it('should import nothing', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([]);
  });

  it('should declare and export no type', () => {
    expect(linesMatching(/\b(struct|enum)\b/)).toStrictEqual([]);
    expect(linesMatching(/^export \{/)).toStrictEqual([]);
  });

  it('should export TWO_INV, pow and exp2 alone, with every circuit pure', () => {
    expect(linesMatching(/\bcircuit\b/)).toStrictEqual([
      'export pure circuit TWO_INV(): Field {',
      'export pure circuit pow(base: Field, exponent: Uint<8>): Field {',
      'pure circuit powStep(base: Field, state: [Uint<8>, Field], weight: Uint<8>): [Uint<8>, Field] {',
      'export pure circuit exp2(exponent: Uint<8>): Field {',
    ]);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });
});
