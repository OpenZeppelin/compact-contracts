import { createHash } from 'node:crypto';
import {
  type AlignedValue,
  type CallProofData,
  type ChargedState,
  type ContractAddress,
  type Effects,
  encodeContractAddress,
  type PublicAddress,
} from '@midnightntwrk/compact-runtime-v1';
import type { Deployed } from '#test-utils/c2c/CrossContractWorld.js';
import { contractCaller, userCaller } from '#test-utils/c2c/caller.js';
import {
  type ContractInfo,
  parseContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import {
  replayTranscript,
  transcriptOf,
} from '#test-utils/concurrency/replayTranscript.js';
import type { Call } from '#test-utils/concurrency/types.js';
import { AuthPrfPseudonymPrivateState } from './AuthPrfPseudonymWitnesses.js';
import { deriveIdentifier, type Identifier } from './authentication.js';

/**
 * Shared by the fixtures and specs that run on `CrossContractWorld`: accounts,
 * callers, and what a recorded call shows.
 */

const ZERO_BYTES = new Uint8Array(32);
const ZERO_CONTRACT = '00'.repeat(32);

/**
 * 32 bytes from a label. The last one is never zero: a transcript drops the
 * trailing zeros of a value, so a search for such a value finds nothing.
 */
export const digest32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(createHash('sha256').update(label).digest());
  bytes[31] |= 1;
  return bytes;
};

/** The salt every contract here derives its key accounts under. */
export const SALT = digest32('CALLER_SALT');

/** A secret key and the account it has under {@link SALT}. */
export const makeKeyUser = (label: string) => {
  const secretKey = digest32(`${label}_SK`);
  return { secretKey, identifier: deriveIdentifier(secretKey, SALT) };
};

export type KeyUser = ReturnType<typeof makeKeyUser>;

/** A deployed contract whose entry points for keys answer with a private state. */
export type KeyHolder = Deployed<AuthPrfPseudonymPrivateState>;

/** Acts as `user` in one call. */
export const as = (user: KeyUser) => ({
  privateState: AuthPrfPseudonymPrivateState.withSecretKey(user.secretKey),
});

/** A guarded circuit. Its entry point for keys carries the bare name. */
export interface Guarded {
  readonly circuit: string;
  readonly args: readonly unknown[];
}

/** The entry point for contracts of a guarded circuit. */
export const asContract = (circuit: string): string => `${circuit}AsContract`;

/** The circuit of the calling contract that forwards to {@link asContract}. */
export const forwarderTo = (circuit: string): string =>
  `call${circuit.charAt(0).toUpperCase()}${circuit.slice(1)}AsContract`;

/** Names the calls of one key holder in a race. */
export const keyCalls =
  (actor: string) =>
  (circuit: string, args: readonly unknown[] = []): Call => ({
    actor,
    circuitId: circuit,
    args,
  });

/** Names the calls of the contract at `address` in a race. */
export const contractCalls =
  (actor: string, address: ContractAddress) =>
  (circuit: string, args: readonly unknown[] = []): Call => ({
    actor,
    circuitId: asContract(circuit),
    args,
    caller: contractCaller(address),
  });

/** A contract address as a circuit takes it. */
export const contractRef = (address: ContractAddress) => ({
  bytes: encodeContractAddress(address),
});

/** The account of a contract. */
export const contractAccount = (address: ContractAddress): Identifier => ({
  is_left: false,
  left: ZERO_BYTES,
  right: contractRef(address),
});

/** The owner a renounce leaves. */
export const ZERO_KEY_ACCOUNT: Identifier = {
  is_left: true,
  left: ZERO_BYTES,
  right: { bytes: ZERO_BYTES },
};

export const ZERO_CONTRACT_ACCOUNT = contractAccount(ZERO_CONTRACT);
export const ZERO_CONTRACT_ADDRESS: ContractAddress = ZERO_CONTRACT;

/** Address of a contract that holds nothing anywhere. */
export const STRANGER_CONTRACT: ContractAddress = '77'.repeat(32);

export const USER = userCaller('33'.repeat(32));

/** Who can start a transaction without being a contract. */
export const TOP_LEVEL_CALLERS: readonly (readonly [
  string,
  PublicAddress | undefined,
])[] = [
  ['no caller', undefined],
  ['a user', USER],
];

/** One caller of each kind. */
export const ANY_CALLER: typeof TOP_LEVEL_CALLERS = [
  ...TOP_LEVEL_CALLERS,
  ['a contract', contractCaller(STRANGER_CONTRACT)],
];

/** Everyone a transcript built for the contract at `address` must not replay under. */
export const callersOtherThan = (
  address: ContractAddress,
): typeof TOP_LEVEL_CALLERS => [
  ...ANY_CALLER,
  ['a user with the same bytes', userCaller(address)],
];

export const NOT_A_CONTRACT = 'AuthContractCaller: caller is not a contract';
export const ZERO_CALLER = 'AuthContractCaller: zero caller';
export const NO_SECRET_KEY_IN_CALLEE = "invoked witness 'wit_SecretKey'";
/** What the runtime says when a pinned read has another value. */
export const MISMATCH = 'mismatch between expected';

