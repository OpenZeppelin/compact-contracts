/**
 * Privacy claims for math/UintN, read from its source. The module reads only
 * its arguments, declares no witness and publishes nothing, so the operands,
 * the result and whether a call wrapped stay with the caller. It fails only
 * through its own asserts and the compiler's casts.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { codeLines } from '#test-utils/compiler/sourceLines.js';
import { FIELD_MODULUS } from '#test-utils/fixtures/math.js';

const SOURCE = readFileSync(
  new URL('../UintN.compact', import.meta.url),
  'utf8',
);

const CODE_LINES = codeLines(SOURCE);

const CODE = CODE_LINES.join('\n');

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

  it('should fail only through its own messages', () => {
    // An assert's message may sit on a continuation line, so match across
    // lines: nothing before the message contains a quote.
    const messages = [...CODE.matchAll(/\bassert\([^"]*?"([^"]*)"/g)].map(
      (match) => match[1],
    );

    expect(linesMatching(/\bassert\s*\(/)).toHaveLength(messages.length);
    expect(messages).toStrictEqual([
      'UintN: subtraction underflow',
      'UintN: multiplication overflow',
      'UintN: N must be at most 128',
      'UintN: invalid product',
      'UintN: invalid product',
      'UintN: division by zero',
      'UintN: division by zero',
      'UintN: invalid remainder',
      'UintN: invalid quotient',
      'UintN: invalid quotient',
      'UintN: division by zero',
      'UintN: invalid quotient',
      'UintN: invalid quotient',
      'UintN: sqrt overestimate',
      'UintN: sqrt underestimate',
      'UintN: k must be below N',
    ]);
  });

  it('should import Fq and Maybe, and nothing else', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([
      'import { Maybe, some, none } from CompactStandardLibrary;',
      'import "./Fq" prefix Fq_;',
    ]);
  });

  it('should export WideUint and DivRem, and declare no other type', () => {
    expect(linesMatching(/\b(struct|enum)\b/)).toStrictEqual([
      'export struct WideUint {',
      'export struct DivRem {',
    ]);
    expect(linesMatching(/^export \{/)).toStrictEqual([]);
  });

  it('should export every circuit as pure', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual([
      'MAX',
      'min',
      'max',
      'add',
      'sub',
      'wrappingAdd',
      'wrappingSub',
      'mul',
      'tryMul',
      'wideningMul',
      'verifyWideningMul',
      'divRem',
      'verifyDivRem',
      'div',
      'verifyDiv',
      'rem',
      'pow',
      'sqrt',
      'verifySqrt',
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

  it('should select min and max between the operands, without a cast', () => {
    expect(linesMatching(/^return a < b \?/)).toStrictEqual([
      'return a < b ? a : b;',
      'return a < b ? b : a;',
    ]);
  });

  // A product of two Uint<N> can wrap the field from N = 128 up.
  it('should bound every Field product of two operands before using it', () => {
    expect(
      linesMatching(
        /\((a|quotient|result\.quotient) as Field\) \* \(b as Field\)/,
      ),
    ).toStrictEqual([
      'return ((a as Field) * (b as Field)) as Uint<N>;',
      'const product = exact ? (a as Field) * (b as Field) : 0 as Field;',
      'assert((a as Field) * (b as Field)',
      'assert((result.quotient as Field) * (b as Field) + (result.remainder as Field) == (a as Field),',
      'const remainder = ((a as Field) - (quotient as Field) * (b as Field)) as Uint<N>;',
    ]);

    // One bound per product, in the same order.
    expect(
      linesMatching(/\b(isExact<\d+>\(|highFits\(a, b, product)/),
    ).toStrictEqual([
      'assert(isExact<254>(a, b), "UintN: multiplication overflow");',
      'const exact = isExact<248>(a, b);',
      'assert(N <= 127 || highFits(a, b, product.high), "UintN: invalid product");',
      'assert(isExact<254>(result.quotient, b), "UintN: invalid quotient");',
      'assert(isExact<254>(quotient, b), "UintN: invalid quotient");',
    ]);
  });

  // The cube of the largest `Uint<85>` wraps the field.
  it('should multiply three factors at once in pow up to 84 bits only', () => {
    expect(CODE).toContain(
      [
        'N <= 84 ? ((power as Field) * (power as Field) * (factor as Field)) as Uint<N>',
        ': mul(mul(power, power), factor)',
      ].join('\n'),
    );
    expect(((1n << 84n) - 1n) ** 3n < FIELD_MODULUS).toBe(true);
    expect(((1n << 85n) - 1n) ** 3n > FIELD_MODULUS).toBe(true);
  });
});
