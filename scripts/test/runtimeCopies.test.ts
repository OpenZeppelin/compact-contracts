import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT } from '../live/paths.ts';

/**
 * Two copies of a wasm package do not share classes. A state from one copy can
 * fail in the other, or run on a runtime the artifacts were not built for.
 */

/** Each lock entry is headed by its quoted, comma-separated descriptors. */
const ENTRIES = [
  ...readFileSync(path.join(REPO_ROOT, 'yarn.lock'), 'utf8').matchAll(
    /^"(.+)":$/gm,
  ),
].map(([, descriptors]) => descriptors.split(', '));

const copies = (name: string): string[][] =>
  ENTRIES.filter(([descriptor]) => descriptor.startsWith(`${name}@`));

describe('wasm runtime copies', () => {
  it.each([
    '@midnightntwrk/compact-runtime-v1',
    '@midnightntwrk/onchain-runtime-v4',
    '@midnightntwrk/ledger-v9',
  ])('resolves one copy of %s', (name) => {
    expect(copies(name)).toHaveLength(1);
  });

  it('resolves @midnight-ntwrk/compact-runtime only under an alias', () => {
    expect(copies('@midnight-ntwrk/compact-runtime')).toStrictEqual([]);
  });
});
