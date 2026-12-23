import type {
  MerkleTreePath,
  WitnessContext,
} from '@midnightntwrk/compact-runtime-v1';
import { describe, expect, it } from 'vitest';
import {
  ConfidentialNoteFungibleTokenPrivateState,
  ConfidentialNoteFungibleTokenWitnesses,
  createNoteWallet,
  type NoteCommitmentLedger,
  type NoteWallet,
} from './ConfidentialNoteFungibleTokenNoteWalletWitnesses.js';

const LEAF = new Uint8Array(32).fill(0x0c);

const PATH: MerkleTreePath<Uint8Array> = {
  leaf: LEAF,
  path: [{ sibling: { field: 1n }, goes_left: true }],
};

/** A context whose tree holds only `LEAF`, at `PATH`. */
const context = (): WitnessContext<
  NoteCommitmentLedger,
  ConfidentialNoteFungibleTokenPrivateState
> =>
  ({
    privateState: {},
    ledger: {
      Core__commitments: {
        findPathForLeaf: (leaf: Uint8Array) =>
          Buffer.from(leaf).equals(Buffer.from(LEAF)) ? PATH : undefined,
      },
    },
  }) as unknown as WitnessContext<
    NoteCommitmentLedger,
    ConfidentialNoteFungibleTokenPrivateState
  >;

const witnessesFor = (wallet: NoteWallet) =>
  ConfidentialNoteFungibleTokenWitnesses<NoteCommitmentLedger>(wallet);

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

describe('ConfidentialNoteFungibleTokenNoteWalletWitnesses: createNoteWallet', () => {
  it('should hold a 32-byte secret, an empty input note and nothing planted', () => {
    const wallet = createNoteWallet();

    expect(wallet.secretKey.length).toBe(32);
    expect(wallet.inputNote).toStrictEqual({ value: 0n, nonce: 0n });
    expect(wallet.nonceSeed).toBeUndefined();
    expect(wallet.pathOverride).toBeUndefined();
  });

  it('should draw a distinct secret for every wallet', () => {
    expect(hex(createNoteWallet().secretKey)).not.toBe(
      hex(createNoteWallet().secretKey),
    );
  });

  it('should generate an empty private state', () => {
    expect(ConfidentialNoteFungibleTokenPrivateState.generate()).toStrictEqual(
      {},
    );
  });
});

describe('ConfidentialNoteFungibleTokenNoteWalletWitnesses: wallet reads', () => {
  it('should return the secret key and the input note the wallet holds now', () => {
    const wallet = createNoteWallet();
    const witnesses = witnessesFor(wallet);
    wallet.inputNote = { value: 5n, nonce: 9n };

    expect(witnesses.wit_ConfidentialNoteSK(context())[1]).toBe(
      wallet.secretKey,
    );
    expect(witnesses.wit_ConfidentialNoteInputNote(context())[1]).toStrictEqual(
      { value: 5n, nonce: 9n },
    );
  });
});

describe('ConfidentialNoteFungibleTokenNoteWalletWitnesses: wit_ConfidentialNotePath', () => {
  it('should return the path the tree holds for the commitment', () => {
    const [, path] = witnessesFor(createNoteWallet()).wit_ConfidentialNotePath(
      context(),
      LEAF,
    );

    expect(path).toStrictEqual(PATH);
  });

  it('should return a planted path without reading the tree', () => {
    const planted: MerkleTreePath<Uint8Array> = {
      leaf: new Uint8Array(32),
      path: [],
    };
    const wallet = { ...createNoteWallet(), pathOverride: planted };

    const [, path] = witnessesFor(wallet).wit_ConfidentialNotePath(
      context(),
      new Uint8Array(32).fill(0xff),
    );

    expect(path).toBe(planted);
  });

  it('should throw for a commitment the tree does not hold', () => {
    expect(() =>
      witnessesFor(createNoteWallet()).wit_ConfidentialNotePath(
        context(),
        new Uint8Array(32).fill(0xff),
      ),
    ).toThrow('wit_ConfidentialNotePath: commitment not found in tree');
  });
});

describe('ConfidentialNoteFungibleTokenNoteWalletWitnesses: wit_Seed', () => {
  it('should return a distinct 32-byte seed on every call when none is planted', () => {
    const witnesses = witnessesFor(createNoteWallet());

    const [, first] = witnesses.wit_Seed(context());
    const [, second] = witnesses.wit_Seed(context());

    expect(first.length).toBe(32);
    expect(hex(first)).not.toBe(hex(second));
  });

  it('should return a planted seed verbatim on every call', () => {
    const planted = new Uint8Array(32).fill(0x5e);
    const witnesses = witnessesFor({
      ...createNoteWallet(),
      nonceSeed: planted,
    });

    expect(witnesses.wit_Seed(context())[1]).toBe(planted);
    expect(witnesses.wit_Seed(context())[1]).toBe(planted);
  });

  it('should leave the private state untouched', () => {
    const ctx = context();

    const [state] = witnessesFor(createNoteWallet()).wit_Seed(ctx);

    expect(state).toBe(ctx.privateState);
  });
});
