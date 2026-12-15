import { isLiveBackend } from '@openzeppelin/compact-simulator';
import {
  type AffinePoint,
  concatBytes,
  encodePoint,
  sha256,
} from '#test-utils/fixtures/jubjubSchnorr.js';
import { pad32 } from '../../signature/test/JubjubSchnorrTestUtils.js';
import type { Identifier } from './simulators/AuthJubjubSchnorrSimulator.js';

export const CHALLENGE_TAG = pad32('AuthJubjubSchnorr:challenge');
export const IDENTIFIER_TAG = pad32('AuthJubjubSchnorr:identifier');
export const ZERO = new Uint8Array(32);

/** The tags of the mock's `authenticateOfTaggedA` and `authenticateOfTaggedB`. */
export const TAG_A = pad32('MockAuthJubjubSchnorr:a');
export const TAG_B = pad32('MockAuthJubjubSchnorr:b');

/** The address dry deploys the mock at, in hex. */
export const AUTH_ADDRESS = 'ab'.repeat(32);

/** Deploys at `address` on dry, which otherwise uses the zero address. Live ignores it. */
export const dryAddress = (address: string): { contractAddress?: string } =>
  isLiveBackend() ? {} : { contractAddress: address };

/** A deployment's address as bytes. */
export const addressOf = (sim: { contractAddress: string }): Uint8Array =>
  Uint8Array.from(Buffer.from(sim.contractAddress, 'hex'));

/** `[challengeTag, address]`, the domain `authenticate` verifies at `address`. */
export const domainFor = (address: Uint8Array): Uint8Array =>
  concatBytes(CHALLENGE_TAG, address);

/** `left(SHA-256(identifierTag | salt | enc(pk)))` with a zero right arm. */
export const accountOf = (salt: Uint8Array, pk: AffinePoint): Identifier => ({
  is_left: true,
  left: sha256(IDENTIFIER_TAG, salt, encodePoint(pk)),
  right: { bytes: ZERO },
});
