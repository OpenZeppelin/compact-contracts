import { createSimulator } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import {
  type ContractAddress,
  type Either,
  Contract as Ex,
  ledger,
  type Token_Note as Note,
  pureCircuits,
} from '../../../../artifacts/token/examples/CustodialConfidentialNoteFungibleTokenExample/contract/index.js';
import {
  type CustodialConfidentialNoteFungibleTokenPrivateState,
  CustodialConfidentialNoteFungibleTokenWitnesses,
  type CustodialWallet,
  type ICustodialConfidentialNoteFungibleTokenWitnesses,
  ISSUER_SALT,
  NOTE_SALT,
  CustodialConfidentialNoteFungibleTokenPrivateState as PrivateState,
} from '../../presets/test/witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

type Ledger = ReturnType<typeof ledger>;
type PS = CustodialConfidentialNoteFungibleTokenPrivateState;
type Identifier = Either<Uint8Array, ContractAddress>;

type ExampleArgs = readonly [Identifier, Uint8Array, Uint8Array];

const secretKey = (label: string): Uint8Array => {
  const sk = new Uint8Array(32);
  sk.set(new TextEncoder().encode(label));
  return sk;
};

const ISSUER_SK = secretKey('ISSUER');
const SUCCESSOR_SK = secretKey('SUCCESSOR');
const ALICE_SK = secretKey('ALICE');
const ISSUER = pureCircuits.deriveIdentifier(ISSUER_SALT, ISSUER_SK);
const SUCCESSOR = pureCircuits.deriveIdentifier(ISSUER_SALT, SUCCESSOR_SK);
const ALICE = pureCircuits.deriveIdentifier(NOTE_SALT, ALICE_SK);
const BOB = pureCircuits.deriveIdentifier(NOTE_SALT, secretKey('BOB'));

/** The witnesses answer from this wallet; a case sets the acting secret. */
const wallet: CustodialWallet = { secretKey: ISSUER_SK };

const ExampleSimulator = createSimulator<
  PS,
  Ledger,
  ICustodialConfidentialNoteFungibleTokenWitnesses<Ledger, PS>,
  Ex<PS>,
  ExampleArgs
>({
  contractFactory: (witnesses) => new Ex<PS>(witnesses),
  defaultPrivateState: () => PrivateState.generate(),
  contractArgs: (issuer, issuerSalt, noteSalt) => [
    issuer,
    issuerSalt,
    noteSalt,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () =>
    CustodialConfidentialNoteFungibleTokenWitnesses<Ledger>(wallet),
  artifactName: 'CustodialConfidentialNoteFungibleTokenExample',
});

describe('CustodialConfidentialNoteFungibleTokenExample', () => {
  let ex: InstanceType<typeof ExampleSimulator>;

  const pathOf = async (note: Note, pk: Identifier) => {
    const path = (await ex.getPublicState()).Token__commitments.findPathForLeaf(
      pureCircuits.commitOf(note, pk),
    );
    if (path === undefined) throw new Error('test setup: note not committed');
    return path.path;
  };

  beforeEach(async () => {
    wallet.secretKey = ISSUER_SK;
    ex = await ExampleSimulator.create([ISSUER, ISSUER_SALT, NOTE_SALT]);
  });

  it('should surface the preset state in ledger()', async () => {
    const state = await ex.getPublicState();

    expect(state.Token__issuerSalt).toStrictEqual(ISSUER_SALT);
    expect(state.Token__noteSalt).toStrictEqual(NOTE_SALT);
    expect(state.Token__commitments.firstFree()).toStrictEqual(0n);
    expect(state.Token__nullifiers.isEmpty()).toStrictEqual(true);
    expect(state.Token__issuedNonces.isEmpty()).toStrictEqual(true);
    expect(state.Token__isInitialized).toStrictEqual(true);
    expect(state.Token__owner).toStrictEqual(ISSUER);
  });

  it('should report the owner the constructor registered', async () => {
    expect(await ex.circuits.impure.owner()).toStrictEqual(ISSUER);
  });

  it('should mint for the issuer and let the holder transfer the note', async () => {
    const note = await ex.circuits.impure.mint(ALICE, 100n);
    const path = await pathOf(note, ALICE);
    wallet.secretKey = ALICE_SK;

    const [out, change] = await ex.circuits.impure.transfer(
      BOB,
      30n,
      note,
      path,
    );

    expect([out.value, change.value]).toStrictEqual([30n, 70n]);
    expect(
      (await ex.getPublicState()).Token__nullifiers.member(
        pureCircuits.nullifierOf(note),
      ),
    ).toStrictEqual(true);
  });

  it('should let the holder burn part of a minted note', async () => {
    const note = await ex.circuits.impure.mint(ALICE, 100n);
    const path = await pathOf(note, ALICE);
    wallet.secretKey = ALICE_SK;

    const change = await ex.circuits.impure.burn(30n, note, path);

    const state = await ex.getPublicState();
    expect(change.value).toStrictEqual(70n);
    expect(
      state.Token__nullifiers.member(pureCircuits.nullifierOf(note)),
    ).toStrictEqual(true);
    expect(state.Token__commitments.firstFree()).toStrictEqual(2n);
  });

  it('should move minting to the successor on transferOwnership', async () => {
    await ex.circuits.impure.transferOwnership(SUCCESSOR);

    expect(await ex.circuits.impure.owner()).toStrictEqual(SUCCESSOR);
    await expectRejection(
      ex.circuits.impure.mint(ALICE, 100n),
      'Ownable: caller is not the owner',
    );
    wallet.secretKey = SUCCESSOR_SK;
    const note = await ex.circuits.impure.mint(ALICE, 100n);
    expect(note.value).toStrictEqual(100n);
    expect(
      (await ex.getPublicState()).Token__commitments.firstFree(),
    ).toStrictEqual(1n);
  });

  it('should reject a deploy with equal salts', async () => {
    await expectRejection(
      ExampleSimulator.create([ISSUER, ISSUER_SALT, ISSUER_SALT]),
      'CustodialConfidentialNoteFungibleToken: salts must differ',
    );
  });
});
