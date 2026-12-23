import { ecMulGenerator } from '@midnightntwrk/compact-runtime-v1';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { pureCircuits as delivery } from '../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenDelivery/contract/index.js';
import {
  freshSeed,
  ZERO_SEED,
} from '../../test/ConfidentialNoteFungibleTokenTestUtils.js';
import type { Note } from '../../test/simulators/ConfidentialNoteFungibleTokenSimulator.js';
import {
  ConfidentialNoteFungibleTokenDeliverySimulator,
  type Delivery,
} from './simulators/ConfidentialNoteFungibleTokenDeliverySimulator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Deterministic 32 bytes from a label. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const U128 = 1n << 128n;
const U248 = 1n << 248n;

// Jubjub prime-order subgroup order; the bindings accept scalars in [0, L-1].
const L =
  6554484396890773809930967563523245729705921265872317281365359162392183254199n;

// Recipient scalars and the keys they derive, `encPk = g^ek`.
const EK_ALICE = 111222333444555n;
const EK_BOB = 999888777666555n;
const ENC_ALICE = ecMulGenerator(EK_ALICE);
const ENC_BOB = ecMulGenerator(EK_BOB);

const SLOT = bytes32('spec:out');
const OTHER_SLOT = bytes32('spec:change');
const FIXED_SEED = bytes32('FIXED-DELIVERY-SEED');

const NOTE: Note = { value: 100n, nonce: 7n };

let token: ConfidentialNoteFungibleTokenDeliverySimulator;

/** The feed, newest first. */
const entries = async (): Promise<Delivery[]> => [
  ...(await token.getPublicState()).Delivery__deliveries,
];

const feedLength = async (): Promise<bigint> =>
  (await token.getPublicState()).Delivery__deliveries.length();

/** `read` as a wallet reads it: a plain note, nothing checked. */
const opened = (entry: Delivery, ek: bigint): Note => {
  const { value, nonce } = delivery.read(entry, ek);
  return { value, nonce };
};

// ---------------------------------------------------------------------------
// _deliver
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenDelivery: _deliver', () => {
  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenDeliverySimulator.create();
  });

  it('should start with an empty feed', async () => {
    const state = await token.getPublicState();
    expect(state.Delivery__deliveries.length()).toBe(0n);
    expect(state.Delivery__deliveries.head().is_some).toBe(false);
  });

  it('should add one entry per call, newest first', async () => {
    await token._deliver(ENC_ALICE, 1n, 11n, SLOT, freshSeed());
    await token._deliver(ENC_ALICE, 2n, 22n, SLOT, freshSeed());

    const feed = await entries();
    expect(await feedLength()).toBe(2n);
    expect(opened(feed[0], EK_ALICE)).toStrictEqual({ value: 2n, nonce: 22n });
    expect(opened(feed[1], EK_ALICE)).toStrictEqual({ value: 1n, nonce: 11n });

    const head = (await token.getPublicState()).Delivery__deliveries.head();
    expect(head.is_some).toBe(true);
    expect(head.value).toStrictEqual(feed[0]);
  });

  it('should leave earlier entries untouched', async () => {
    await token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, freshSeed());
    const [first] = await entries();
    await token._deliver(ENC_BOB, 5n, 55n, OTHER_SLOT, freshSeed());

    expect((await entries())[1]).toStrictEqual(first);
  });

  it('should open to the note under the owner scalar', async () => {
    await token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, freshSeed());
    const [entry] = await entries();

    expect(opened(entry, EK_ALICE)).toStrictEqual(NOTE);
  });

  // The widest inputs force the wrap arm of the pad and the borrow arm of its
  // inverse: a nonce of 2^248 - 1 wraps under every non-zero mask. `head()`
  // is the accessor a wider ciphertext atom breaks.
  it('should open the widest note through head() with both ciphertexts below 2^248', async () => {
    await token._deliver(ENC_ALICE, U128 - 1n, U248 - 1n, SLOT, freshSeed());
    const state = await token.getPublicState();
    const [entry] = [...state.Delivery__deliveries];

    expect(entry.valueCt).toBeLessThan(U248);
    expect(entry.nonceCt).toBeLessThan(U248);
    expect(state.Delivery__deliveries.head().value).toStrictEqual(entry);
    expect(opened(entry, EK_ALICE)).toStrictEqual({
      value: U128 - 1n,
      nonce: U248 - 1n,
    });
  });

  it('should open a zero-value note with a zero nonce', async () => {
    await token._deliver(ENC_ALICE, 0n, 0n, SLOT, freshSeed());
    const [entry] = await entries();

    expect(opened(entry, EK_ALICE)).toStrictEqual({ value: 0n, nonce: 0n });
  });

  it('should not accept a nonce of 2^248', async () => {
    await expectRejection(
      token._deliver(ENC_ALICE, 1n, U248, SLOT, freshSeed()),
      'cast from Field or Uint value to smaller Uint value failed',
    );
    expect(await feedLength()).toBe(0n);
  });

  it('should not accept the identity point as the key', async () => {
    await expectRejection(
      token._deliver(ecMulGenerator(0n), 1n, 1n, SLOT, freshSeed()),
      'Ecdh: identity pk',
    );
    expect(await feedLength()).toBe(0n);
  });

  it('should not accept a zero seed', async () => {
    await expectRejection(
      token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, ZERO_SEED),
      'ConfidentialNoteFungibleTokenDelivery: zero seed',
    );
    expect(await feedLength()).toBe(0n);
  });

  // Fresh seeds: the same note twice is two unrelated entries that open to one
  // note. A second delivery creates nothing and invalidates nothing.
  it('should give two deliveries of one note distinct ephemerals', async () => {
    await token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, freshSeed());
    await token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, freshSeed());
    const [second, first] = await entries();

    expect(second.ephemeralPk).not.toStrictEqual(first.ephemeralPk);
    expect(second.valueCt).not.toBe(first.valueCt);
    expect(second.nonceCt).not.toBe(first.nonceCt);
    expect(opened(first, EK_ALICE)).toStrictEqual(NOTE);
    expect(opened(second, EK_ALICE)).toStrictEqual(NOTE);
  });
});

