import type { Secp256k1Point } from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import type { EcdsaSignature } from '#test-utils/fixtures/ecdsa.js';
import {
  Contract as CallDigestSignedCall,
  type Ledger,
  ledger,
} from '../../../artifacts/integration/CallDigestSignedCall/contract/index.js';

type EmptyPrivateState = Record<string, never>;

// biome-ignore lint/complexity/noBannedTypes: the contract declares no witnesses
type NoWitnesses = {};

type CallDigestSignedCallArgs = readonly [owner: Secp256k1Point];

const CallDigestSignedCallSimulatorBase = createSimulator<
  EmptyPrivateState,
  Ledger,
  NoWitnesses,
  CallDigestSignedCall<EmptyPrivateState>,
  CallDigestSignedCallArgs
>({
  contractFactory: (witnesses) =>
    new CallDigestSignedCall<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: (owner) => [owner],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ({}),
  artifactName: 'CallDigestSignedCall',
});

/**
 * Drives the CallDigestSignedCall contract, whose `withdraw` and `refund`
 * each take the owner's signature over a `CallDigest.digestForThisContract`
 * digest and consume one nonce.
 */
export class CallDigestSignedCallSimulator extends CallDigestSignedCallSimulatorBase {
  static async create(
    owner: Secp256k1Point,
    options: SimulatorOptions<EmptyPrivateState, NoWitnesses> = {},
  ): Promise<CallDigestSignedCallSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [owner],
      options,
    ) as Promise<CallDigestSignedCallSimulator>;
  }

  /** Passes when `signature` covers `withdraw`, the next nonce and the arguments. */
  public withdraw(
    to: Uint8Array,
    amount: bigint,
    signature: EcdsaSignature,
  ): Promise<[]> {
    return this.circuits.impure.withdraw(to, amount, signature);
  }

  /** Passes when `signature` covers `refund`, the next nonce and the arguments. */
  public refund(
    to: Uint8Array,
    amount: bigint,
    signature: EcdsaSignature,
  ): Promise<[]> {
    return this.circuits.impure.refund(to, amount, signature);
  }
}