/** Re-executes the public half of `call` against `against`. Throws on a changed read. */
export const replay = (
  call: CallProofData,
  against: ChargedState,
  caller?: PublicAddress,
): ChargedState => replayTranscript(transcriptOf(call), against, caller);

/**
 * The parts of a recorded value, in hex. Trailing zeros are dropped, so
 * `false` and a zero part are `''`.
 */
const partsOf = ({ value }: AlignedValue): string[] =>
  value.map((part) => Buffer.from(part).toString('hex'));

/** The values `call` pins, in order. */
export const pinnedReads = (call: CallProofData): string[][] =>
  call.publicTranscript.flatMap((op) =>
    typeof op === 'object' && 'popeq' in op ? [partsOf(op.popeq.result)] : [],
  );

/** The values `call` hands to the prover only, in order. */
export const privateOutputs = (call: CallProofData): string[][] =>
  call.privateTranscriptOutputs.map(partsOf);

/** What a call to `callee` leaves in the private outputs of the calling contract. */
export const privateOutputsOfCalling = (callee: CallProofData): string[][] => {
  if (callee.commCommData === undefined) {
    throw new Error('not the call of a contract to another');
  }
  // The first byte is the header of the field encoding.
  const randomness = callee.commCommData.commCommRand.slice(2);
  return [partsOf(callee.output), [randomness.replace(/(00)+$/, '')]];
};

export const READ_TRUE = ['01'];
export const READ_FALSE = [''];
/**
 * `kernel.caller()` read as the contract at `address`: that there is a
 * caller, then which one.
 */
export const readCaller = (address: ContractAddress) => [
  ['01'],
  ['01', address, ''],
];
/** A stored account read as the contract at `address`. */
export const readContractAccount = (address: ContractAddress) => [
  '',
  '',
  address,
];

export const NO_EFFECTS: Effects = {
  claimedNullifiers: [],
  claimedShieldedReceives: [],
  claimedShieldedSpends: [],
  claimedContractCalls: [],
  shieldedMints: new Map(),
  unshieldedMints: new Map(),
  unshieldedInputs: new Map(),
  unshieldedOutputs: new Map(),
  claimedUnshieldedSpends: new Map(),
};

/** Effects carry addresses and hashes as hex strings, the rest carries bytes. */
const holds = (value: unknown, needle: Uint8Array): boolean => {
  if (value instanceof Uint8Array) {
    return Buffer.from(value).includes(needle);
  }
  if (typeof value === 'string') {
    return value.includes(Buffer.from(needle).toString('hex'));
  }
  if (value instanceof Map) {
    return holds([...value], needle);
  }
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some((child) => holds(child, needle));
  }
  return false;
};

/** The fields of `call` that contain `needle`. */
export const fieldsHolding = (
  call: CallProofData,
  needle: Uint8Array,
): string[] =>
  Object.entries({
    input: call.input,
    output: call.output,
    publicTranscript: call.publicTranscript,
    privateTranscriptOutputs: call.privateTranscriptOutputs,
    effects: call.finalQueryContext.effects,
  })
    .filter(([, field]) => holds(field, needle))
    .map(([name]) => name);

const mentionsStruct = (node: unknown, struct: string): boolean => {
  if (typeof node !== 'object' || node === null) return false;
  const { 'type-name': typeName, name } = node as Record<string, unknown>;
  return (
    (typeName === 'Struct' && name === struct) ||
    Object.values(node).some((child) => mentionsStruct(child, struct))
  );
};

/** The circuits with a `Caller` anywhere in a parameter type. */
export const circuitsTakingCaller = (info: ContractInfo): string[] =>
  info.circuits
    .filter(({ arguments: parameters }) => mentionsStruct(parameters, 'Caller'))
    .map(({ name }) => name);

/** Two circuits, of which `open` takes a `Caller`. */
export const CONTRACT_TAKING_CALLER = parseContractInfo(
  JSON.stringify({
    'compiler-version': '0.0.0',
    'language-version': '0.0.0',
    'runtime-version': '0.0.0',
    circuits: [
      {
        name: 'open',
        pure: false,
        proof: true,
        arguments: [
          {
            name: 'caller',
            type: {
              'type-name': 'Struct',
              name: 'Caller',
              elements: [
                {
                  name: 'identifier',
                  type: { 'type-name': 'Bytes', length: 32 },
                },
              ],
            },
          },
        ],
        'result-type': { 'type-name': 'Tuple', types: [] },
      },
      {
        name: 'closed',
        pure: false,
        proof: true,
        arguments: [
          { name: 'Caller', type: { 'type-name': 'Bytes', length: 32 } },
        ],
        'result-type': { 'type-name': 'Tuple', types: [] },
      },
    ],
    witnesses: [],
    contracts: [],
    ledger: [],
  }),
  'hand-written',
);
