/**
 * Privacy claims for math/Uint256, read from its source. The module reads
 * only its arguments, publishes nothing and has no failure path.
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

const linesMatching = (pattern: RegExp): string[] =>
  CODE_LINES.filter((line) => pattern.test(line));

describe.skipIf(isLiveBackend())('Uint256 privacy: the module surface', () => {
  it('should declare no ledger state', () => {
    expect(linesMatching(/\bledger\b/)).toStrictEqual([]);
  });

  it('should declare no witness', () => {
    expect(linesMatching(/\bwitness\b/)).toStrictEqual([]);
  });

  it('should not disclose', () => {
    expect(linesMatching(/\bdisclose\s*\(/)).toStrictEqual([]);
  });

  it('should not assert', () => {
    expect(linesMatching(/\bassert\s*\(/)).toStrictEqual([]);
  });

  it('should import the type from Uint128 and nothing else', () => {
    expect(linesMatching(/^import\b/)).toStrictEqual([
      'import { Uint256 } from "./Uint128";',
    ]);
  });

  it('should re-export the Uint256 type and declare no struct', () => {
    expect(linesMatching(/^export \{/)).toStrictEqual(['export { Uint256 };']);
    expect(linesMatching(/^export struct\b/)).toStrictEqual([]);
  });

  it('should export toBytes32 as a pure circuit', () => {
    const names = linesMatching(/^export pure circuit /).map(
      (line) => line.match(/^export pure circuit (\w+)/)?.[1],
    );

    expect(names).toStrictEqual(['toBytes32']);
  });

  it('should not export an impure circuit', () => {
    expect(linesMatching(/^export circuit\b/)).toStrictEqual([]);
  });
});
