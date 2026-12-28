import { sampleContractAddress } from '@midnight-ntwrk/compact-runtime';
import { sha256 } from '@noble/hashes/sha2.js';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, describe, expect, it } from 'vitest';
import { CallDigestAtConstructionSimulator } from '../fixtures/callDigestAtConstruction.js';

/**
 * Pins the constructor claim in the `CallDigest.digestForThisContract`
 * warning: `kernel.self()` is all zeros during construction, so a digest taken
 * there has a zero salt and is the same on every deployment.
 *
 * The compiler and the runtime decide this, not the module. A failure here
 * means a constructor now sees another address: correct the warning, then
 * this spec.
 *
 * Dry-only: a constructor runs on the client that builds the deployment, so
 * the live backend has no bearing on what it stores.
 */

/** Deterministic 32 bytes from a label; also Compact's `pad(32, label)`. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const fromHex = (value: string): Uint8Array =>
  Uint8Array.from(Buffer.from(value, 'hex'));

const ZERO = new Uint8Array(32);

/**
 * The contract's digest under `salt`, from SHA-256 and the byte layout alone:
 * tag, operation, salt, the nonce `7` as a `Uint<64>`, then the argument.
 */
const reference = (salt: Uint8Array): Uint8Array =>
  sha256(
    Uint8Array.from([
      ...bytes32('CallDigest:digest'),
      ...bytes32('CallDigestAtConstruction:op'),
      ...salt,
      ...[7, 0, 0, 0, 0, 0, 0, 0],
      ...bytes32('argument'),
    ]),
  );

describe.skipIf(isLiveBackend())('CallDigest at construction', () => {
  let first: CallDigestAtConstructionSimulator;
  let second: CallDigestAtConstructionSimulator;

  beforeAll(async () => {
    first = await CallDigestAtConstructionSimulator.create({
      contractAddress: sampleContractAddress(),
    });
    second = await CallDigestAtConstructionSimulator.create({
      contractAddress: sampleContractAddress(),
    });
  });

  it('should deploy the two instances at different non-zero addresses', () => {
    expect(first.contractAddress).not.toBe(second.contractAddress);
    expect(fromHex(first.contractAddress)).not.toEqual(ZERO);
    expect(fromHex(second.contractAddress)).not.toEqual(ZERO);
  });

  it('should store the zero-salt digest from the constructor', async () => {
    expect((await first.getPublicState())._digestAtConstruction).toEqual(
      reference(ZERO),
    );
  });

  it('should store the same constructor digest on another deployment', async () => {
    expect((await second.getPublicState())._digestAtConstruction).toEqual(
      (await first.getPublicState())._digestAtConstruction,
    );
  });

  it("should store the digest under the contract's address from a circuit", async () => {
    await first.record();
    await second.record();

    const firstAtCall = (await first.getPublicState())._digestAtCall;
    const secondAtCall = (await second.getPublicState())._digestAtCall;

    expect(firstAtCall).toEqual(reference(fromHex(first.contractAddress)));
    expect(secondAtCall).toEqual(reference(fromHex(second.contractAddress)));
    expect(firstAtCall).not.toEqual(secondAtCall);
  });
});
