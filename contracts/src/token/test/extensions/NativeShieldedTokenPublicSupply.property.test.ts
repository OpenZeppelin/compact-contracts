import {
  defineSimulators,
  isLiveBackend,
  simulator,
} from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import * as MockNativeShieldedTokenFamilyPublicSupply from '../../extensions/test/artifacts/MockNativeShieldedTokenFamilyPublicSupply/contract/index.js';
import * as MockNativeShieldedTokenPublicSupply from '../../extensions/test/artifacts/MockNativeShieldedTokenPublicSupply/contract/index.js';

const {
  MockNativeShieldedTokenFamilyPublicSupply:
    NativeShieldedTokenFamilyPublicSupplySimulator,
  MockNativeShieldedTokenPublicSupply: NativeShieldedTokenPublicSupplySimulator,
} = defineSimulators({
  MockNativeShieldedTokenFamilyPublicSupply: simulator(
    MockNativeShieldedTokenFamilyPublicSupply,
  ),
  MockNativeShieldedTokenPublicSupply: simulator(
    MockNativeShieldedTokenPublicSupply,
  ),
});

// Property-based invariant fuzzing over random mint/burn op sequences for the
// supply extension. Both flavors are covered in one file: the scalar
// `NativeShieldedTokenPublicSupply` and the per-domain `NativeShieldedTokenFamilyPublicSupply`.
// Both delegate to the shared `NativeShieldedTokenPublicSupplyCore`, so the core
// accounting is exercised transitively through each.
//
// Conservation (burned <= minted) is respected by construction: each op burns
// at most the amount it just minted, so the sequence never drives an over-value
// burn (which the `_addBurned` invariant would reject anyway).

const b32 = (label: string): Uint8Array => {
  const u = new Uint8Array(32);
  u.set(new TextEncoder().encode(label).slice(0, 32));
  return u;
};

const opArb = fc.record({
  mint: fc.bigInt({ min: 1n, max: 1_000_000n }),
  burnPct: fc.integer({ min: 0, max: 100 }),
});

// Dry-only on a feasibility ground, not a coverage one: fast-check drives 15
// randomized runs of up to 6–8 mint/burn ops each, and every op is its own
// deploy/tx on the live backend (~18s apiece → hours for this one file). The
// random op sequences are also non-deterministic, so the two-round flake
// classifier in `scripts/test-live.ts` (re-run a failed file to tell a real
// failure from an env flake) cannot reproduce a failing case. The accounting
// itself is exercised live by the (deterministic) scalar/family supply specs.
describe.skipIf(isLiveBackend())(
  'NativeShieldedTokenPublicSupply(Core/Family) — property: supply invariants under random op sequences',
  () => {
    it('should keep totalMinted exact, totalSupply = minted - burned, and burned <= minted (scalar)', async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(opArb, { minLength: 1, maxLength: 6 }),
          async (ops) => {
            const supply =
              await NativeShieldedTokenPublicSupplySimulator.create();
            let expectedMinted = 0n;
            let expectedBurned = 0n;

            for (const op of ops) {
              await supply._addMinted(op.mint);
              expectedMinted += op.mint;
              const burn = (op.mint * BigInt(op.burnPct)) / 100n;
              if (burn > 0n) {
                await supply._addBurned(burn);
                expectedBurned += burn;
              }
            }

            expect(await supply.totalMinted()).toBe(expectedMinted);
            expect(await supply.totalBurned()).toBe(expectedBurned);
            expect(await supply.totalSupply()).toBe(
              expectedMinted - expectedBurned,
            );
            expect(expectedBurned <= expectedMinted).toBe(true);
          },
        ),
        { numRuns: 15 },
      );
    }, 120_000);

    it('should keep those same invariants per domain across interleaved domains (family)', async () => {
      const DOMAINS = [b32('domain-A'), b32('domain-B'), b32('domain-C')];

      await fc.assert(
        fc.asyncProperty(
          fc.array(
            fc.record({
              domainIdx: fc.integer({ min: 0, max: DOMAINS.length - 1 }),
              mint: fc.bigInt({ min: 1n, max: 1_000_000n }),
              burnPct: fc.integer({ min: 0, max: 100 }),
            }),
            { minLength: 1, maxLength: 8 },
          ),
          async (ops) => {
            const supply =
              await NativeShieldedTokenFamilyPublicSupplySimulator.create();
            const expectedMinted = DOMAINS.map(() => 0n);
            const expectedBurned = DOMAINS.map(() => 0n);

            for (const op of ops) {
              const domain = DOMAINS[op.domainIdx];
              await supply._addMinted(domain, op.mint);
              expectedMinted[op.domainIdx] += op.mint;
              const burn = (op.mint * BigInt(op.burnPct)) / 100n;
              if (burn > 0n) {
                await supply._addBurned(domain, burn);
                expectedBurned[op.domainIdx] += burn;
              }
            }

            for (let i = 0; i < DOMAINS.length; i++) {
              const domain = DOMAINS[i];
              expect(await supply.totalMinted(domain)).toBe(expectedMinted[i]);
              expect(await supply.totalBurned(domain)).toBe(expectedBurned[i]);
              expect(await supply.totalSupply(domain)).toBe(
                expectedMinted[i] - expectedBurned[i],
              );
              expect(expectedBurned[i] <= expectedMinted[i]).toBe(true);
            }
          },
        ),
        { numRuns: 15 },
      );
    }, 120_000);
  },
);
