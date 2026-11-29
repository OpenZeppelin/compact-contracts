// TEST-ONLY WITNESS. NOT FOR PRODUCTION USE.
// Drives the ConfidentialNoteFungibleToken core circuits in off-chain tests.

import { getRandomValues } from 'node:crypto';
import type {
  MerkleTreePath,
  WitnessContext,
} from '@midnight-ntwrk/compact-runtime';
import type { SimulatorOptions } from '@openzeppelin/compact-simulator';

/** A note as the circuits see it: value plus a field-typed nonce. */
export type Note = { value: bigint; nonce: bigint };

/** The `_instanceSalt` every test deployment is initialized with. */
export const INSTANCE_SALT: Uint8Array = (() => {
  const salt = new Uint8Array(32);
  salt.set(new TextEncoder().encode('SALT'));
  return salt;
})();

/**
 * The private inputs the circuits ask for, held in a plain object the spec
 * mutates between calls.
 *
 * A real wallet would keep these in simulator private state, but
 * `setPrivateState` throws on the live backend, and this module's every spend
 * has to name a different input note. Closing the witnesses over a mutable
 * wallet instead keeps one spec file runnable on both backends.
 */
export type NoteWallet = {
  /** Owner spend secret; `pk = derivePk(sk, _instanceSalt)`. */
  secretKey: Uint8Array;
  /** The input note consumed by the next transfer / burn / consume. */
  inputNote: Note;
  /**
   * Fixed nonce-randomness seed. Leave undefined for the production-correct
   * behavior (a fresh secret seed per witness call); set one only to test what
   * a reused seed does.
   */
  nonceSeed?: Uint8Array;
  /**
   * Merkle path returned verbatim instead of one looked up in the live tree.
   * Plants a stale (historical) or mismatched path, which a well-behaved
   * wallet never does.
   */
  pathOverride?: MerkleTreePath<Uint8Array>;
};

export const createNoteWallet = (): NoteWallet => ({
  secretKey: new Uint8Array(getRandomValues(Buffer.alloc(32))),
  inputNote: { value: 0n, nonce: 0n },
});

/** The core declares no private state; the wallet above carries everything. */
export type ConfidentialNoteFungibleTokenPrivateState = Record<string, never>;
export const ConfidentialNoteFungibleTokenPrivateState = {
  generate: (): ConfidentialNoteFungibleTokenPrivateState => ({}),
};

/**
 * The ledger slice the path witness reads. Structural, so this module
 * type-checks without a compiled artifact.
 */
export type NoteCommitmentLedger = {
  Core__commitments: {
    findPathForLeaf(leaf: Uint8Array): MerkleTreePath<Uint8Array> | undefined;
  };
};

export interface IConfidentialNoteFungibleTokenWitnesses<
  L extends NoteCommitmentLedger,
  P,
> {
  wit_ConfidentialNoteSK(context: WitnessContext<L, P>): [P, Uint8Array];
  wit_ConfidentialNoteInputNote(context: WitnessContext<L, P>): [P, Note];
  wit_ConfidentialNotePath(
    context: WitnessContext<L, P>,
    cm: Uint8Array,
  ): [P, MerkleTreePath<Uint8Array>];
  wit_ConfidentialNoteNonceRandomness(
    context: WitnessContext<L, P>,
  ): [P, Uint8Array];
}

export const ConfidentialNoteFungibleTokenWitnesses = <
  L extends NoteCommitmentLedger,
>(
  wallet: NoteWallet,
): IConfidentialNoteFungibleTokenWitnesses<
  L,
  ConfidentialNoteFungibleTokenPrivateState
> => ({
  wit_ConfidentialNoteSK(context) {
    return [context.privateState, wallet.secretKey];
  },
  wit_ConfidentialNoteInputNote(context) {
    return [context.privateState, wallet.inputNote];
  },
  // The circuit passes the input commitment; the wallet answers with its
  // Merkle path, read here from the live commitment tree.
  wit_ConfidentialNotePath(context, cm) {
    const planted = wallet.pathOverride;
    if (planted !== undefined) {
      return [context.privateState, planted];
    }
    const path = context.ledger.Core__commitments.findPathForLeaf(cm);
    if (path === undefined) {
      throw new Error('wit_ConfidentialNotePath: commitment not found in tree');
    }
    return [context.privateState, path];
  },
  // Fresh and secret per call, as the module requires; a fixed seed is only
  // honored when a spec explicitly plants one.
  wit_ConfidentialNoteNonceRandomness(context) {
    return [
      context.privateState,
      wallet.nonceSeed ?? new Uint8Array(getRandomValues(Buffer.alloc(32))),
    ];
  },
});

/** @description `create` options of a note-token simulator. */
export type NoteTokenOptions = SimulatorOptions<
  ConfidentialNoteFungibleTokenPrivateState,
  ReturnType<typeof ConfidentialNoteFungibleTokenWitnesses>
> & {
  /** @description The wallet the witnesses read. Defaults to a fresh one. */
  wallet?: NoteWallet;
  /** @description Defaults to `INSTANCE_SALT`. */
  instanceSalt?: Uint8Array;
};

/**
 * @description `defineSimulator`'s `prepare` for a note-token mock: binds the
 * wallet to the witnesses and exposes it as `sim.wallet`.
 */
export const prepareNoteToken = ({
  wallet = createNoteWallet(),
  instanceSalt = INSTANCE_SALT,
  ...options
}: NoteTokenOptions = {}) => ({
  args: [instanceSalt] as const,
  options: {
    ...options,
    witnesses:
      options.witnesses ?? ConfidentialNoteFungibleTokenWitnesses(wallet),
  },
  fields: { wallet },
});

/**
 * @description `prepare` for the constructor-mint mock: the genesis note and
 * its owner by name, `twice` defaulting to `false`.
 */
export const prepareNoteTokenCtorMint = ({
  note,
  ownerPk,
  twice = false,
  ...rest
}: NoteTokenOptions & { note: Note; ownerPk: bigint; twice?: boolean }) => {
  const { args, ...prepared } = prepareNoteToken(rest);
  return { ...prepared, args: [args[0], note, ownerPk, twice] as const };
};
