import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { pureCircuits as customSpend } from '../../../artifacts/integration/ConfidentialNoteFungibleTokenCustomSpend/contract/index.js';
import { ConfidentialNoteFungibleTokenUtilsSimulator } from '../../../src/token/utils/test/simulators/ConfidentialNoteFungibleTokenUtilsSimulator.js';
import { ConfidentialNoteFungibleTokenConstructorMintSimulator } from '../fixtures/confidentialNoteFungibleTokenConstructorMint.js';
import { ConfidentialNoteFungibleTokenCustomSpendSimulator } from '../fixtures/confidentialNoteFungibleTokenCustomSpend.js';

/**
 * Two compositions of the ConfidentialNoteFungibleToken core. Each derives the
 * caller's key from a secret key under the deployment's instance salt, so a
 * spend is authorized by the witness secret and the keys below are what those
 * secrets derive to.
 */

type Note = { value: bigint; nonce: bigint };

/** A deterministic 32-byte secret key from a label. */
const secretKey = (label: string): Uint8Array => {
  const sk = new Uint8Array(32);
  sk.set(new TextEncoder().encode(label));
  return sk;
};

const ALICE_SK = secretKey('ALICE');
const BOB_SK = secretKey('BOB');

// `derivePseudonym("CNFT:pk", INSTANCE_SALT, sk)` for each secret key above
// and CAROL's.
const ALICE =
  262435359501940701077170570879675701887870845687505442111448399011781289948n;
const BOB =
  344276579544533517982599300854761839187242673723343653825854326549587965504n;
const CAROL =
  12662388945226965144858226611591235818689813197240132525010154777110158156n;

const UINT128_MAX = (1n << 128n) - 1n;

// ---------------------------------------------------------------------------
// constructor mint
// ---------------------------------------------------------------------------

// A constructor cannot return, so a composer without on-chain delivery mints a
// deployer-built note through `_mintNote`. Public state after that mint looks
// like any other, so only a spend proves the note is live.
describe('ConfidentialNoteFungibleToken: constructor mint', () => {
  const GENESIS: Note = { value: 100n, nonce: 987654321n };
  let genesis: ConfidentialNoteFungibleTokenConstructorMintSimulator;
  let utils: ConfidentialNoteFungibleTokenUtilsSimulator;

  const genesisState = () => genesis.getPublicState();

  const spendGenesisAs = (sk: Uint8Array, note: Note): void => {
    genesis.wallet.secretKey = sk;
    genesis.wallet.inputNote = note;
  };

  beforeAll(async () => {
    utils = await ConfidentialNoteFungibleTokenUtilsSimulator.create();
  });

  beforeEach(async () => {
    genesis =
      await ConfidentialNoteFungibleTokenConstructorMintSimulator.create({
        note: GENESIS,
        ownerPk: ALICE,
      });
  });

  it('should commit the deployer-built note to its owner at deployment', async () => {
    const ledger = await genesisState();

    expect(
      ledger.Core__commitments.findPathForLeaf(
        await utils.commitOfField(GENESIS, ALICE),
      ) !== undefined,
    ).toBe(true);
    expect(ledger.Core__commitments.firstFree()).toBe(1n);
    expect(
      ledger.Core__issuedNonces.member(await utils.issuedTagOf(GENESIS)),
    ).toBe(true);
    expect(ledger.Core__nullifiers.isEmpty()).toBe(true);
  });

  it('should let the owner burn the constructor note', async () => {
    spendGenesisAs(ALICE_SK, GENESIS);
    const change = await genesis.burn(30n);

    const ledger = await genesisState();
    expect(change.value).toBe(70n);
    expect(
      ledger.Core__nullifiers.member(await utils.nullifierOf(GENESIS)),
    ).toBe(true);
    expect(
      ledger.Core__commitments.findPathForLeaf(
        await utils.commitOfField(change, ALICE),
      ) !== undefined,
    ).toBe(true);
  });

  it('should let the recipient spend what the constructor note transfers', async () => {
    spendGenesisAs(ALICE_SK, GENESIS);
    const [out] = await genesis.transfer(BOB, 40n);

    spendGenesisAs(BOB_SK, out);
    const change = await genesis.burn(40n);

    const ledger = await genesisState();
    expect(change.value).toBe(0n);
    expect(ledger.Core__nullifiers.member(await utils.nullifierOf(out))).toBe(
      true,
    );
    expect(ledger.Core__nullifiers.size()).toBe(2n);
  });

  it('should not deploy when the constructor mints the same note twice', async () => {
    await expectRejection(
      ConfidentialNoteFungibleTokenConstructorMintSimulator.create({
        note: GENESIS,
        ownerPk: ALICE,
        twice: true,
      }),
      'ConfidentialNoteFungibleToken: nonce already issued',
    );
  });
});

// ---------------------------------------------------------------------------
// custom spend
// ---------------------------------------------------------------------------

