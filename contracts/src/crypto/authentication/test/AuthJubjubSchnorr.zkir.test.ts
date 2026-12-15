/**
 * Soundness and privacy checks of `authenticate`,
 * `authenticateForThisContract` and `deriveIdentifier` read from the ZKIR the
 * compiler emits for each mock circuit that calls them, the circuits a proof
 * is made for.
 *
 * Every other suite runs the compiled JavaScript, which binds the contract
 * address and runs the signature check whatever the proof circuit does. This
 * suite pins, in the proof circuit: the address in the challenge is a
 * transcript-bound `kernel.self()` read, both limbs of `c` come from the
 * challenge hash, the challenge and account preimages are ordered and sized
 * as the module's layout says, every check is asserted
 * unconditionally, and no transcript op or public output carries `pk`, the
 * signature, the message or the salt.
 *
 * Dry only: the IR does not depend on the backend, and no circuit runs here.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX until you know which case it is:
 *
 *   1. A check is gone: the module or the compiler no longer binds the
 *      address, orders a preimage as wire format says, asserts a check on
 *      every path, or keeps a private input off the transcript. Do not merge.
 *   2. Only the IR's shape moved (a renamed op, new transcript opcodes, a new
 *      ZKIR version). Read the new IR, confirm each property still holds, then
 *      update the matcher in the same commit and say so.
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
  type ZkirInstruction,
} from '#test-utils/compiler/zkir.js';
import {
  CHALLENGE_TAG,
  IDENTIFIER_TAG,
  TAG_A,
  TAG_B,
} from './AuthJubjubSchnorrTestUtils.js';

const ARTIFACT = 'crypto/authentication/test/mocks/MockAuthJubjubSchnorr';

/**
 * A constant as the IR prints it: its little-endian bytes in hex, high zero
 * bytes dropped.
 */
const printed = (bytes: Uint8Array): string => {
  let end = bytes.length;
  while (end > 1 && bytes[end - 1] === 0) end--;
  return `0x${Buffer.from(bytes.subarray(0, end)).toString('hex')}`;
};

/** A `Bytes<32>` constant as two hash operands: its last byte, then its first 31. */
const bytes32Operands = (bytes: Uint8Array): string[] => [
  printed(bytes.subarray(31)),
  printed(bytes.subarray(0, 31)),
];

/**
 * The transcript ops `kernel.self()` compiles to: a read from the call
 * context (a ledger field read uses other opcodes) whose two result limbs are
 * bound by the last op.
 */
const SELF_READ_PREFIX = [['0x32'], ['0x60', '0x01', '0x01', '0x00']];
const SELF_READ_OPCODES = ['0x0d', '0x01', '0x20'];

/** A hash operand's `alignment` atom: a byte string of `length` bytes. */
const bytesAtom = (length: number) => ({
  tag: 'atom',
  value: { length, tag: 'bytes' },
});

/** A hash operand's `alignment` atom: one field element. */
const FIELD_ATOM = { tag: 'atom', value: { tag: 'field' } };

interface Layout {
  readonly name: string;
  /** Where the account's salt comes from. */
  readonly salt: 'argument' | 'self';
  readonly message: {
    /** Constants the mock puts in the message ahead of its arguments. */
    readonly constants: readonly Uint8Array[];
    /** The byte width of each message field, in declaration order. */
    readonly widths: readonly number[];
  };
}

const CIRCUITS: readonly Layout[] = [
  {
    name: 'authenticate',
    salt: 'argument',
    message: { constants: [], widths: [32] },
  },
  {
    name: 'authenticateOfSplit',
    salt: 'argument',
    message: { constants: [], widths: [16, 16] },
  },
  {
    name: 'authenticateOfTaggedA',
    salt: 'argument',
    message: { constants: [TAG_A], widths: [32, 32] },
  },
  {
    name: 'authenticateOfTaggedB',
    salt: 'argument',
    message: { constants: [TAG_B], widths: [32, 32] },
  },
  {
    name: 'authenticateForThisContract',
    salt: 'self',
    message: { constants: [], widths: [32] },
  },
];

const inputsOf = (instruction: ZkirInstruction | undefined): unknown[] =>
  Array.isArray(instruction?.inputs) ? instruction.inputs : [];

/**
 * The hash operands with each coordinate an `encode` of a point input
 * renamed `<input>.x` or `<input>.y`, so a role reads as the input it is.
 */
const named = (circuit: Circuit, hash: ZkirInstruction | undefined) =>
  circuit.hashed(hash).map((operand) => {
    const encoding = circuit.producerOf(operand);
    if (encoding?.op !== 'encode') return operand;
    const axis = outputsOf(encoding)
      .map((output) => circuit.resolve(output))
      .indexOf(operand);
    return `${circuit.resolve(encoding.input)}.${axis === 0 ? 'x' : 'y'}`;
  });

