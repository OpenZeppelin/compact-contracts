/**
 * Reads the ZKIR the compiler emits for a provable circuit, `--skip-zk`
 * included, as a def-use graph. Specs use it to pin a check into the proof
 * circuit, which the JavaScript evaluator does not run.
 *
 * Reads ZKIR major version 3, the JSON form. A spec should assert the version
 * it was written against.
 */

import { readFileSync } from 'node:fs';

export interface ZkirInput {
  readonly name: string;
  readonly type: string;
}

export interface ZkirInstruction {
  readonly op: string;
  readonly [operand: string]: unknown;
}

export interface Zkir {
  readonly version: { readonly major: number; readonly minor: number };
  readonly inputs: readonly ZkirInput[];
  readonly instructions: readonly ZkirInstruction[];
}

/** `s * G == R + c * pk` as the circuit spells it. */
export interface Equation {
  readonly responseScalar: unknown;
  readonly challengeScalar: unknown;
  readonly noncePoint: unknown;
  readonly publicKey: unknown;
}

export const POINT_INPUT = 'Point<Jubjub>';
export const FIELD_INPUT = 'Scalar<BLS12-381>';

export const outputsOf = (instruction: ZkirInstruction): readonly unknown[] => {
  const { output, outputs } = instruction;
  if (output !== undefined) return [output];
  return Array.isArray(outputs) ? outputs : [];
};

export const numeric = (operand: unknown): bigint | undefined =>
  typeof operand === 'string' && operand.startsWith('0x')
    ? BigInt(operand)
    : undefined;

/** A def-use view of one circuit, with every `copy` looked through. */
export class Circuit {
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

  /** Every `add(point, point)`. */
  private doublingsOf(point: unknown): ZkirInstruction[] {
    const operand = this.resolve(point);
    return this.withOp('add').filter(
      ({ a, b }) => this.resolve(a) === operand && this.resolve(b) === operand,
    );
  }

  /** Whether `[8]point != O` is asserted, with `[8]point` as three doublings. */
  assertsNotSmallOrder(point: unknown): boolean {
    return this.doublingsOf(point)
      .flatMap(({ output }) => this.doublingsOf(output))
      .flatMap(({ output }) => this.doublingsOf(output))
      .some(({ output }) => this.assertsNotIdentity(output));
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

/**
 * Loads one circuit's ZKIR from a built artifact.
 *
 * @param artifactPath - The directory under `contracts/artifacts`, e.g.
 *   `crypto/signature/test/mocks/MockJubjubSchnorr`.
 * @param circuitName - The provable circuit, e.g. `verifyOfBytes32`.
 * @throws If the artifact has no ZKIR for the circuit.
 */
export function readCircuit(
  artifactPath: string,
  circuitName: string,
): Circuit {
  const path = new URL(
    `../../artifacts/${artifactPath}/zkir/${circuitName}.zkir`,
    import.meta.url,
  );
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (cause) {
    throw new Error(
      `no ZKIR at ${path.pathname}. Compile the contract first, then re-run.`,
      { cause },
    );
  }
  return new Circuit(JSON.parse(text) as Zkir);
}
