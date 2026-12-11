import type { MerkleTreePathEntry } from '@midnight-ntwrk/compact-runtime';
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
  AUDIT_KEY,
  AUDIT_SCALAR,
  EK_SCALAR,
  ENC_PK,
  TOKEN_DECIMALS,
  TOKEN_NAME,
  TOKEN_SYMBOL,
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

type ExampleArgs = readonly [
  Identifier,
  Uint8Array,
  Uint8Array,
  string,
  string,
  bigint,
];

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
  contractArgs: (issuer, issuerSalt, noteSalt, name, symbol, decimals) => [
    issuer,
    issuerSalt,
    noteSalt,
    name,
    symbol,
    decimals,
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

  const allowPathOf = async (
    account: Identifier,
  ): Promise<MerkleTreePathEntry[]> => {
    const path = (await ex.getPublicState()).Token__allowed.findPathForLeaf(
      pureCircuits.leafOf(account),
    );
    if (path === undefined) throw new Error('test setup: account not listed');
    return path.path;
  };

  /** Lists `account` and mints it a 100 note. */
  const mintTo = async (account: Identifier): Promise<Note> => {
    await ex.circuits.impure.allow(account);
    return ex.circuits.impure.mint(
      account,
      ENC_PK,
      100n,
      await allowPathOf(account),
      AUDIT_KEY,
    );
  };

  beforeEach(async () => {
    wallet.secretKey = ISSUER_SK;
    ex = await ExampleSimulator.create([
      ISSUER,
      ISSUER_SALT,
      NOTE_SALT,
      TOKEN_NAME,
      TOKEN_SYMBOL,
      TOKEN_DECIMALS,
    ]);
    await ex.circuits.impure.addAuditor(AUDIT_KEY);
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
    expect(state.Token__ownerRevision).toStrictEqual(0n);
    expect(state.Token__auditorRevision).toStrictEqual(1n);
    expect(state.Token__blockRevisions.isEmpty()).toStrictEqual(true);
    expect([
      state.Token__name,
      state.Token__symbol,
      state.Token__decimals,
    ]).toStrictEqual([TOKEN_NAME, TOKEN_SYMBOL, TOKEN_DECIMALS]);
  });

  it('should report the owner the constructor registered', async () => {
    expect(await ex.circuits.impure.owner()).toStrictEqual(ISSUER);
  });

  it('should mint for the issuer and let the holder transfer the note', async () => {
    await ex.circuits.impure.allow(BOB);
    const note = await mintTo(ALICE);
    const path = await pathOf(note, ALICE);
    wallet.secretKey = ALICE_SK;

    const [out, change] = await ex.circuits.impure.transfer(
      BOB,
      ENC_PK,
      ENC_PK,
      30n,
      note,
      path,
      await allowPathOf(BOB),
      await allowPathOf(ALICE),
      AUDIT_KEY,
    );

    expect([out.value, change.value]).toStrictEqual([30n, 70n]);
    expect(
      (await ex.getPublicState()).Token__nullifiers.member(
        pureCircuits.nullifierOf(note),
      ),
    ).toStrictEqual(true);
  });

  it('should let the holder burn part of a minted note', async () => {
    const note = await mintTo(ALICE);
    const path = await pathOf(note, ALICE);
    wallet.secretKey = ALICE_SK;

    const change = await ex.circuits.impure.burn(
      30n,
      note,
      path,
      await allowPathOf(ALICE),
      ENC_PK,
      AUDIT_KEY,
    );

    const state = await ex.getPublicState();
    expect(change.value).toStrictEqual(70n);
    expect(
      state.Token__nullifiers.member(pureCircuits.nullifierOf(note)),
    ).toStrictEqual(true);
    expect(state.Token__commitments.firstFree()).toStrictEqual(2n);
  });

  it('should move minting to the successor on transferOwnership', async () => {
    await ex.circuits.impure.allow(ALICE);
    const alicePath = await allowPathOf(ALICE);
    await ex.circuits.impure.transferOwnership(SUCCESSOR);

    expect(await ex.circuits.impure.owner()).toStrictEqual(SUCCESSOR);
    expect((await ex.getPublicState()).Token__ownerRevision).toStrictEqual(1n);
    await expectRejection(
      ex.circuits.impure.mint(ALICE, ENC_PK, 100n, alicePath, AUDIT_KEY),
      'Ownable: caller is not the owner',
    );
    wallet.secretKey = SUCCESSOR_SK;
    const note = await ex.circuits.impure.mint(
      ALICE,
      ENC_PK,
      100n,
      alicePath,
      AUDIT_KEY,
    );
    expect(note.value).toStrictEqual(100n);
    expect(
      (await ex.getPublicState()).Token__commitments.firstFree(),
    ).toStrictEqual(1n);
  });

  it('should surface the allowlist and the blocked set in ledger()', async () => {
    const nullifier = secretKey('NULLIFIER');

    await ex.circuits.impure.allow(ALICE);
    await ex.circuits.impure.block(nullifier);

    const state = await ex.getPublicState();
    expect(state.Token__allowed.firstFree()).toStrictEqual(1n);
    expect([...state.Token__members]).toStrictEqual([
      pureCircuits.leafOf(ALICE),
    ]);
    expect([...state.Token__blocked]).toStrictEqual([
      { is_left: true, left: nullifier, right: { bytes: new Uint8Array(32) } },
    ]);
    expect([...state.Token__blockRevisions]).toStrictEqual([[nullifier, 1n]]);
    expect(await ex.circuits.impure.isBlocked(nullifier)).toStrictEqual(true);
  });

  it('should not let the holder burn a blocked note', async () => {
    const note = await mintTo(ALICE);
    const path = await pathOf(note, ALICE);
    await ex.circuits.impure.block(pureCircuits.nullifierOf(note));
    wallet.secretKey = ALICE_SK;

    await expectRejection(
      ex.circuits.impure.burn(
        100n,
        note,
        path,
        await allowPathOf(ALICE),
        ENC_PK,
        AUDIT_KEY,
      ),
      'CustodialConfidentialNoteFungibleToken: note blocked',
    );
  });

  it('should not let a holder the issuer disallows burn its note', async () => {
    const note = await mintTo(ALICE);
    const path = await pathOf(note, ALICE);
    const allowPath = await allowPathOf(ALICE);
    await ex.circuits.impure.disallow(ALICE, allowPath);
    wallet.secretKey = ALICE_SK;

    await expectRejection(
      ex.circuits.impure.burn(100n, note, path, allowPath, ENC_PK, AUDIT_KEY),
      'AllowlistPrivate: account not allowed',
    );
    expect(
      (await ex.getPublicState()).Token__nullifiers.member(
        pureCircuits.nullifierOf(note),
      ),
    ).toStrictEqual(false);
  });

  it('should let the holder burn a note the issuer unblocks', async () => {
    const note = await mintTo(ALICE);
    const path = await pathOf(note, ALICE);
    const nullifier = pureCircuits.nullifierOf(note);
    await ex.circuits.impure.block(nullifier);
    await ex.circuits.impure.unblock(nullifier);
    wallet.secretKey = ALICE_SK;

    const change = await ex.circuits.impure.burn(
      30n,
      note,
      path,
      await allowPathOf(ALICE),
      ENC_PK,
      AUDIT_KEY,
    );

    expect(change.value).toStrictEqual(70n);
    expect(await ex.circuits.impure.isBlocked(nullifier)).toStrictEqual(false);
  });

  it('should not mint to an account the issuer disallows', async () => {
    await ex.circuits.impure.allow(ALICE);
    const allowPath = await allowPathOf(ALICE);
    await ex.circuits.impure.disallow(ALICE, allowPath);

    expect([...(await ex.getPublicState()).Token__members]).toStrictEqual([]);
    await expectRejection(
      ex.circuits.impure.mint(ALICE, ENC_PK, 100n, allowPath, AUDIT_KEY),
      'AllowlistPrivate: account not allowed',
    );
  });

  it('should not mint under an auditor key the issuer removes', async () => {
    await ex.circuits.impure.allow(ALICE);
    const allowPath = await allowPathOf(ALICE);
    await ex.circuits.impure.removeAuditor(AUDIT_KEY);

    expect(
      (await ex.getPublicState()).Token__auditTrails.member(AUDIT_KEY),
    ).toStrictEqual(false);
    await expectRejection(
      ex.circuits.impure.mint(ALICE, ENC_PK, 100n, allowPath, AUDIT_KEY),
      'ConfidentialNoteFungibleTokenAudit: unknown auditor',
    );
  });

  it('should surface the audit trails in ledger() and open a record with readAuditRecord', async () => {
    const note = await mintTo(ALICE);

    const trails = (await ex.getPublicState()).Token__auditTrails;
    expect(trails.size()).toStrictEqual(1n);
    const [record] = [...trails.lookup(AUDIT_KEY)];
    const opened = pureCircuits.readAuditRecord(record, AUDIT_SCALAR);
    expect([opened.value, opened.nonce]).toStrictEqual([
      note.value,
      note.nonce,
    ]);
  });

  it('should surface the deliveries in ledger() and open an entry with readDelivery', async () => {
    const note = await mintTo(ALICE);

    const [entry, ...rest] = [...(await ex.getPublicState()).Token__deliveries];
    expect(rest).toStrictEqual([]);
    expect(pureCircuits.readDelivery(entry, EK_SCALAR)).toStrictEqual({
      value: note.value,
      nonce: note.nonce,
    });
  });

  it('should let the issuer seize a note to a listed recovery account', async () => {
    const note = await mintTo(ALICE);
    const path = await pathOf(note, ALICE);
    await ex.circuits.impure.allow(BOB);

    const seized = await ex.circuits.impure.seize(
      ALICE,
      BOB,
      ENC_PK,
      note,
      path,
      await allowPathOf(BOB),
      AUDIT_KEY,
    );

    expect(seized.value).toStrictEqual(100n);
    expect(
      (await ex.getPublicState()).Token__nullifiers.member(
        pureCircuits.nullifierOf(note),
      ),
    ).toStrictEqual(true);
  });

  it('should reject a deploy with equal salts', async () => {
    await expectRejection(
      ExampleSimulator.create([
        ISSUER,
        ISSUER_SALT,
        ISSUER_SALT,
        TOKEN_NAME,
        TOKEN_SYMBOL,
        TOKEN_DECIMALS,
      ]),
      'CustodialConfidentialNoteFungibleToken: salts must differ',
    );
  });
});