/** Each `[high, low]` pair a `kernel.self()` read binds, in program order. */
const selfReads = (circuit: Circuit): string[][] => {
  const instructions = circuit.zkir.instructions;
  const publicInputs = new Set(
    circuit.withOp('public_input').map(({ output }) => circuit.resolve(output)),
  );
  return instructions.flatMap((instruction, index) => {
    const operands = inputsOf(instruction).map((operand) =>
      circuit.resolve(operand),
    );
    const limbs = operands.slice(SELF_READ_OPCODES.length);
    const prefix = instructions
      .slice(index - SELF_READ_PREFIX.length, index)
      .map((op) => (op.op === 'impact' ? inputsOf(op).map(String) : []));
    return instruction.op === 'impact' &&
      operands.slice(0, SELF_READ_OPCODES.length).join() ===
        SELF_READ_OPCODES.join() &&
      limbs.length === 2 &&
      limbs.every((limb) => publicInputs.has(limb)) &&
      JSON.stringify(prefix) === JSON.stringify(SELF_READ_PREFIX)
      ? [limbs]
      : [];
  });
};

/**
 * What would let a check be skipped: a `cond_select` other than a negation
 * `cond_select(a == b, 0, 1)` (a branch compiles to a `cond_select` over a
 * computed value), an assert over another op, or a guarded transcript op or
 * public input.
 */
const branches = (circuit: Circuit): unknown[] => [
  ...circuit
    .withOp('cond_select')
    .filter(({ a, b }) => numeric(a) !== 0n || numeric(b) !== 1n),
  ...circuit
    .withOp('assert')
    .map(({ cond }) => circuit.producerOf(cond)?.op)
    .filter(
      (op) => !['test_eq', 'less_than', 'cond_select'].includes(String(op)),
    ),
  ...circuit.withOp('impact').filter(({ guard }) => numeric(guard) !== 1n),
  ...circuit.withOp('public_input').filter(({ guard }) => guard !== null),
];

