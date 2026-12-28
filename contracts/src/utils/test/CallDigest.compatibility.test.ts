/**
 * Compatibility claims for the CallDigest module.
 *
 * The hash over the tag, `operation`, `salt`, `nonce`, `args` is wire format: a signer
 * computes it off-chain, so every outstanding signature stops verifying if it
 * changes. This suite pins it against SHA-256 over the byte layout, written
 * here, and a recorded vector for each pair of types the mock exposes.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX, in order of likelihood:
 *
 *   1. Revert. Most failures are accidental.
 *   2. Accept deliberately. Pre-release nothing is deployed to break.
 *      Regenerate in the same commit and say so.
 *   3. Post-release, it is a breaking change needing a migration.
 *
 * Never regenerate a value without deciding which of the three it is.
 *
 * PROVENANCE. The vectors below were recorded under compiler 0.36.0
 * (language 0.28.0, runtime 0.21.0), the CI compiler.
 */

import { sha256 } from '@noble/hashes/sha2.js';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type CallArgs,
  CallDigestSimulator,
  type ExpiringNonce,
  type Withdrawal,
} from './simulators/CallDigestSimulator.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Deterministic 32 bytes from a label; also Compact's `pad(32, label)`. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

/** Lowercase `0x…` rendering, so a failed vector prints readably. */
const hex = (bytes: Uint8Array): string =>
  `0x${Buffer.from(bytes).toString('hex')}`;

const TAG = bytes32('CallDigest:digest');

/** A spec-only operation, so no live signature shares this vector. */
const GOLDEN_OPERATION = bytes32('CallDigest:golden');
const GOLDEN_SALT = bytes32('SALT');
const GOLDEN_NONCE = 7n;
const GOLDEN_ARGS: CallArgs = [bytes32('ARG'), 1_000n];

/** `digest(GOLDEN_OPERATION, GOLDEN_SALT, GOLDEN_NONCE, GOLDEN_ARGS)`. */
const GOLDEN_DIGEST =
  '0xd0ee807da1b59ec803432d328bd9cc2344430057520be39cb4f6f0fa9a676314';

/** A `Uint` of `width` bytes, little-endian, as `persistentHash` encodes it. */
const uintLE = (value: bigint, width: number): Uint8Array =>
  Uint8Array.from({ length: width }, (_, i) =>
    Number((value >> BigInt(8 * i)) & 0xffn),
  );

/**
 * SHA-256 over the flat bytes: 32 of tag, 32 of operation, 32 of salt, the
 * `Uint<64>` nonce in 8, then the `Bytes<32>` argument and the `Uint<128>`
 * one in 16.
 */
const flatReference = (
  operation: Uint8Array,
  salt: Uint8Array,
  nonce: bigint,
  args: CallArgs,
): Uint8Array =>
  sha256(
    Uint8Array.from([
      ...TAG,
      ...operation,
      ...salt,
      ...uintLE(nonce, 8),
      ...args[0],
      ...uintLE(args[1], 16),
    ]),
  );

const GOLDEN_STRUCT_NONCE: ExpiringNonce = {
  value: bytes32('NONCE'),
  deadline: 1_800_000_000n,
  generation: 3n,
};
const GOLDEN_STRUCT_ARGS: Withdrawal = {
  to: GOLDEN_ARGS[0],
  amount: GOLDEN_ARGS[1],
};

/**
 * `digestOfStructs(GOLDEN_OPERATION, GOLDEN_SALT, GOLDEN_STRUCT_NONCE,
 * GOLDEN_STRUCT_ARGS)`.
 */
const GOLDEN_STRUCT_DIGEST =
  '0xb4b60e36bf941b019ff7a2612b96005779ab3460f28041de1911beec1ab06de7';

/**
 * SHA-256 over the flat bytes of the struct layout: tag, operation, salt,
 * the nonce's `Bytes<32>` value and its two `Uint<64>` fields, then the
 * arguments as in `flatReference`.
 */
const flatStructReference = (
  operation: Uint8Array,
  salt: Uint8Array,
  nonce: ExpiringNonce,
  args: Withdrawal,
): Uint8Array =>
  sha256(
    Uint8Array.from([
      ...TAG,
      ...operation,
      ...salt,
      ...nonce.value,
      ...uintLE(nonce.deadline, 8),
      ...uintLE(nonce.generation, 8),
      ...args.to,
      ...uintLE(args.amount, 16),
    ]),
  );

let contract: CallDigestSimulator;

beforeAll(async () => {
  contract = await CallDigestSimulator.create();
});

// ---------------------------------------------------------------------------
// Layout and golden vector
// ---------------------------------------------------------------------------

describe('CallDigest compatibility: layout', () => {
  // A flat preimage, so equality pins the order, the integer widths and byte
  // order, and that the nesting of `args` inside the hashed tuple is not
  // hashed.
  it('should match SHA-256 over the flat tag, operation, salt, nonce and arguments', async () => {
    expect(
      await contract.digest(
        GOLDEN_OPERATION,
        GOLDEN_SALT,
        GOLDEN_NONCE,
        GOLDEN_ARGS,
      ),
    ).toEqual(
      flatReference(GOLDEN_OPERATION, GOLDEN_SALT, GOLDEN_NONCE, GOLDEN_ARGS),
    );
  });

  it('should reproduce the pinned digest', async () => {
    expect(
      hex(
        await contract.digest(
          GOLDEN_OPERATION,
          GOLDEN_SALT,
          GOLDEN_NONCE,
          GOLDEN_ARGS,
        ),
      ),
    ).toBe(GOLDEN_DIGEST);
  });

  // `ContractAddress` hashes as its 32 bytes, so the address is a salt like
  // any other and an off-chain signer needs no second layout.
  it('should hash a contract address salt as its 32 bytes', async () => {
    const address = Uint8Array.from(
      Buffer.from(contract.contractAddress, 'hex'),
    );

    expect(
      await contract.digestForThisContract(
        GOLDEN_OPERATION,
        GOLDEN_NONCE,
        GOLDEN_ARGS,
      ),
    ).toEqual(
      flatReference(GOLDEN_OPERATION, address, GOLDEN_NONCE, GOLDEN_ARGS),
    );
  });
});

describe('CallDigest compatibility: struct layout', () => {
  // Field names and struct types add no bytes, so a signer that concatenates
  // the fields signs the same digest.
  it('should match SHA-256 over the flat fields of a struct nonce and struct arguments', async () => {
    expect(
      await contract.digestOfStructs(
        GOLDEN_OPERATION,
        GOLDEN_SALT,
        GOLDEN_STRUCT_NONCE,
        GOLDEN_STRUCT_ARGS,
      ),
    ).toEqual(
      flatStructReference(
        GOLDEN_OPERATION,
        GOLDEN_SALT,
        GOLDEN_STRUCT_NONCE,
        GOLDEN_STRUCT_ARGS,
      ),
    );
  });

  it('should reproduce the pinned struct digest', async () => {
    expect(
      hex(
        await contract.digestOfStructs(
          GOLDEN_OPERATION,
          GOLDEN_SALT,
          GOLDEN_STRUCT_NONCE,
          GOLDEN_STRUCT_ARGS,
        ),
      ),
    ).toBe(GOLDEN_STRUCT_DIGEST);
  });
});
