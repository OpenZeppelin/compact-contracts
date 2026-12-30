/**
 * Properties of the CallDigest module over generated operations, salts,
 * nonces and arguments.
 *
 * The unit and compatibility suites state each claim at fixed points. This
 * states them where nobody chose: `digest` equals the SHA-256 reference at
 * both instantiations the mock exposes, each of its parts moves it, and
 * `digestForThisContract` is `digest` with the contract's address as the
 * salt.
 *
 * Runs on either backend. `digestForThisContract` is an impure circuit, so
 * each call is a transaction on live, and its property runs twice there.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type CallArgs,
  CallDigestSimulator,
} from './simulators/CallDigestSimulator.js';

// ---------------------------------------------------------------------------
// Generators, each pinned to the circuit's own type
// ---------------------------------------------------------------------------

/** `Bytes<32>`: an operation tag, a salt or the first argument. */
const bytes32 = () => fc.uint8Array({ minLength: 32, maxLength: 32 });

/** `Uint<64>`: the nonce. */
const uint64 = () => fc.bigInt({ min: 0n, max: 2n ** 64n - 1n });

/** `Uint<128>`: the second argument. */
const uint128 = () => fc.bigInt({ min: 0n, max: 2n ** 128n - 1n });

/** One call: everything `digest` hashes. */
const call = () =>
  fc.record({
    operation: bytes32(),
    salt: bytes32(),
    nonce: uint64(),
    recipient: bytes32(),
    amount: uint128(),
  });

type Call = {
  operation: Uint8Array;
  salt: Uint8Array;
  nonce: bigint;
  recipient: Uint8Array;
  amount: bigint;
};

/** A struct nonce: a `Bytes<32>` value and two `Uint<64>` fields. */
const expiringNonce = () =>
  fc.record({ value: bytes32(), deadline: uint64(), generation: uint64() });

/** Which one part a separation property moves. */
const part = () =>
  fc.constantFrom<keyof Call>(
    'operation',
    'salt',
    'nonce',
    'recipient',
    'amount',
  );

const hex = (value: Uint8Array | bigint): string =>
  typeof value === 'bigint'
    ? value.toString(16)
    : Buffer.from(value).toString('hex');

/** A `Uint` of `width` bytes, little-endian, as `persistentHash` encodes it. */
const uintLE = (value: bigint, width: number): Uint8Array =>
  Uint8Array.from({ length: width }, (_, i) =>
    Number((value >> BigInt(8 * i)) & 0xffn),
  );

const TAG = new Uint8Array(32);
TAG.set(new TextEncoder().encode('CallDigest:digest'));

const reference = (c: Call): Uint8Array =>
  sha256(
    Uint8Array.from([
      ...TAG,
      ...c.operation,
      ...c.salt,
      ...uintLE(c.nonce, 8),
      ...c.recipient,
      ...uintLE(c.amount, 16),
    ]),
  );

const PROPERTY_RUNS = 100;
const LIVE_PROPERTY_RUNS = isLiveBackend() ? 2 : PROPERTY_RUNS;

let contract: CallDigestSimulator;

const digest = (c: Call): Promise<Uint8Array> =>
  contract.digest(c.operation, c.salt, c.nonce, [
    c.recipient,
    c.amount,
  ] as CallArgs);

beforeAll(async () => {
  contract = await CallDigestSimulator.create();
});

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

describe('CallDigest property: layout', () => {
  it('should match the reference for any call', async () => {
    await fc.assert(
      fc.asyncProperty(call(), async (c) => {
        expect(await digest(c)).toEqual(reference(c));
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should match the reference for any call with a struct nonce and struct arguments', async () => {
    await fc.assert(
      fc.asyncProperty(call(), expiringNonce(), async (c, nonce) => {
        expect(
          await contract.digestOfStructs(c.operation, c.salt, nonce, {
            to: c.recipient,
            amount: c.amount,
          }),
        ).toEqual(
          sha256(
            Uint8Array.from([
              ...TAG,
              ...c.operation,
              ...c.salt,
              ...nonce.value,
              ...uintLE(nonce.deadline, 8),
              ...uintLE(nonce.generation, 8),
              ...c.recipient,
              ...uintLE(c.amount, 16),
            ]),
          ),
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it("should equal digest under the contract's address for any call", async () => {
    const address = Uint8Array.from(
      Buffer.from(contract.contractAddress, 'hex'),
    );

    await fc.assert(
      fc.asyncProperty(call(), async (c) => {
        expect(
          await contract.digestForThisContract(c.operation, c.nonce, [
            c.recipient,
            c.amount,
          ]),
        ).toEqual(await digest({ ...c, salt: address }));
      }),
      { numRuns: LIVE_PROPERTY_RUNS },
    );
  });
});

// ---------------------------------------------------------------------------
// Separation
// ---------------------------------------------------------------------------

/**
 * Each run draws two calls and takes one part from the second, holding the
 * rest fixed, so a failure names the part that did not separate.
 */
describe('CallDigest property: separation', () => {
  it('should move the digest when any one part changes', async () => {
    await fc.assert(
      fc.asyncProperty(part(), call(), call(), async (moved, c, other) => {
        fc.pre(hex(other[moved]) !== hex(c[moved]));

        expect(await digest({ ...c, [moved]: other[moved] })).not.toEqual(
          await digest(c),
        );
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});