// ---------------------------------------------------------------------------
// read
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenDelivery: read', () => {
  let entry: Delivery;

  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenDeliverySimulator.create();
    await token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, freshSeed());
    [entry] = await entries();
  });

  it('should return a pair the wallet filter drops under another scalar', () => {
    const wrong = delivery.read(entry, EK_BOB);

    expect(wrong.value).toBeGreaterThanOrEqual(U128);
    expect(wrong.nonce).not.toBe(NOTE.nonce);
  });

  // The shared point collapses to the identity; the circuit still returns and
  // the wallet filter still drops the pair.
  it('should return under the zero scalar', () => {
    const wrong = delivery.read(entry, 0n);

    expect(wrong.value).toBeGreaterThanOrEqual(U128);
    expect(wrong.nonce).not.toBe(NOTE.nonce);
  });

  it('should reject a scalar of the group order at the API boundary', () => {
    expect(() => delivery.read(entry, L)).toThrow(
      'expected value of type JubjubScalar',
    );
  });

  it('should not open an entry whose ephemeral is the identity', () => {
    const placeholder = { ...entry, ephemeralPk: ecMulGenerator(0n) };

    expect(() => delivery.read(placeholder, EK_ALICE)).toThrow(
      'ConfidentialNoteFungibleTokenDelivery: identity ephemeral',
    );
  });
});

// ---------------------------------------------------------------------------
// Pads under a reused seed
// ---------------------------------------------------------------------------

/**
 * The ephemeral is `PrfExpand.expand(tag, slot, [nonce, encPk, value], seed)`,
 * so with the seed pinned the slot, the nonce, the key and the value are the
 * inputs left to separate two entries.
 */
describe('ConfidentialNoteFungibleTokenDelivery: pads under a reused seed', () => {
  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenDeliverySimulator.create();
  });

  it('should repeat the entry when every input repeats', async () => {
    await token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, FIXED_SEED);
    await token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, FIXED_SEED);
    const [second, first] = await entries();

    expect(second).toStrictEqual(first);
  });

  it('should move the ephemeral when only the nonce differs', async () => {
    await token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, FIXED_SEED);
    await token._deliver(
      ENC_ALICE,
      NOTE.value,
      NOTE.nonce + 1n,
      SLOT,
      FIXED_SEED,
    );
    const [second, first] = await entries();

    expect(second.ephemeralPk).not.toStrictEqual(first.ephemeralPk);
    expect(opened(first, EK_ALICE)).toStrictEqual(NOTE);
    expect(opened(second, EK_ALICE)).toStrictEqual({
      value: NOTE.value,
      nonce: NOTE.nonce + 1n,
    });
  });

  it('should move the ephemeral when only the slot differs', async () => {
    await token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, FIXED_SEED);
    await token._deliver(
      ENC_ALICE,
      NOTE.value,
      NOTE.nonce,
      OTHER_SLOT,
      FIXED_SEED,
    );
    const [second, first] = await entries();

    expect(second.ephemeralPk).not.toStrictEqual(first.ephemeralPk);
    expect(opened(second, EK_ALICE)).toStrictEqual(NOTE);
  });

  // One note to two keys under one slot: nothing links the two entries.
  it('should move the ephemeral when only the key differs', async () => {
    await token._deliver(ENC_ALICE, NOTE.value, NOTE.nonce, SLOT, FIXED_SEED);
    await token._deliver(ENC_BOB, NOTE.value, NOTE.nonce, SLOT, FIXED_SEED);
    const [toBob, toAlice] = await entries();

    expect(toBob.ephemeralPk).not.toStrictEqual(toAlice.ephemeralPk);
    expect(toBob.valueCt).not.toBe(toAlice.valueCt);
    expect(toBob.nonceCt).not.toBe(toAlice.nonceCt);
    expect(opened(toAlice, EK_ALICE)).toStrictEqual(NOTE);
    expect(opened(toBob, EK_BOB)).toStrictEqual(NOTE);
  });
});
