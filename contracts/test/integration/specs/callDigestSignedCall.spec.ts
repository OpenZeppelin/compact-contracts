import { sampleContractAddress } from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  type EcdsaSignature,
  sign,
  signerFromLabel,
} from '#test-utils/fixtures/ecdsa.js';
import { pureCircuits } from '../../../artifacts/crypto/test/mocks/MockCallDigest/contract/index.js';
import { CallDigestSignedCallSimulator } from '../fixtures/callDigestSignedCall.js';

/**
 * `CallDigest` returns a digest, and its unit suite checks the bytes.
 * `CallDigestSignedCall` puts a secp256k1 verifier and a `Counter` nonce
 * behind it, the composition the module's header example shows. This suite
 * covers what only the composition can show: a signature made off chain
 * passes for one call on one deployment, and fails once any part it covers
 * differs.
 *
 * Every rejection is followed by the same signature passing where it was
 * made for, so the signature is the valid one and the changed part is what
 * failed it.
 */

/** Deterministic 32 bytes from a label; also Compact's `pad(32, label)`. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const WITHDRAW = bytes32('CallDigestSignedCall:withdraw');
const REFUND = bytes32('CallDigestSignedCall:refund');

const OWNER = signerFromLabel('call-digest-owner');

const TO = bytes32('recipient');
const OTHER_TO = bytes32('other recipient');
const AMOUNT = 1_000n;

const INVALID_SIGNATURE = 'CallDigestSignedCall: invalid signature';

// Dry deploys every instance at one dummy address unless given another.
const deploy = (): Promise<CallDigestSignedCallSimulator> =>
  CallDigestSignedCallSimulator.create(
    OWNER.publicKey,
    isLiveBackend() ? {} : { contractAddress: sampleContractAddress() },
  );

const addressOf = (sim: CallDigestSignedCallSimulator): Uint8Array =>
  Uint8Array.from(Buffer.from(sim.contractAddress, 'hex'));

const nonceOf = async (sim: CallDigestSignedCallSimulator): Promise<bigint> =>
  (await sim.getPublicState())._nonce;

/**
 * The owner's signature over the digest a client computes off chain for
 * `operation` on `sim`, with the nonce the contract will read next.
 */
const signCall = async (
  sim: CallDigestSignedCallSimulator,
  operation: Uint8Array,
  to: Uint8Array,
  amount: bigint,
): Promise<EcdsaSignature> =>
  sign(
    OWNER,
    pureCircuits.digest(operation, addressOf(sim), await nonceOf(sim), [
      to,
      amount,
    ]),
  );

describe('CallDigestSignedCall', () => {
  let vault: CallDigestSignedCallSimulator;
  let signature: EcdsaSignature;

  beforeEach(async () => {
    vault = await deploy();
    signature = await signCall(vault, WITHDRAW, TO, AMOUNT);
  });

  it('should accept a signed call and consume the nonce', async () => {
    await expect(vault.withdraw(TO, AMOUNT, signature)).resolves.not.toThrow();
    expect(await nonceOf(vault)).toBe(1n);
  });

  it('should accept a call signed under the other operation', async () => {
    const refundSignature = await signCall(vault, REFUND, TO, AMOUNT);

    await expect(
      vault.refund(TO, AMOUNT, refundSignature),
    ).resolves.not.toThrow();
    expect(await nonceOf(vault)).toBe(1n);
  });

  it('should reject a replay of an accepted signature', async () => {
    await vault.withdraw(TO, AMOUNT, signature);

    await expect(vault.withdraw(TO, AMOUNT, signature)).rejects.toThrow(
      INVALID_SIGNATURE,
    );
    expect(await nonceOf(vault)).toBe(1n);

    // The same call passes again once signed over the next nonce.
    await expect(
      vault.withdraw(TO, AMOUNT, await signCall(vault, WITHDRAW, TO, AMOUNT)),
    ).resolves.not.toThrow();
  });

  // The second deployment knows the same owner and waits on the same nonce,
  // so the address is the only part of the digest that differs.
  it('should reject the signature on another deployment', async () => {
    const other = await deploy();
    expect(addressOf(other)).not.toEqual(addressOf(vault));
    expect(await nonceOf(other)).toBe(await nonceOf(vault));

    await expect(other.withdraw(TO, AMOUNT, signature)).rejects.toThrow(
      INVALID_SIGNATURE,
    );

    await expect(vault.withdraw(TO, AMOUNT, signature)).resolves.not.toThrow();
  });

  it.each([
    { part: 'amount', to: TO, amount: AMOUNT + 1n },
    { part: 'recipient', to: OTHER_TO, amount: AMOUNT },
  ])('should reject a changed $part', async ({ to, amount }) => {
    await expect(vault.withdraw(to, amount, signature)).rejects.toThrow(
      INVALID_SIGNATURE,
    );

    await expect(vault.withdraw(TO, AMOUNT, signature)).resolves.not.toThrow();
  });

  // `refund` takes the same arguments and the same nonce as `withdraw`, so
  // the operation tag is the only part of the digest that differs.
  it('should reject the signature under another operation', async () => {
    await expect(vault.refund(TO, AMOUNT, signature)).rejects.toThrow(
      INVALID_SIGNATURE,
    );

    await expect(vault.withdraw(TO, AMOUNT, signature)).resolves.not.toThrow();
  });
});
