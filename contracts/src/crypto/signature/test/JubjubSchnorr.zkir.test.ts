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

import { readFileSync } from 'node:fs';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, describe, expect, it } from 'vitest';

interface ZkirInput {
  readonly name: string;
  readonly type: string;
}

interface ZkirInstruction {
  readonly op: string;
  readonly [operand: string]: unknown;
}

interface Zkir {
  readonly version: { readonly major: number; readonly minor: number };
  readonly inputs: readonly ZkirInput[];
  readonly instructions: readonly ZkirInstruction[];
}

/** `s * G == R + c * pk` as the circuit spells it. */
interface Equation {
  readonly responseScalar: unknown;
  readonly challengeScalar: unknown;
  readonly noncePoint: unknown;
  readonly publicKey: unknown;
}

const VERIFY_CIRCUITS = [
  'verifyOfBytes32',
  'verifyWithBytes21Domain',
  'verifyWithAddressDomain',
  'verifyWithNoDomain',
] as const;

const zkirPath = (circuitName: string): URL =>
  new URL(
    `../../../../artifacts/crypto/signature/test/mocks/MockJubjubSchnorr/zkir/${circuitName}.zkir`,
    import.meta.url,
  );

const POINT_INPUT = 'Point<Jubjub>';
const FIELD_INPUT = 'Scalar<BLS12-381>';

const outputsOf = (instruction: ZkirInstruction): readonly unknown[] => {
  const { output, outputs } = instruction;
  if (output !== undefined) return [output];
  return Array.isArray(outputs) ? outputs : [];
};

const numeric = (operand: unknown): bigint | undefined =>
  typeof operand === 'string' && operand.startsWith('0x')
    ? BigInt(operand)
    : undefined;

/** A def-use view of one circuit, with every `copy` looked through. */
class Circuit {
  private readonly producers = new Map<string, ZkirInstruction>();
  private readonly asserted = new Set<string>();

  constructor(readonly zkir: Zkir) {
    for (const instruction of zkir.instructions) {
      for (const output of outputsOf(instruction)) {
        this.producers.set(String(output), instruction);
      }
    }
    for (const instruction of this.withOp('assert')) {
      this.asserted.add(this.resolve(instruction.cond));
    }
  }

  withOp(op: string): ZkirInstruction[] {
    return this.zkir.instructions.filter(
      (instruction) => instruction.op === op,
    );
  }

  resolve(operand: unknown): string {
    let value = String(operand);
    for (
      let producer = this.producers.get(value);
      producer?.op === 'copy';
      producer = this.producers.get(value)
    ) {
      value = String(producer.val);
    }
    return value;
  }

  producerOf(operand: unknown): ZkirInstruction | undefined {
    return this.producers.get(this.resolve(operand));
  }

  inputType(operand: unknown): string | undefined {
    const value = this.resolve(operand);
    return this.zkir.inputs.find(({ name }) => name === value)?.type;
  }

  isAsserted(operand: unknown): boolean {
    return this.asserted.has(this.resolve(operand));
  }

  /** Whether `left` and `right` are the operands of `test_eq`, either way round. */
  private isComparison(
    instruction: ZkirInstruction,
    left: unknown,
    right: unknown,
  ): boolean {
    return (
      instruction.op === 'test_eq' &&
      [this.resolve(instruction.a), this.resolve(instruction.b)]
        .sort()
        .join() === [this.resolve(left), this.resolve(right)].sort().join()
    );
  }

  /** Whether an asserted `test_eq` compares `left` and `right`. */
  assertsEqual(left: unknown, right: unknown): boolean {
    return this.withOp('test_eq').some(
      (instruction) =>
        this.isComparison(instruction, left, right) &&
        this.isAsserted(instruction.output),
    );
  }

  /** Whether `point != (0, 1)` is asserted, as `cond_select(point == O, 0, 1)`. */
  assertsNotIdentity(point: unknown): boolean {
    const identities = this.withOp('from_coordinates').filter(
      ({ inputs }) =>
        Array.isArray(inputs) && inputs.map(numeric).join() === [0n, 1n].join(),
    );
    return this.withOp('test_eq').some(
      (comparison) =>
        identities.some((identity) =>
          this.isComparison(comparison, point, identity.output),
        ) &&
        this.withOp('cond_select').some(
          (negation) =>
            this.resolve(negation.bit) === this.resolve(comparison.output) &&
            numeric(negation.a) === 0n &&
            numeric(negation.b) === 1n &&
            this.isAsserted(negation.output),
        ),
    );
  }

