import { randomBytes } from 'node:crypto';
import type {
  MerkleTreePath,
  MerkleTreePathEntry,
} from '@midnightntwrk/compact-runtime-v1';
import type { Note } from './simulators/ConfidentialNoteFungibleTokenSimulator.js';

// Fixed `Field` owner keys. The compatibility vectors are taken under ALICE
// and BOB, so these values are wire format for the suite.
export const ALICE =
  262435359501940701077170570879675701887870845687505442111448399011781289948n;
export const BOB =
  344276579544533517982599300854761839187242673723343653825854326549587965504n;
export const CAROL =
  12662388945226965144858226611591235818689813197240132525010154777110158156n;

/** The concurrency parties' owner keys, keyed by actor name. */
export const PARTY_KEYS: Readonly<Record<'alice' | 'bob', bigint>> = {
  alice:
    83889719528734968092114839393335512343252141401239389403439297298141807763n,
  bob: 80137238256874214707113873014887729969719248345115487950364812965232179365n,
};

/** A deterministic 32-byte seed from a label, zero-padded. */
export const labelledSeed = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

/** A fresh secret seed, as a wallet draws one per call. */
export const freshSeed = (): Uint8Array => new Uint8Array(randomBytes(32));

export const ZERO_SEED = new Uint8Array(32);

/** A path of default entries, for a leaf the tree does not hold. */
export const ZERO_PATH: MerkleTreePathEntry[] = Array.from(
  { length: 32 },
  () => ({ sibling: { field: 0n }, goes_left: false }),
);

/** The ledger slice a path lookup reads. */
export type CommitmentTree = {
  Core__commitments: {
    findPathForLeaf(leaf: Uint8Array): MerkleTreePath<Uint8Array> | undefined;
  };
};

/** Computes a note's commitment under a `Field` owner key. */
export type CommitOf = (note: Note, ownerPk: bigint) => Promise<Uint8Array>;

/**
 * The sibling entries from `note`'s leaf under `ownerPk` to the tree's
 * current root.
 *
 * @throws If the tree holds no such leaf.
 */
export const pathFor = async (
  tree: CommitmentTree,
  commitOf: CommitOf,
  note: Note,
  ownerPk: bigint,
): Promise<MerkleTreePathEntry[]> => {
  const path = tree.Core__commitments.findPathForLeaf(
    await commitOf(note, ownerPk),
  );
  if (path === undefined) {
    throw new Error('pathFor: note is not committed under that key');
  }
  return path.path;
};
