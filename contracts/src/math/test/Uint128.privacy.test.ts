/**
 * Privacy claims for math/Uint128, read from its source. The module reads
 * only its arguments, declares no witness, publishes nothing, and fails only
 * through its own asserts and the compiler's casts, so what a caller
 * multiplies, divides or roots stays with the caller.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { codeLines } from '#test-utils/compiler/sourceLines.js';

const SOURCE = readFileSync(
  new URL('../Uint128.compact', import.meta.url),
  'utf8',
);

const CODE_LINES = codeLines(SOURCE);

const CODE = CODE_LINES.join('\n');

const linesMatching = (pattern: RegExp): string[] =>
  CODE_LINES.filter((line) => pattern.test(line));

describe.skipIf(isLiveBackend())('Uint128 privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare no witness', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
  });

  it('should import Maybe, UintNCompute<128, 64>, Bits and UintN, and nothing else', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([
      'import { Maybe, some, none } from CompactStandardLibrary;',
      'import { DivRem } from "./utils/UintNCompute"<128, 64>;',
      'import "./utils/UintNCompute"<128, 64> prefix UintNCompute_;',
      'import "./Bits"<128> prefix Bits128_;',
      'import "./Bits"<195> prefix Bits195_;',
      'import "./UintN"<64> prefix U64_;',
      'import "./UintN"<128> prefix U128_;',
    ]);
  });

  it('should use Bits only to split the limbs, the carry and the top bits, and for 2^124', () => {
    expect(linesMatching(/\bBits\d*_\w/)).toStrictEqual([
      'const carry = Bits195_shr<67>(lower as Uint<195>, 128);',
      'const twoPow124 = Bits128_exp2(124) as Uint<0..0x10000000000000000000000000000001>;',
      'const aTop = Bits128_shr<2>(a, 126);',
      'const bTop = Bits128_shr<2>(b, 126);',
      'const high = Bits128_shr<64>(x, 64);',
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
      'Uint128: invalid product',
      'Uint128: invalid product',
      'Uint128: multiplication overflow',
      'Uint128: division by zero',
      'Uint128: division by zero',
      'Uint128: invalid remainder',
      'Uint128: invalid quotient',
      'Uint128: invalid quotient',
      'Uint128: division by zero',
      'Uint128: invalid quotient',
      'Uint128: invalid quotient',
      'Uint128: sqrt overestimate',
      'Uint128: sqrt underestimate',
      'Uint128: invalid limbs',
    ]);
  });

  it('should export every circuit as pure', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual([
      'mul',
      'verifyMul',
      'strictMul',
      'tryMul',
      'divRem',
      'verifyDivRem',
      'div',
      'verifyDiv',
      'rem',
      'sqrt',
      'verifySqrt',
      'toLimbs',
      'verifyLimbs',
    ]);
  });

  it('should not export an impure circuit', () => {
    expect(linesMatching(/^export circuit\b/)).toStrictEqual([]);
  });

  it('should declare Limbs and Uint256, and re-export DivRem', () => {
    expect(linesMatching(/\bstruct\b/)).toStrictEqual([
      'export struct Limbs {',
      'export struct Uint256 {',
    ]);
    expect(linesMatching(/^export \{/)).toStrictEqual(['export { DivRem };']);
  });

  it('should refuse a zero divisor before the long division', () => {
    expect(linesMatching(/\bUintNCompute_\w+\(/)).toStrictEqual([
      'return UintNCompute_divRem(a, b);',
      'return UintNCompute_sqrt(n);',
    ]);
    expect(
      CODE_LINES[CODE_LINES.indexOf('return UintNCompute_divRem(a, b);') - 1],
    ).toBe('assert(b != 0, "Uint128: division by zero");');
  });

  it('should bound every Field product before comparing it', () => {
    expect(linesMatching(/as Field\) \* \(/)).toStrictEqual([
      'assert((a as Field) * (b as Field)',
      'return ((a as Field) * (b as Field)) as Uint<128>;',
      'const product = (exact ? (a as Field) * (b as Field) : (0 as Field)) as Uint<192>;',
      'assert((result.quotient as Field) * (b as Field) + (result.remainder as Field)',
      'const remainder = ((a as Field) - (quotient as Field) * (b as Field)) as Uint<128>;',
    ]);

    // Four products of two operands that may each reach 2^128: one factor
    // is bounded below 2^64 on the line before.
    const narrow = [
      [
        'assert(a < (U64_MAX() + 1) || b < (U64_MAX() + 1), "Uint128: multiplication overflow");',
        'return ((a as Field) * (b as Field)) as Uint<128>;',
      ],
      [
        'const exact = a < (U64_MAX() + 1) || b < (U64_MAX() + 1);',
        'const product = (exact ? (a as Field) * (b as Field) : (0 as Field)) as Uint<192>;',
      ],
      [
        'assert(result.quotient < (U64_MAX() + 1) || b < (U64_MAX() + 1), "Uint128: invalid quotient");',
        'assert((result.quotient as Field) * (b as Field) + (result.remainder as Field)',
      ],
      [
        'assert(quotient < (U64_MAX() + 1) || b < (U64_MAX() + 1), "Uint128: invalid quotient");',
        'const remainder = ((a as Field) - (quotient as Field) * (b as Field)) as Uint<128>;',
      ],
    ];
    expect(
      linesMatching(/< \(U64_MAX\(\) \+ 1\) \|\| b < \(U64_MAX\(\) \+ 1\)/),
    ).toStrictEqual(narrow.map(([guard]) => guard));
    for (const [guard, product] of narrow) {
      expect(CODE_LINES[CODE_LINES.indexOf(guard) + 1]).toBe(product);
    }

    // `tryMul` returns the product only when it was exact and fits.
    const product = CODE_LINES.indexOf(narrow[1][1]);
    expect(CODE_LINES.slice(product + 1, product + 3)).toStrictEqual([
      'const fits = exact && product < (U128_MAX() + 1);',
      'return fits ? some<Uint<128>>(product as Uint<128>) : none<Uint<128>>();',
    ]);

    // The full product: the high limb is bounded by the top bits first.
    const bound = CODE_LINES.indexOf(
      'assert(aTop * bTop * twoPow124 <= product.high',
    );
    expect(linesMatching(/aTop \* bTop \*/)).toHaveLength(1);
    expect(CODE_LINES.slice(bound, bound + 6)).toStrictEqual([
      'assert(aTop * bTop * twoPow124 <= product.high',
      '&& product.high < (aTop + 1) * (bTop + 1) * twoPow124,',
      '"Uint128: invalid product");',
      'assert((a as Field) * (b as Field)',
      '== (product.high as Field) * U128_MODULUS() + (product.low as Field),',
      '"Uint128: invalid product");',
    ]);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });
});
