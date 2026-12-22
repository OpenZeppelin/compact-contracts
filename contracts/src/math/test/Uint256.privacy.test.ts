/**
 * Privacy claims for math/Uint256, read from its source. The module reads
 * only its arguments, declares no witness, publishes nothing, and fails only
 * through its own asserts and those of the `Uint128` product check it calls,
 * so what a caller adds, multiplies or divides stays with the caller.
 */

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { codeLines } from '#test-utils/compiler/sourceLines.js';

const SOURCE = readFileSync(
  new URL('../Uint256.compact', import.meta.url),
  'utf8',
);

const CODE_LINES = codeLines(SOURCE);

const CODE = CODE_LINES.join('\n');

const linesMatching = (pattern: RegExp): string[] =>
  CODE_LINES.filter((line) => pattern.test(line));

/** The code lines of the circuit declared by `signature`, through its closing brace. */
const circuitLines = (signature: string): string[] => {
  const start = CODE_LINES.indexOf(signature);
  return start < 0
    ? []
    : CODE_LINES.slice(start, CODE_LINES.indexOf('}', start) + 1);
};

describe.skipIf(isLiveBackend())('Uint256 privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare no witness', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
  });

  it('should import degradeToTransient, Uint128, Bits and UintN, and nothing else', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([
      'import { degradeToTransient } from CompactStandardLibrary;',
      'import { Uint256 } from "./Uint128";',
      'import "./Uint128" prefix Uint128_;',
      'import "./Bits"<128> prefix Bits128_;',
      'import "./UintN"<128> prefix U128_;',
    ]);
  });

  it('should re-export the Uint256 type and export no struct but DivRem', () => {
    expect(linesMatching(/^export \{/)).toStrictEqual(['export { Uint256 };']);
    expect(linesMatching(/\bstruct\b/)).toStrictEqual([
      'export struct DivRem {',
      'struct SqrtState {',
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

    expect(linesMatching(/\bassert\s*\(/)).toHaveLength(messages.length);
    expect(messages).toStrictEqual([
      'Uint256: addition overflow',
      'Uint256: subtraction underflow',
      'Uint256: multiplication overflow',
      'Uint256: multiplication overflow',
      'Uint256: multiplication overflow',
      'Uint256: invalid product',
      'Uint256: invalid product',
      'Uint256: invalid product',
      'Uint256: division by zero',
      'Uint256: invalid remainder',
      'Uint256: invalid remainder',
      'Uint256: invalid quotient',
      'Uint256: sqrt overestimate',
      'Uint256: sqrt underestimate',
      'Uint256: field limbs exceed modulus',
      'Uint256: invalid field limbs',
      'Uint256: value exceeds field modulus',
      'Uint256: invalid bytes',
      'Uint256: invalid bytes',
      'Uint256: invalid bytes',
    ]);
  });

  it('should export every circuit as pure', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual([
      'lt',
      'lte',
      'gt',
      'gte',
      'min',
      'max',
      'add',
      'sub',
      'strictMul',
      'verifyStrictMul',
      'verifyDivRem',
      'sqrt',
      'verifySqrt',
      'into',
      'into',
      'verifyFromField',
      'toField',
      'toLeBytes32',
      'verifyLeBytes32',
      'toBeBytes32',
      'verifyBeBytes32',
      'fromLeBytes32',
      'fromBeBytes32',
    ]);
  });

  it('should not export an impure circuit', () => {
    expect(linesMatching(/^export circuit\b/)).toStrictEqual([]);
  });

  it('should bound every Field value below the modulus', () => {
    // Every use of Field arithmetic, in order: `sqrt` (three lines, below
    // 2^193), `verifyFromField` and `toField` (limbs below the modulus),
    // `verifyLeBytes32` (31 bytes), and `verifyBeBytes32`, `sumBeBytes` and
    // `fromLeBytes16` (16 bytes at a time).
    expect(linesMatching(/\bas Field\b/)).toStrictEqual([
      'const rest = (((n.high - high * high) as Field) * U128_MODULUS() + (n.low as Field)) as Uint<193>;',
      'const twiceHigh = ((high as Field) * Bits128_exp2(65)) as Uint<129>;',
      'return ((high as Field) * Bits128_exp2(64) + (low as Field)) as Uint<128>;',
      'assert((x.high as Field) * U128_MODULUS() + (x.low as Field) == f,',
      'return (x.high as Field) * U128_MODULUS() + (x.low as Field);',
      'const highRest = (x.high as Field) - (topByte as Field) * (twoPow120 as Field);',
      'assert(highRest * U128_MODULUS() + (x.low as Field) == degradeToTransient(bytes),',
      'assert(sumBeBytes(slice<16>(bytes, 0)) == (x.high as Field)',
      '&& sumBeBytes(slice<16>(bytes, 16)) == (x.low as Field),',
      'return fold((acc: Field, byte: Uint<8>): Field => acc * 256 + (byte as Field),',
      '0 as Field,',
      '[acc[0] + (byte as Field) * acc[1], acc[1] * 256],',
      '[0 as Field, 1 as Field],',
    ]);
  });

  it('should bound the limbs below the modulus before joining them in Field', () => {
    expect(
      circuitLines(
        'export pure circuit verifyFromField(f: Field, x: Uint256): [] {',
      ),
    ).toStrictEqual([
      'export pure circuit verifyFromField(f: Field, x: Uint256): [] {',
      'assert(lt(x, FIELD_MODULUS()), "Uint256: field limbs exceed modulus");',
      'assert((x.high as Field) * U128_MODULUS() + (x.low as Field) == f,',
      '"Uint256: invalid field limbs");',
      '}',
    ]);
    expect(
      circuitLines('export pure circuit toField(x: Uint256): Field {'),
    ).toStrictEqual([
      'export pure circuit toField(x: Uint256): Field {',
      'assert(lt(x, FIELD_MODULUS()), "Uint256: value exceeds field modulus");',
      'return (x.high as Field) * U128_MODULUS() + (x.low as Field);',
      '}',
    ]);
  });

  // `degradeToTransient` drops byte 31, so that byte needs its own check.
  it('should check the top byte apart from the 31 bytes compared in Field', () => {
    expect(linesMatching(/\bdegradeToTransient\(/)).toHaveLength(1);
    expect(
      circuitLines(
        'export pure circuit verifyLeBytes32(x: Uint256, bytes: Bytes<32>): [] {',
      ),
    ).toStrictEqual([
      'export pure circuit verifyLeBytes32(x: Uint256, bytes: Bytes<32>): [] {',
      'const twoPow120 = Bits128_exp2(120) as Uint<0..0x1000000000000000000000000000001>;',
      'const topByte = bytes[31];',
      'assert(topByte * twoPow120 <= x.high && x.high < (topByte + 1) * twoPow120,',
      '"Uint256: invalid bytes");',
      'const highRest = (x.high as Field) - (topByte as Field) * (twoPow120 as Field);',
      'assert(highRest * U128_MODULUS() + (x.low as Field) == degradeToTransient(bytes),',
      '"Uint256: invalid bytes");',
      '}',
    ]);
  });

  it('should compare big-endian bytes 16 at a time, one half per limb', () => {
    expect(
      circuitLines(
        'export pure circuit verifyBeBytes32(x: Uint256, bytes: Vector<32, Uint<8>>): [] {',
      ),
    ).toStrictEqual([
      'export pure circuit verifyBeBytes32(x: Uint256, bytes: Vector<32, Uint<8>>): [] {',
      'assert(sumBeBytes(slice<16>(bytes, 0)) == (x.high as Field)',
      '&& sumBeBytes(slice<16>(bytes, 16)) == (x.low as Field),',
      '"Uint256: invalid bytes");',
      '}',
    ]);
    expect(
      linesMatching(/\bcircuit (sumBeBytes|fromLeBytes16)\b/),
    ).toStrictEqual([
      'pure circuit sumBeBytes(bytes: Vector<16, Uint<8>>): Field {',
      'pure circuit fromLeBytes16(bytes: Vector<16, Uint<8>>): Uint<128> {',
    ]);
  });

  it('should assert that every cross term fits before using it', () => {
    const calls = CODE_LINES.flatMap((line, index) =>
      /\bUint128_tryMul\(/.test(line) ? [[line, CODE_LINES[index + 1]]] : [],
    );

    expect(calls).toStrictEqual([
      [
        'const cross = Uint128_tryMul(limb, value.high);',
        'assert(cross.is_some, "Uint256: multiplication overflow");',
      ],
      [
        'const cross = Uint128_tryMul(limb, value.high);',
        'assert(cross.is_some, "Uint256: invalid product");',
      ],
    ]);
  });

  it('should leave every other product of two limbs to Uint128', () => {
    expect(linesMatching(/\bUint128_(mul|verifyMul|sqrt)\(/)).toStrictEqual([
      'const lowProduct = Uint128_mul(limb, value.low);',
      'Uint128_verifyMul(limb, value.low,',
      'const high = Uint128_sqrt(n.high);',
      'Uint128_verifyMul(root, root, square);',
    ]);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });
});
