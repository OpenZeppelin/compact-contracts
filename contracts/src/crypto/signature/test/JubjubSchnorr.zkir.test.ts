/**
 * Soundness checks of `verify` and `validatePublicKey` read from the ZKIR the
 * compiler emits for each mock circuit that calls them, the circuits a proof
 * is made for.
 *
 * Every other suite runs the compiled JavaScript. A compiler that dropped the
 * `((x as JubjubScalar) as Field) == x` round trips from the proof circuit
 * would leave them green while a proof accepted `s + k * r_J` or a reduced
 * challenge. This suite follows each check from the value the equation uses
 * back to an `assert`, through `copy` and in either operand order.
 *
 * Dry only: the IR does not depend on the backend, and no circuit runs here.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX until you know which case it is:
 *
 *   1. A check is gone: the module or the compiler no longer constrains a
 *      round trip, the top-byte bound, an identity, small-order or encoding
 *      check, the hashed inputs or the equation. Do not merge. Restore the check, or keep the previous
 *      compiler.
 *   2. Only the IR's shape moved (a renamed op, a new indirection, a new ZKIR
 *      version). Read the new IR, confirm every check still feeds an
 *      `assert`, then update the matcher in the same commit and say so.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type Circuit,
  type Equation,
  FIELD_INPUT,
  numeric,
  outputsOf,
  POINT_INPUT,
  readCircuit,
} from '#test-utils/compiler/zkir.js';

const ARTIFACT = 'crypto/signature/test/mocks/MockJubjubSchnorr';

/** Each verifying circuit and the number of inputs its domain and message take. */
const VERIFY_CIRCUITS = [
  ['verifyOfBytes32', 2, 2],
  ['verifyWithBytes21Domain', 1, 2],
  ['verifyWithAddressDomain', 4, 2],
  ['verifyWithNoDomain', 0, 2],
  ['verifyOfDigestAndNonceWithAddressDomain', 4, 3],
  ['verifyOfEncodingSample', 2, 18],
] as const;

describe.skipIf(isLiveBackend())('JubjubSchnorr ZKIR', () => {
  describe.each(VERIFY_CIRCUITS)('%s', (name, domainInputs, messageInputs) => {
    let circuit: Circuit;
    let equations: Equation[];
    let equation: Equation | undefined;
    let keyInput: string | undefined;
    let noncePointInput: string | undefined;

    beforeAll(() => {
      circuit = readCircuit(ARTIFACT, name);
      equations = circuit.equations();
      [equation] = equations;
      // `verify(domain, pk, signature, message)` declares pk before signature.r.
      [keyInput, noncePointInput] = circuit.zkir.inputs
        .filter(({ type }) => type === POINT_INPUT)
        .map(({ name }) => name);
    });

    it('is ZKIR major version 3, the format this matcher reads', () => {
      expect(circuit.zkir.version.major).toBe(3);
    });

    it('asserts one s * G == R + c * pk with R the signature.r input and pk the key input', () => {
      expect(equations).toHaveLength(1);
      expect(circuit.resolve(equation?.noncePoint)).toBe(noncePointInput);
      expect(circuit.resolve(equation?.publicKey)).toBe(keyInput);
    });

    it('asserts that the nonce point and the key are not the identity', () => {
      expect(circuit.assertsNotIdentity(equation?.noncePoint)).toBe(true);
      expect(circuit.assertsNotIdentity(equation?.publicKey)).toBe(true);
    });

    it('asserts that [8]pk is not the identity', () => {
      expect(circuit.assertsNotSmallOrder(equation?.publicKey)).toBe(true);
    });

    it('asserts that the nonce point and the key are canonically encoded', () => {
      expect(circuit.assertsCanonical(equation?.noncePoint)).toBe(true);
      expect(circuit.assertsCanonical(equation?.publicKey)).toBe(true);
    });

    it('asserts that the s in the equation round-trips through JubjubScalar', () => {
      const native = circuit.roundTripNative(equation?.responseScalar);

      expect(circuit.inputType(native)).toBe(FIELD_INPUT);
    });

    it('asserts that the c in the equation round-trips through JubjubScalar', () => {
      const native = circuit.roundTripNative(equation?.challengeScalar);

      expect(circuit.producerOf(native)?.op).toBe('reconstitute_field');
    });

    it('asserts the top byte of the hashed digest below 15', () => {
      const field = circuit.producerOf(
        circuit.roundTripNative(equation?.challengeScalar),
      );
      const limbs = circuit.producerOf(field?.divisor);
      const topByteBounds = circuit
        .withOp('less_than')
        .filter(
          (instruction) =>
            circuit.resolve(instruction.a) ===
              circuit.resolve(field?.divisor) &&
            numeric(instruction.b) === 15n &&
            circuit.isAsserted(instruction.output),
        );

      expect(field?.bits).toBe(248);
      expect(limbs?.op).toBe('bytes_into_natives');
      expect(
        [field?.divisor, field?.modulus].map((limb) => circuit.resolve(limb)),
      ).toStrictEqual(
        (limbs ? outputsOf(limbs) : [])
          .map((limb) => circuit.resolve(limb))
          .reverse(),
      );
      expect(circuit.producerOf(limbs?.bytes)?.op).toBe('persistent_hash');
      expect(topByteBounds).toHaveLength(1);
    });

    it('hashes domain, R, pk, message and grind nonce in that order into the challenge in the equation', () => {
      const field = circuit.producerOf(
        circuit.roundTripNative(equation?.challengeScalar),
      );
      const digest = circuit.producerOf(
        circuit.producerOf(field?.divisor)?.bytes,
      );
      const response = circuit.roundTripNative(equation?.responseScalar);
      // Without s, the inputs are [domain..., pk, R, grindNonce, message...].
      const signed = circuit.zkir.inputs
        .map(({ name }) => name)
        .filter((name) => name !== response);
      const keyIndex = signed.indexOf(String(keyInput));
      const domain = signed.slice(0, keyIndex);
      const [grindNonce, ...message] = signed.slice(keyIndex + 2);
      const nonceCoordinates = circuit.coordinates(noncePointInput);
      const keyCoordinates = circuit.coordinates(keyInput);

      expect(digest?.op).toBe('persistent_hash');
      expect(domain).toHaveLength(domainInputs);
      expect(message).toHaveLength(messageInputs);
      expect(nonceCoordinates).toHaveLength(2);
      expect(keyCoordinates).toHaveLength(2);
      expect(circuit.hashed(digest)).toStrictEqual([
        ...domain,
        ...nonceCoordinates,
        ...keyCoordinates,
        ...message,
        grindNonce,
      ]);
    });
  });

  describe('validatePublicKey', () => {
    let circuit: Circuit;
    let keyInput: string | undefined;

    beforeAll(() => {
      circuit = readCircuit(ARTIFACT, 'validatePublicKey');
      [keyInput] = circuit.zkir.inputs.map(({ name }) => name);
    });

    it('asserts that pk is not the identity', () => {
      expect(circuit.assertsNotIdentity(keyInput)).toBe(true);
    });

    it('asserts that [8]pk is not the identity', () => {
      expect(circuit.assertsNotSmallOrder(keyInput)).toBe(true);
    });

    it('asserts that pk is canonically encoded', () => {
      expect(circuit.assertsCanonical(keyInput)).toBe(true);
    });
  });
});