  /** Whether `[8]point != O` is asserted. */
  assertsNotSmallOrder(point: unknown): boolean {
    return this.withOp('ec_mul').some((product) => {
      const cofactor = this.producerOf(product.scalar);
      return (
        this.resolve(product.a) === this.resolve(point) &&
        cofactor?.op === 'jubjub_scalar_from_native' &&
        numeric(this.resolve(cofactor.native)) === 8n &&
        this.assertsNotIdentity(product.output)
      );
    });
  }

  /** Whether `point + O == point` is asserted, either operand order. */
  assertsCanonical(point: unknown): boolean {
    const isIdentity = (operand: unknown): boolean => {
      const producer = this.producerOf(operand);
      return (
        producer?.op === 'from_coordinates' &&
        Array.isArray(producer.inputs) &&
        producer.inputs.map(numeric).join() === [0n, 1n].join()
      );
    };
    const isPoint = (operand: unknown): boolean =>
      this.resolve(operand) === this.resolve(point);
    return this.withOp('add').some(
      (sum) =>
        ((isPoint(sum.a) && isIdentity(sum.b)) ||
          (isPoint(sum.b) && isIdentity(sum.a))) &&
        this.assertsEqual(sum.output, point),
    );
  }

  /**
   * `native` when `scalar` is `jubjub_scalar_from_native(native)` and
   * `encode(scalar) == native` is asserted, otherwise undefined.
   */
  roundTripNative(scalar: unknown): string | undefined {
    const cast = this.producerOf(scalar);
    if (cast?.op !== 'jubjub_scalar_from_native') return undefined;
    const checked = this.withOp('encode').some(
      (instruction) =>
        this.resolve(instruction.input) === this.resolve(scalar) &&
        outputsOf(instruction).some((encoded) =>
          this.assertsEqual(encoded, cast.native),
        ),
    );
    return checked ? this.resolve(cast.native) : undefined;
  }

  /** The operands of `hash` in order. */
  hashed(hash: ZkirInstruction | undefined): string[] {
    return (Array.isArray(hash?.inputs) ? hash.inputs : []).map((operand) =>
      this.resolve(operand),
    );
  }

  /** The coordinates of `point` in the order its `encode` emits them. */
  coordinates(point: unknown): string[] {
    const encoding = this.withOp('encode').find(
      (instruction) => this.resolve(instruction.input) === this.resolve(point),
    );
    return (encoding ? outputsOf(encoding) : []).map((output) =>
      this.resolve(output),
    );
  }

  /** Every asserted `ec_mul_generator(s) == add(R, ec_mul(pk, c))`. */
  equations(): Equation[] {
    return this.withOp('ec_mul_generator').flatMap((generatorProduct) =>
      this.withOp('add').flatMap((sum) => {
        const operands = [sum.a, sum.b];
        const keyProduct = operands
          .map((operand) => this.producerOf(operand))
          .find((producer) => producer?.op === 'ec_mul');
        if (
          keyProduct === undefined ||
          !this.assertsEqual(generatorProduct.output, sum.output)
        ) {
          return [];
        }
        return [
          {
            responseScalar: generatorProduct.scalar,
            challengeScalar: keyProduct.scalar,
            noncePoint: operands.find(
              (operand) => this.producerOf(operand) !== keyProduct,
            ),
            publicKey: keyProduct.a,
          },
        ];
      }),
    );
  }
}

const readCircuit = (circuitName: string): Circuit => {
  const path = zkirPath(circuitName);
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (cause) {
    throw new Error(
      `no ZKIR at ${path.pathname}. Compile the crypto mocks first.`,
      { cause },
    );
  }
  return new Circuit(JSON.parse(text) as Zkir);
};

describe.skipIf(isLiveBackend())('JubjubSchnorr ZKIR', () => {
  describe.each(VERIFY_CIRCUITS)('%s', (circuitName) => {
    let circuit: Circuit;
    let equations: Equation[];
    let equation: Equation | undefined;
    let keyInput: string | undefined;
    let noncePointInput: string | undefined;

    beforeAll(() => {
      circuit = readCircuit(circuitName);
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
      const [grindNonce, ...message] = signed.slice(keyIndex + 2);

      expect(digest?.op).toBe('persistent_hash');
      expect(circuit.hashed(digest)).toStrictEqual([
        ...signed.slice(0, keyIndex),
        ...circuit.coordinates(noncePointInput),
        ...circuit.coordinates(keyInput),
        ...message,
        grindNonce,
      ]);
    });
  });

  describe('validatePublicKey', () => {
    let circuit: Circuit;
    let keyInput: string | undefined;

    beforeAll(() => {
      circuit = readCircuit('validatePublicKey');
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
