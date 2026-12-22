/**
 * Privacy claims for math/utils/UintNCompute, read from its source. The
 * module reads only its arguments, publishes nothing and asserts only its
 * sizes, so what a caller divides or roots stays with the caller.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { codeLines } from '#test-utils/compiler/sourceLines.js';

const SOURCE = readFileSync(
  new URL('../UintNCompute.compact', import.meta.url),
  'utf8',
);

const CODE_LINES = codeLines(SOURCE);

const linesMatching = (pattern: RegExp): string[] =>
  CODE_LINES.filter((line) => pattern.test(line));

describe.skipIf(isLiveBackend())(
  'UintNCompute privacy: the module surface',
  () => {
    it('should declare no ledger state', () => {
      expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
    });

    it('should declare no witness', () => {
      expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
    });

    it('should not disclose', () => {
      expect(linesMatching(/\bdisclose\s*\(/)).toStrictEqual([]);
    });

    // The assert reads only sizes, so a failure tells nothing about an operand.
    it('should assert only that H is N / 2, once per exported circuit', () => {
      expect(linesMatching(/\bassert\s*\(/)).toStrictEqual([
        'assert(H + H == N, "UintNCompute: H must be N / 2");',
        'assert(H + H == N, "UintNCompute: H must be N / 2");',
      ]);
    });

    it('should import Bits and nothing else', () => {
      expect(linesMatching(/^import\b/)).toStrictEqual([
        'import "../Bits"<N> prefix Bits_;',
      ]);
    });

    it('should export the DivRem struct and no other type', () => {
      expect(linesMatching(/\b(struct|enum)\b/)).toStrictEqual([
        'export struct DivRem {',
        'struct DivState {',
        'struct SqrtState {',
      ]);
      expect(linesMatching(/^export \{/)).toStrictEqual([]);
    });

    it('should export divRem and sqrt alone, with every circuit pure', () => {
      expect(linesMatching(/\bcircuit\b/)).toStrictEqual([
        'export pure circuit divRem(a: Uint<N>, b: Uint<N>): DivRem {',
        'pure circuit divHalf<#D, #W>(b: Uint<D>, state: DivState, enabled: Boolean): DivState {',
        'pure circuit divStep<#D, #W>(b: Uint<D>, state: DivState, enabled: Boolean): DivState {',
        'export pure circuit sqrt(n: Uint<N>): Uint<H> {',
        'pure circuit sqrtStep(n: Uint<N>, state: SqrtState): SqrtState {',
      ]);
    });

    it('should contain no if or for statement', () => {
      expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
    });
  },
);
