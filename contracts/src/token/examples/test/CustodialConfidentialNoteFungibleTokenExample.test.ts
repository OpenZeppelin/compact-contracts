import type { MerkleTreePathEntry } from '@midnight-ntwrk/compact-runtime';
import { createSimulator } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import {
  type ContractAddress,
  type Either,
  Contract as Ex,
  ledger,
  pureCircuits,
} from '../../../../artifacts/token/examples/CustodialConfidentialNoteFungibleTokenExample/contract/index.js';
import {
  AUDIT_KEY,
  AUDIT_SCALAR,
} from '../../presets/test/simulators/CustodialConfidentialNoteFungibleTokenSimulator.js';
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
const ALICE_SK = secretKey('ALICE');
const ISSUER = pureCircuits.deriveIdentifier(ISSUER_SK, ISSUER_SALT);
const ALICE = pureCircuits.deriveIdentifier(ALICE_SK, NOTE_SALT);
const BOB = pureCircuits.deriveIdentifier(secretKey('BOB'), NOTE_SALT);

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

  const allowPathOf = async (
    account: Identifier,
  ): Promise<MerkleTreePathEntry[]> => {
    const path = (
      await ex.getPublicState()
    ).Token_AllowlistPrivate__allowed.findPathForLeaf(
      pureCircuits.leafOf(account),
    );
    if (path === undefined) throw new Error('test setup: account not listed');
    return path.path;
  };

  beforeEach(async () => {
    wallet.secretKey = ISSUER_SK;
    ex = await ExampleSimulator.create([ISSUER, ISSUER_SALT, NOTE_SALT]);
    await ex.circuits.impure.addAuditor(AUDIT_KEY);
  });

  it('should surface the preset state in ledger()', async () => {
    const state = await ex.getPublicState();

    expect(state.Token__issuerSalt).toStrictEqual(ISSUER_SALT);
    expect(state.Token__noteSalt).toStrictEqual(NOTE_SALT);
    expect(state.Token_Core__commitments.firstFree()).toStrictEqual(0n);
    expect(state.Token_Core__nullifiers.isEmpty()).toStrictEqual(true);
    expect(state.Token_Core__issuedNonces.isEmpty()).toStrictEqual(true);
    expect(state.Token_Ownable__isInitialized).toStrictEqual(true);
    expect(state.Token_Ownable__owner).toStrictEqual(ISSUER);
  });

  it('should report the owner the constructor registered', async () => {
    expect(await ex.circuits.impure.owner()).toStrictEqual(ISSUER);
  });

  it('should mint for the issuer and let the holder transfer the note', async () => {
    await ex.circuits.impure.allow(ALICE);
    await ex.circuits.impure.allow(BOB);
    const note = await ex.circuits.impure.mint(
      ALICE,
      100n,
      await allowPathOf(ALICE),
      AUDIT_KEY,
    );
    const path = (
      await ex.getPublicState()
    ).Token_Core__commitments.findPathForLeaf(
      pureCircuits.commitOf(note, ALICE),
    );
    if (path === undefined) throw new Error('test setup: note not committed');
    wallet.secretKey = ALICE_SK;

    const [out, change] = await ex.circuits.impure.transfer(
      BOB,
      30n,
      note,
      path.path,
      await allowPathOf(BOB),
      AUDIT_KEY,
    );

    expect([out.value, change.value]).toStrictEqual([30n, 70n]);
    expect(
      (await ex.getPublicState()).Token_Core__nullifiers.member(
        pureCircuits.nullifierOf(note),
      ),
    ).toStrictEqual(true);
  });

  it('should surface the allowlist and the frozen set in ledger()', async () => {
    const nullifier = secretKey('NULLIFIER');

    await ex.circuits.impure.allow(ALICE);
    await ex.circuits.impure.freeze(nullifier);

    const state = await ex.getPublicState();
    expect(state.Token_AllowlistPrivate__allowed.firstFree()).toStrictEqual(1n);
    expect([...state.Token_AllowlistPrivate__members]).toStrictEqual([
      pureCircuits.leafOf(ALICE),
    ]);
    expect([...state.Token_Freezelist__frozen]).toStrictEqual([
      { is_left: true, left: nullifier, right: { bytes: new Uint8Array(32) } },
    ]);
    expect(await ex.circuits.impure.isFrozen(nullifier)).toStrictEqual(true);
  });

  it('should not let the holder burn a frozen note', async () => {
    await ex.circuits.impure.allow(ALICE);
    const note = await ex.circuits.impure.mint(
      ALICE,
      100n,
      await allowPathOf(ALICE),
      AUDIT_KEY,
    );
    const path = (
      await ex.getPublicState()
    ).Token_Core__commitments.findPathForLeaf(
      pureCircuits.commitOf(note, ALICE),
    );
    if (path === undefined) throw new Error('test setup: note not committed');
    await ex.circuits.impure.freeze(pureCircuits.nullifierOf(note));
    wallet.secretKey = ALICE_SK;

    await expectRejection(
      ex.circuits.impure.burn(100n, note, path.path, AUDIT_KEY),
      'Freezelist: frozen',
    );
  });

  it('should surface the audit trails in ledger() and open a record with readAuditRecord', async () => {
    await ex.circuits.impure.allow(ALICE);
    const note = await ex.circuits.impure.mint(
      ALICE,
      100n,
      await allowPathOf(ALICE),
      AUDIT_KEY,
    );

    const trails = (await ex.getPublicState()).Token_Audit__auditTrails;
    expect(trails.size()).toStrictEqual(1n);
    const [record] = [...trails.lookup(AUDIT_KEY)];
    const opened = pureCircuits.readAuditRecord(record, AUDIT_SCALAR);
    expect([opened.value, opened.nonce]).toStrictEqual([
      note.value,
      note.nonce,
    ]);
  });

  it('should let the issuer seize a note to a recovery account', async () => {
    await ex.circuits.impure.allow(ALICE);
    const note = await ex.circuits.impure.mint(
      ALICE,
      100n,
      await allowPathOf(ALICE),
      AUDIT_KEY,
    );
    const path = (
      await ex.getPublicState()
    ).Token_Core__commitments.findPathForLeaf(
      pureCircuits.commitOf(note, ALICE),
    );
    if (path === undefined) throw new Error('test setup: note not committed');

    const seized = await ex.circuits.impure.seize(
      ALICE,
      BOB,
      note,
      path.path,
      AUDIT_KEY,
    );

    expect(seized.value).toStrictEqual(100n);
    expect(
      (await ex.getPublicState()).Token_Core__nullifiers.member(
        pureCircuits.nullifierOf(note),
      ),
    ).toStrictEqual(true);
  });

  it('should reject a deploy with equal salts', async () => {
    await expectRejection(
      ExampleSimulator.create([ISSUER, ISSUER_SALT, ISSUER_SALT]),
      'CustodialConfidentialNoteFungibleToken: salts must differ',
    );
  });
});
