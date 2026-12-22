/**
 * Privacy claims for math/Uint64, read from its source. The module reads only
 * its arguments, declares no witness, publishes nothing, and fails only
 * through its own asserts and the compiler's casts, so what a caller divides
 * or roots stays with the caller.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { codeLines } from '#test-utils/compiler/sourceLines.js';

const SOURCE = readFileSync(
  new URL('../Uint64.compact', import.meta.url),
  'utf8',
);

const CODE_LINES = codeLines(SOURCE);

const CODE = CODE_LINES.join('\n');

const linesMatching = (pattern: RegExp): string[] =>
  CODE_LINES.filter((line) => pattern.test(line));

describe.skipIf(isLiveBackend())('Uint64 privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare no witness', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
  });

  it('should import UintNCompute<64, 32> and nothing else', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([
      'import { DivRem } from "./utils/UintNCompute"<64, 32>;',
      'import "./utils/UintNCompute"<64, 32> prefix UintNCompute_;',
    ]);
  });

  it('should not disclose', () => {
    expect(linesMatching(/\bdisclose\s*\(/)).toStrictEqual([]);
  });

  it('should fail only through its own messages and casts', () => {
    // An assert's message may sit on a continuation line, so match across
    // lines: nothing before the message contains a quote.
    const messages = [...CODE.matchAll(/\bassert\([^"]*?"([^"]*)"/g)].map(
      (match) => match[1],
    );

    expect(linesMatching(/\bassert\s*\(/)).toHaveLength(messages.length);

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
    ]);
  });

  it('should not export an impure circuit', () => {
    expect(linesMatching(/^export circuit\b/)).toStrictEqual([]);
  });

  it('should re-export DivRem and declare no type of its own', () => {
    expect(linesMatching(/^export \{/)).toStrictEqual(['export { DivRem };']);
    expect(linesMatching(/\bstruct\b/)).toStrictEqual([]);
  });

  it('should refuse a zero divisor before the long division', () => {
    expect(linesMatching(/\bUintNCompute_\w+\(/)).toStrictEqual([
      'return UintNCompute_divRem(a, b);',
      'return UintNCompute_sqrt(n);',
    ]);
    expect(
      CODE_LINES[CODE_LINES.indexOf('return UintNCompute_divRem(a, b);') - 1],
    ).toBe('assert(b != 0, "Uint64: division by zero");');
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });
});