// A composer with its own output shape pairs `_consumeNote` with `_mintNote`.
// Neither accounts for value, so conservation is the composer's own assert.
describe('ConfidentialNoteFungibleToken: custom spend', () => {
  const INPUT: Note = { value: 100n, nonce: 987654321n };
  const TO_BOB: Note = { value: 30n, nonce: 111n };
  const CHANGE: Note = { value: 70n, nonce: 222n };
  const NOT_CONSERVED =
    'ConfidentialNoteFungibleTokenCustomSpend: outputs do not conserve value';

  let composer: ConfidentialNoteFungibleTokenCustomSpendSimulator;

  const spendCustomAs = (sk: Uint8Array, note: Note): void => {
    composer.wallet.secretKey = sk;
    composer.wallet.inputNote = note;
  };

  const isCommittedTo = async (note: Note, ownerPk: bigint): Promise<boolean> =>
    (await composer.getPublicState()).Core__commitments.findPathForLeaf(
      customSpend.commitOf(note, ownerPk),
    ) !== undefined;

  const isNullified = async (note: Note): Promise<boolean> =>
    (await composer.getPublicState()).Core__nullifiers.member(
      customSpend.nullifierOf(note),
    );

  /** Leaves, nullifiers and issued tags published so far. */
  const counts = async () => {
    const ledger = await composer.getPublicState();
    return {
      commitments: ledger.Core__commitments.firstFree(),
      nullifiers: ledger.Core__nullifiers.size(),
      issued: ledger.Core__issuedNonces.size(),
    };
  };

  beforeEach(async () => {
    composer = await ConfidentialNoteFungibleTokenCustomSpendSimulator.create();
    await composer._mintNote(INPUT, ALICE);
    spendCustomAs(ALICE_SK, INPUT);
  });

  // `_mintNote` is ungated: the caller's secret key is set but never read, so
  // any caller mints to any key.
  it('should mint without reading the caller secret', async () => {
    const note = { value: 5n, nonce: 555n };
    spendCustomAs(BOB_SK, INPUT);

    await composer._mintNote(note, ALICE);

    expect(await isCommittedTo(note, ALICE)).toBe(true);
    expect(await isCommittedTo(note, BOB)).toBe(false);
  });

  it('should commit both outputs when they conserve value', async () => {
    await composer.spend(TO_BOB, BOB, CHANGE, ALICE);

    expect(await isNullified(INPUT)).toBe(true);
    expect(await isCommittedTo(TO_BOB, BOB)).toBe(true);
    expect(await isCommittedTo(CHANGE, ALICE)).toBe(true);
    expect(await counts()).toStrictEqual({
      commitments: 3n,
      nullifiers: 1n,
      issued: 3n,
    });
  });

  it('should let each owner spend its output', async () => {
    await composer.spend(TO_BOB, BOB, CHANGE, ALICE);

    spendCustomAs(BOB_SK, TO_BOB);
    await composer.spend(
      { value: 30n, nonce: 333n },
      CAROL,
      { value: 0n, nonce: 444n },
      BOB,
    );
    spendCustomAs(ALICE_SK, CHANGE);
    await composer.spend(
      { value: 50n, nonce: 555n },
      CAROL,
      { value: 20n, nonce: 666n },
      ALICE,
    );

    expect(await isNullified(TO_BOB)).toBe(true);
    expect(await isNullified(CHANGE)).toBe(true);
    expect(await counts()).toStrictEqual({
      commitments: 7n,
      nullifiers: 3n,
      issued: 7n,
    });
  });

  it('should reject outputs that sum to more than the input', async () => {
    await expectRejection(
      composer.spend(TO_BOB, BOB, { ...CHANGE, value: 71n }, ALICE),
      NOT_CONSERVED,
    );
  });

  it('should reject outputs whose sum wraps past 2^128 onto the input', async () => {
    await expectRejection(
      composer.spend(
        { ...TO_BOB, value: UINT128_MAX },
        BOB,
        { ...CHANGE, value: INPUT.value + 1n },
        ALICE,
      ),
      NOT_CONSERVED,
    );
  });

  it('should reject outputs that sum to less than the input', async () => {
    await expectRejection(
      composer.spend(TO_BOB, BOB, { ...CHANGE, value: 69n }, ALICE),
      NOT_CONSERVED,
    );
  });

  it('should leave the ledger untouched when the outputs do not conserve value', async () => {
    const before = await counts();

    await expectRejection(
      composer.spend(TO_BOB, BOB, { ...CHANGE, value: 71n }, ALICE),
      NOT_CONSERVED,
    );

    expect(await counts()).toStrictEqual(before);
    expect(await isNullified(INPUT)).toBe(false);
    expect(await isCommittedTo(TO_BOB, BOB)).toBe(false);
  });

  it('should reject an output whose nonce is already issued', async () => {
    const before = await counts();

    await expectRejection(
      composer.spend({ ...TO_BOB, nonce: INPUT.nonce }, BOB, CHANGE, ALICE),
      'ConfidentialNoteFungibleToken: nonce already issued',
    );

    expect(await counts()).toStrictEqual(before);
    expect(await isNullified(INPUT)).toBe(false);
  });
});
