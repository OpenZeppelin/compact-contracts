/**
 * Privacy claims for math/Uint256, read from its source. The module reads
 * only its arguments, declares no witness, publishes nothing, and fails only
 * through its own asserts and those of the `Uint128` product check it calls,
 * so what a caller adds, multiplies, divides or converts stays with the
 * caller.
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

/**
 * The code lines of the exported circuit `name`, from its header to its
 * closing brace. Throws if a marker is missing, so an empty slice cannot
 * pass a check.
 */
const circuitLines = (name: string): string[] => {
  const start = CODE_LINES.findIndex((line) =>
    line.startsWith(`export pure circuit ${name}(`),
  );
  const end = CODE_LINES.findIndex(
    (line, index) => index > start && line === '}',
  );
  if (start < 0 || end < 0) {
    throw new Error(`circuit ${name} not found in the source`);
  }
  return CODE_LINES.slice(start, end + 1);
};

describe.skipIf(isLiveBackend())('Uint256 privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare no witness', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
  });

  it('should import Uint128 and nothing else', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([
      'import { Uint256 } from "./Uint128";',
      'import "./Uint128" prefix Uint128_;',
    ]);
  });

  it('should re-export the Uint256 type and declare only DivRem', () => {
    expect(linesMatching(/^export \{/)).toStrictEqual(['export { Uint256 };']);
    expect(linesMatching(/^export struct\b/)).toStrictEqual([
      'export struct DivRem {',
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
      'Uint256: value exceeds field modulus',
      'Uint256: field limbs exceed modulus',
      'Uint256: invalid field limbs',
      'Uint256: invalid bytes',
    ]);
  });

  it('should export every circuit as pure', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual([
      'fromUint128',
      'toBytes32',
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
      'mulChecked',
      'verifyMulChecked',
      'verifyDivRem',
      'verifySqrt',
      'toField',
      'fromField',
      'verifyFromField',
      'verifyToBytes32',
    ]);
  });

  it('should not export an impure circuit', () => {
    expect(linesMatching(/^export circuit\b/)).toStrictEqual([]);
  });

  it('should bound every Field equation before it', () => {
    // The full product of two limbs is checked in Uint128. The only Field
    // equation here, in verifyFromField, follows the bound of the limbs
    // below the modulus, inside the same circuit. Every Field product here
    // is a cross term cast back to a Uint before any comparison.
    const equation = /as Field\) ==/;
    expect(linesMatching(equation)).toHaveLength(1);
    const body = circuitLines('verifyFromField');
    const guardAt = body.findIndex((line) =>
      /^assert\(ltModulus\(x\), "Uint256: field limbs/.test(line),
    );
    const equationAt = body.findIndex((line) => equation.test(line));
    expect(guardAt).toBeGreaterThan(0);
    expect(equationAt).toBeGreaterThan(guardAt);
    const products = linesMatching(/as Field\) \* \(/);
    expect(products).toHaveLength(2);
    for (const product of products) {
      expect(product).toMatch(/\) as Uint<192>;$/);
    }
    expect(linesMatching(/\bUint128_verifyMul\(/)).toHaveLength(2);
  });

  it('should contain no if or for statement', () => {
    expect(linesMatching(/\b(if|for)\s*\(/)).toStrictEqual([]);
  });
});
