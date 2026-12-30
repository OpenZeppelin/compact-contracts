import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockCallDigest,
} from '../../../../artifacts/crypto/test/mocks/MockCallDigest/contract/index.js';

/** The mock's argument tuple: `[Bytes<32>, Uint<128>]`. */
export type CallArgs = [Uint8Array, bigint];

/** The mock's struct nonce: a single-use value, a deadline and a generation. */
export type ExpiringNonce = {
  value: Uint8Array;
  deadline: bigint;
  generation: bigint;
};

/** The mock's struct arguments, the fields of `CallArgs` by name. */
export type Withdrawal = { to: Uint8Array; amount: bigint };

/** The mock declares no witnesses, so it keeps no private state. */
export type CallDigestPrivateState = Record<string, never>;
export const CallDigestWitnesses = () => ({});

/**
 * Type constructor args
 */
type CallDigestArgs = readonly [];

const CallDigestSimulatorBase = createSimulator<
  CallDigestPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof CallDigestWitnesses>,
  MockCallDigest<CallDigestPrivateState>,
  CallDigestArgs
>({
  contractFactory: (witnesses) =>
    new MockCallDigest<CallDigestPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => CallDigestWitnesses(),
  artifactName: 'MockCallDigest',
});

/**
 * CallDigest Simulator
 *
 * Each method is a thin pass-through to the mock's matching circuit.
 * `digest` and `digestForThisContract` are at `N = Uint<64>` and
 * `A = [Bytes<32>, Uint<128>]`, `digestOfStructs` at two structs.
 */
export class CallDigestSimulator extends CallDigestSimulatorBase {
  static async create(
    options: SimulatorOptions<
      CallDigestPrivateState,
      ReturnType<typeof CallDigestWitnesses>
    > = {},
  ): Promise<CallDigestSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<CallDigestSimulator>;
  }

  /** @description `CallDigest.digest`. */
  public digest(
    operation: Uint8Array,
    salt: Uint8Array,
    nonce: bigint,
    args: CallArgs,
  ): Promise<Uint8Array> {
    return this.circuits.pure.digest(operation, salt, nonce, args);
  }

  /** @description `CallDigest.digestForThisContract`. */
  public digestForThisContract(
    operation: Uint8Array,
    nonce: bigint,
    args: CallArgs,
  ): Promise<Uint8Array> {
    return this.circuits.impure.digestForThisContract(operation, nonce, args);
  }

  /** @description `CallDigest.digest` at `N = ExpiringNonce`, `A = Withdrawal`. */
  public digestOfStructs(
    operation: Uint8Array,
    salt: Uint8Array,
    nonce: ExpiringNonce,
    args: Withdrawal,
  ): Promise<Uint8Array> {
    return this.circuits.pure.digestOfStructs(operation, salt, nonce, args);
  }
}
