/**
 * Stateless properties of the commitment and nullifier the core stores.
 *
 * The functional suite states each claim at hand-picked points. This states the
 * same claims over generated inputs, so they hold where nobody chose, and a
 * failure shrinks to the smallest counterexample.
 *
 * Single calls only, no core deployment. Sequence claims live in
 * `ConfidentialNoteFungibleToken.invariant.test.ts`.
 *
 * Every hash goes through `MockConfidentialNoteFungibleTokenUtils`, whose
 * wrappers are impure, so each call is a transaction on live and the run count
 * drops there.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { ConfidentialNoteFungibleTokenUtilsSimulator } from '../utils/test/simulators/ConfidentialNoteFungibleTokenUtilsSimulator.js';
import type { Note } from './simulators/ConfidentialNoteFungibleTokenSimulator.js';

// ---------------------------------------------------------------------------
// Generators, each pinned to the circuit's own type
// ---------------------------------------------------------------------------

/** The inclusive top of an unsigned 128-bit range. */
const UINT128_MAX = (1n << 128n) - 1n;

// Compact `Field` modulus (BLS12-381 scalar field).
const P =
  52435875175126190479447740508185965837690552500527637822603658699938581184513n;

/** `Uint<128>`, the declared width of a note's value. */
const value = () => fc.bigInt({ min: 0n, max: UINT128_MAX });

/**
 * A note nonce is a `Field`. Generated at 128 bits, comfortably inside the
 * scalar field, so the runtime never rejects an out-of-range element and every
 * failure is about the circuit rather than the encoding.
 */
const nonce = () => fc.bigInt({ min: 0n, max: UINT128_MAX });

const note = () => fc.record({ value: value(), nonce: nonce() });

/** An owner key, any `Field` in `[0, P - 1]`. */
const ownerPk = () => fc.bigInt({ min: 0n, max: P - 1n });

const hex = (bytes: Uint8Array): string =>
  `0x${Buffer.from(bytes).toString('hex')}`;

const PROPERTY_RUNS = isLiveBackend() ? 2 : 100;

let utils: ConfidentialNoteFungibleTokenUtilsSimulator;

beforeAll(async () => {
  utils = await ConfidentialNoteFungibleTokenUtilsSimulator.create();
});

const commitOf = async (n: Note, pk: bigint): Promise<string> =>
  hex(await utils.commitOfField(n, pk));

const nullifierOf = async (n: Note): Promise<string> =>
  hex(await utils.nullifierOf(n));

// ---------------------------------------------------------------------------
// nullifierOf
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken property: nullifierOf', () => {
  // The design decision behind escrow-free clawback, generalized: the preimage
  // is the nonce alone, so anyone who learns a nonce derives the nullifier.
  it('should ignore the value, for any two values sharing a nonce', async () => {
    await fc.assert(
      fc.asyncProperty(nonce(), value(), value(), async (n, a, b) => {
        expect(await nullifierOf({ value: a, nonce: n })).toBe(
          await nullifierOf({ value: b, nonce: n }),
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should differ whenever the nonce differs', async () => {
    await fc.assert(
      fc.asyncProperty(value(), nonce(), nonce(), async (v, n1, n2) => {
        fc.pre(n1 !== n2);
        expect(await nullifierOf({ value: v, nonce: n1 })).not.toBe(
          await nullifierOf({ value: v, nonce: n2 }),
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});

// ---------------------------------------------------------------------------
// commitOf
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken property: commitOf', () => {
  it('should bind the value: any two values commit differently', async () => {
    await fc.assert(
      fc.asyncProperty(
        ownerPk(),
        nonce(),
        value(),
        value(),
        async (pk, n, a, b) => {
          fc.pre(a !== b);
          expect(await commitOf({ value: a, nonce: n }, pk)).not.toBe(
            await commitOf({ value: b, nonce: n }, pk),
          );
        },
      ),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should bind the nonce: any two nonces commit differently', async () => {
    await fc.assert(
      fc.asyncProperty(
        ownerPk(),
        value(),
        nonce(),
        nonce(),
        async (pk, v, n1, n2) => {
          fc.pre(n1 !== n2);
          expect(await commitOf({ value: v, nonce: n1 }, pk)).not.toBe(
            await commitOf({ value: v, nonce: n2 }, pk),
          );
        },
      ),
      { numRuns: PROPERTY_RUNS },
    );
  });

  // This is what makes ownership enforceable: a non-owner's pk yields a leaf
  // that is not in the tree, so no membership proof exists for it.
  it('should bind the owner: any two owners commit differently', async () => {
    await fc.assert(
      fc.asyncProperty(note(), ownerPk(), ownerPk(), async (n, pk1, pk2) => {
        fc.pre(pk1 !== pk2);
        expect(await commitOf(n, pk1)).not.toBe(await commitOf(n, pk2));
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should never collide with the nullifier of the same note', async () => {
    await fc.assert(
      fc.asyncProperty(note(), ownerPk(), async (n, pk) => {
        expect(await commitOf(n, pk)).not.toBe(await nullifierOf(n));
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