describe.skipIf(isLiveBackend())('AuthJubjubSchnorr ZKIR', () => {
  describe.each(CIRCUITS)('$name', ({ name, salt, message }) => {
    let circuit: Circuit;
    let equations: Equation[];
    let equation: Equation | undefined;
    let saltInputs: string[];
    let keyInput: string;
    let noncePointInput: string;
    let responseInput: string;
    let grindNonceInput: string;
    let messageInputs: string[];
    let challengeHash: ZkirInstruction | undefined;
    let accountHash: ZkirInstruction | undefined;

    beforeAll(() => {
      circuit = readCircuit(ARTIFACT, name);
      equations = circuit.equations();
      [equation] = equations;
      // The wrapper's parameters: `salt` (two limbs) when it takes one, `pk`,
      // the signature's `r`, `s` and `grindNonce`, then the message arguments.
      const names = circuit.zkir.inputs.map(({ name: input }) => input);
      saltInputs = salt === 'argument' ? names.splice(0, 2) : [];
      [keyInput, noncePointInput, responseInput, grindNonceInput] = names;
      messageInputs = names.slice(4);
      challengeHash = circuit.producerOf(
        circuit.producerOf(
          circuit.producerOf(circuit.roundTripNative(equation?.challengeScalar))
            ?.divisor,
        )?.bytes,
      );
      accountHash = circuit
        .withOp('persistent_hash')
        .find((hash) => hash !== challengeHash);
    });

    it('is ZKIR major version 3, the format this matcher reads', () => {
      expect(circuit.zkir.version.major).toBe(3);
    });

    it('takes the parameters in the order the matcher reads them', () => {
      expect(
        [keyInput, noncePointInput, responseInput].map((input) =>
          circuit.inputType(input),
        ),
      ).toStrictEqual([POINT_INPUT, POINT_INPUT, FIELD_INPUT]);
      expect(circuit.withOp('persistent_hash')).toHaveLength(2);
    });

    it('asserts one s * G == R + c * pk over the signature and key inputs', () => {
      expect(equations).toHaveLength(1);
      expect(circuit.resolve(equation?.noncePoint)).toBe(noncePointInput);
      expect(circuit.resolve(equation?.publicKey)).toBe(keyInput);
      expect(circuit.roundTripNative(equation?.responseScalar)).toBe(
        responseInput,
      );
    });

    it('asserts the key checks and the nonce point checks', () => {
      expect(circuit.assertsNotIdentity(keyInput)).toBe(true);
      expect(circuit.assertsNotSmallOrder(keyInput)).toBe(true);
      expect(circuit.assertsCanonical(keyInput)).toBe(true);
      expect(circuit.assertsNotIdentity(noncePointInput)).toBe(true);
      expect(circuit.assertsCanonical(noncePointInput)).toBe(true);
    });

    it('derives both limbs of the c in the equation from the challenge hash, round-tripped and its top byte below 15', () => {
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

      expect(field?.op).toBe('reconstitute_field');
      expect(field?.bits).toBe(248);
      expect(limbs?.op).toBe('bytes_into_natives');
      expect(
        [field?.divisor, field?.modulus].map((limb) => circuit.resolve(limb)),
      ).toStrictEqual(
        (limbs ? outputsOf(limbs) : [])
          .map((limb) => circuit.resolve(limb))
          .reverse(),
      );
      expect(topByteBounds).toHaveLength(1);
      expect(challengeHash?.op).toBe('persistent_hash');
    });

    it('binds the challenge address to a kernel.self() read', () => {
      const address = circuit.hashed(challengeHash).slice(2, 4);

      expect(selfReads(circuit)).toContainEqual(address);
    });

    it('hashes [challengeTag, address, R.x, R.y, pk.x, pk.y, message, grindNonce] into the challenge', () => {
      const address = circuit.hashed(challengeHash).slice(2, 4);

      expect(named(circuit, challengeHash)).toStrictEqual([
        ...bytes32Operands(CHALLENGE_TAG),
        ...address,
        `${noncePointInput}.x`,
        `${noncePointInput}.y`,
        `${keyInput}.x`,
        `${keyInput}.y`,
        ...message.constants.flatMap(bytes32Operands),
        ...messageInputs,
        grindNonceInput,
      ]);
    });

    it('hashes [identifierTag, salt, pk.x, pk.y] into the account', () => {
      const accountSalt = circuit.hashed(accountHash).slice(2, 4);

      expect(named(circuit, accountHash)).toStrictEqual([
        ...bytes32Operands(IDENTIFIER_TAG),
        ...(salt === 'argument' ? saltInputs : accountSalt),
        `${keyInput}.x`,
        `${keyInput}.y`,
      ]);
      if (salt === 'self') {
        expect(selfReads(circuit)).toContainEqual(accountSalt);
      }
    });

    it('hashes the challenge as Bytes<32>, Bytes<32>, four fields, the message widths and Bytes<8>', () => {
      expect(challengeHash?.alignment).toStrictEqual([
        bytesAtom(32),
        bytesAtom(32),
        FIELD_ATOM,
        FIELD_ATOM,
        FIELD_ATOM,
        FIELD_ATOM,
        ...message.widths.map(bytesAtom),
        bytesAtom(8),
      ]);
    });

    it('hashes the account as Bytes<32>, Bytes<32> and two fields', () => {
      expect(accountHash?.alignment).toStrictEqual([
        bytesAtom(32),
        bytesAtom(32),
        FIELD_ATOM,
        FIELD_ATOM,
      ]);
    });

    it('asserts every check unconditionally', () => {
      expect(branches(circuit)).toStrictEqual([]);
    });

    it('puts no circuit input on the transcript', () => {
      const transcript = new Set(
        circuit
          .withOp('public_input')
          .map(({ output }) => circuit.resolve(output)),
      );
      const operands = circuit
        .withOp('impact')
        .flatMap(inputsOf)
        .map((operand) => circuit.resolve(operand));

      expect(
        operands.filter(
          (operand) =>
            numeric(operand) === undefined && !transcript.has(operand),
        ),
      ).toStrictEqual([]);
    });

    it('outputs only the account the mock discloses, as a left with a zero right arm', () => {
      const [output] = circuit.withOp('output');
      const accountLimbs = circuit
        .withOp('bytes_into_natives')
        .find(
          ({ bytes }) =>
            circuit.resolve(bytes) === circuit.resolve(accountHash?.output),
        );

      expect(circuit.withOp('output')).toHaveLength(1);
      expect(
        (Array.isArray(output?.vals) ? output.vals : []).map((value) =>
          circuit.resolve(value),
        ),
      ).toStrictEqual([
        '0x01',
        ...(accountLimbs ? outputsOf(accountLimbs) : [])
          .map((limb) => circuit.resolve(limb))
          .reverse(),
        '0x00',
        '0x00',
      ]);
    });
  });

  describe('deriveIdentifier', () => {
    let circuit: Circuit;
    let keyInput: string | undefined;

    beforeAll(() => {
      circuit = readCircuit(ARTIFACT, 'deriveIdentifier');
      keyInput = circuit.zkir.inputs.find(
        ({ type }) => type === POINT_INPUT,
      )?.name;
    });

    it('asserts the key checks', () => {
      expect(circuit.assertsNotIdentity(keyInput)).toBe(true);
      expect(circuit.assertsNotSmallOrder(keyInput)).toBe(true);
      expect(circuit.assertsCanonical(keyInput)).toBe(true);
    });

    it('asserts every check unconditionally', () => {
      expect(branches(circuit)).toStrictEqual([]);
    });
  });
});
