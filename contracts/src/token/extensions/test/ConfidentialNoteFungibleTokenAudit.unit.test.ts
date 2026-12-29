import { randomBytes } from 'node:crypto';
import {
  ecMulGenerator,
  type JubjubPoint,
} from '@midnightntwrk/compact-runtime-v1';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { pureCircuits as audit } from '../../../../artifacts/token/extensions/test/mocks/MockConfidentialNoteFungibleTokenAudit/contract/index.js';
import {
  type AuditRecord,
  ConfidentialNoteFungibleTokenAuditSimulator,
  type Identifier,
  ownerOf,
  type RecoveredRecord,
} from './simulators/ConfidentialNoteFungibleTokenAuditSimulator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Deterministic 32 bytes from a label; also Compact's `pad(32, label)`. */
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

const ZERO = new Uint8Array(32);

const AUDIT_SCALAR = 111222333444555n;
const OTHER_SCALAR = 999888777666555n;
const THIRD_SCALAR = 123123123123123n;
const AUDIT_KEY = ecMulGenerator(AUDIT_SCALAR);
const OTHER_KEY = ecMulGenerator(OTHER_SCALAR);
const THIRD_KEY = ecMulGenerator(THIRD_SCALAR);
const IDENTITY = ecMulGenerator(0n);

const keyArm = (bytes: Uint8Array): Identifier => ({
  is_left: true,
  left: bytes,
  right: { bytes: ZERO },
});

const contractArm = (bytes: Uint8Array): Identifier => ({
  is_left: false,
  left: ZERO,
  right: { bytes },
});

// 32 distinct non-zero bytes, so a swapped limb or a reversed byte order shows.
const OWNER = keyArm(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
const OWNER_LO = 0x100f0e0d0c0b0a090807060504030201n;
const OWNER_HI = 0x201f1e1d1c1b1a191817161514131211n;

const OTHER_OWNER = keyArm(bytes32('OTHER-OWNER'));

const SLOT = bytes32('spec:out');
const OTHER_SLOT = bytes32('spec:change');
const FIXED_SEED = bytes32('FIXED-AUDIT-SEED');

/** A fresh seed per seed argument, as a wallet would draw. */
const freshSeed = (): Uint8Array => new Uint8Array(randomBytes(32));

const NOTE = { value: 100n, nonce: 7n };

const ERR = {
  identityKey: 'ConfidentialNoteFungibleTokenAudit: identity audit key',
  alreadyRegistered:
    'ConfidentialNoteFungibleTokenAudit: auditor already registered',
  unknownAuditor: 'ConfidentialNoteFungibleTokenAudit: unknown auditor',
  nonCanonicalOwner: 'ConfidentialNoteFungibleTokenAudit: non-canonical owner',
  identityEphemeral: 'ConfidentialNoteFungibleTokenAudit: identity ephemeral',
  zeroSeed: 'ConfidentialNoteFungibleTokenAudit: zero seed',
  castNonce: 'cast from Field or Uint value to smaller Uint value failed',
} as const;

/** The auditor's range filter: a record opened under the wrong scalar fails it. */
const passesFilter = (r: RecoveredRecord): boolean =>
  r.value < U128 && r.ownerLo < U128 && r.ownerHi < U128;

let token: ConfidentialNoteFungibleTokenAuditSimulator;

/** The list of `key`, newest first. Empty when the key is unregistered. */
const records = (key: JubjubPoint = AUDIT_KEY): Promise<AuditRecord[]> =>
  token.trailOf(key);

const trailLength = async (key: JubjubPoint = AUDIT_KEY): Promise<bigint> =>
  BigInt((await records(key)).length);

const isRegistered = async (key: JubjubPoint): Promise<boolean> =>
  (await token.getPublicState()).Audit__auditTrails.member(key);

const registrySize = async (): Promise<bigint> =>
  (await token.getPublicState()).Audit__auditTrails.size();

/** A standalone mock with `AUDIT_KEY` registered. */
const deploy = async () => {
  const deployed = await ConfidentialNoteFungibleTokenAuditSimulator.create();
  await deployed._addAuditor(AUDIT_KEY);
  return deployed;
};

// ---------------------------------------------------------------------------
// No auditor registered
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenAudit: no auditor registered', () => {
  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenAuditSimulator.create();
  });

  it('should start with no key', async () => {
    const state = await token.getPublicState();

    expect(state.Audit__auditTrails.isEmpty()).toBe(true);
    expect(state.Audit__auditTrails.member(AUDIT_KEY)).toBe(false);
  });

  // The registry check runs first, so it wins over a bad owner.
  it.each([
    {
      circuit: '_record',
      call: () =>
        token._record(
          AUDIT_KEY,
          OWNER,
          NOTE.value,
          NOTE.nonce,
          SLOT,
          freshSeed(),
        ),
    },
    {
      circuit: '_record to the identity point',
      call: () =>
        token._record(
          IDENTITY,
          OWNER,
          NOTE.value,
          NOTE.nonce,
          SLOT,
          freshSeed(),
        ),
    },
    {
      circuit: '_record with a contract owner',
      call: () =>
        token._record(
          AUDIT_KEY,
          contractArm(bytes32('CONTRACT')),
          NOTE.value,
          NOTE.nonce,
          SLOT,
          freshSeed(),
        ),
    },
  ])('should fail $circuit', async ({ call }) => {
    await expectRejection(call(), ERR.unknownAuditor);

    expect(await registrySize()).toBe(0n);
  });
});

// ---------------------------------------------------------------------------
// _addAuditor
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenAudit: _addAuditor', () => {
  beforeEach(async () => {
    token = await ConfidentialNoteFungibleTokenAuditSimulator.create();
  });

  it('should register a key with an empty list', async () => {
    await token._addAuditor(AUDIT_KEY);
    const state = await token.getPublicState();

    expect(state.Audit__auditTrails.size()).toBe(1n);
    expect(state.Audit__auditTrails.member(AUDIT_KEY)).toBe(true);
    expect(state.Audit__auditTrails.member(OTHER_KEY)).toBe(false);
    expect(state.Audit__auditTrails.lookup(AUDIT_KEY).length()).toBe(0n);
    expect(state.Audit__auditTrails.lookup(AUDIT_KEY).head().is_some).toBe(
      false,
    );
  });

  it('should not accept the identity point as the key', async () => {
    await expectRejection(token._addAuditor(IDENTITY), ERR.identityKey);

    expect(await registrySize()).toBe(0n);
  });

  it('should not register a key twice and should keep its list', async () => {
    await token._addAuditor(AUDIT_KEY);
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const before = await records();

    await expectRejection(token._addAuditor(AUDIT_KEY), ERR.alreadyRegistered);
    expect(await records()).toStrictEqual(before);
    expect(await registrySize()).toBe(1n);
  });

  it('should register a second key and leave the first list untouched', async () => {
    await token._addAuditor(AUDIT_KEY);
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const before = await records();
    await token._addAuditor(OTHER_KEY);

    expect(await registrySize()).toBe(2n);
    expect(await records()).toStrictEqual(before);
    expect(await records(OTHER_KEY)).toStrictEqual([]);
  });
});

// ---------------------------------------------------------------------------
// _removeAuditor
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenAudit: _removeAuditor', () => {
  beforeEach(async () => {
    token = await deploy();
  });

  it('should drop the key and its list', async () => {
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    await token._removeAuditor(AUDIT_KEY);
    const state = await token.getPublicState();

    expect(state.Audit__auditTrails.member(AUDIT_KEY)).toBe(false);
    expect(state.Audit__auditTrails.isEmpty()).toBe(true);
    // The generated accessor has no entry left to read.
    expect(() => state.Audit__auditTrails.lookup(AUDIT_KEY)).toThrow(
      'Map value undefined',
    );
    expect(await token.trailOf(AUDIT_KEY)).toStrictEqual([]);
  });

  it('should not record to a removed key', async () => {
    await token._removeAuditor(AUDIT_KEY);

    await expectRejection(
      token._record(
        AUDIT_KEY,
        OWNER,
        NOTE.value,
        NOTE.nonce,
        SLOT,
        freshSeed(),
      ),
      ERR.unknownAuditor,
    );
    expect(await registrySize()).toBe(0n);
  });

  it('should leave the state unchanged when the key is not registered', async () => {
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const before = await records();

    await token._removeAuditor(OTHER_KEY);
    await token._removeAuditor(OTHER_KEY);

    expect(await registrySize()).toBe(1n);
    expect(await isRegistered(OTHER_KEY)).toBe(false);
    expect(await records()).toStrictEqual(before);
  });

  it('should withdraw one key and keep the others', async () => {
    await token._addAuditor(OTHER_KEY);
    await token._record(
      OTHER_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const kept = await records(OTHER_KEY);
    await token._removeAuditor(AUDIT_KEY);

    expect(await isRegistered(AUDIT_KEY)).toBe(false);
    expect(await isRegistered(OTHER_KEY)).toBe(true);
    expect(await records(OTHER_KEY)).toStrictEqual(kept);
  });

  it('should register a key again after removal with an empty list', async () => {
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    await token._removeAuditor(AUDIT_KEY);
    await token._addAuditor(AUDIT_KEY);

    expect(await trailLength()).toBe(0n);
    await token._record(AUDIT_KEY, OWNER, 1n, 11n, SLOT, freshSeed());
    const [record] = await records();
    expect(await trailLength()).toBe(1n);
    expect(audit.read(record, AUDIT_SCALAR)).toStrictEqual({
      value: 1n,
      nonce: 11n,
      ownerLo: OWNER_LO,
      ownerHi: OWNER_HI,
    });
  });
});

// ---------------------------------------------------------------------------
// _record
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenAudit: _record', () => {
  beforeEach(async () => {
    token = await deploy();
  });

  it('should start with an empty trail', async () => {
    const trail = (await token.getPublicState()).Audit__auditTrails.lookup(
      AUDIT_KEY,
    );

    expect(trail.length()).toBe(0n);
    expect(trail.head().is_some).toBe(false);
  });

  it('should add one record per call, newest first', async () => {
    await token._record(AUDIT_KEY, OWNER, 1n, 11n, SLOT, freshSeed());
    await token._record(AUDIT_KEY, OTHER_OWNER, 2n, 22n, SLOT, freshSeed());

    const [newest, oldest] = await records();
    expect(await trailLength()).toBe(2n);
    expect(audit.read(newest, AUDIT_SCALAR)).toMatchObject({
      value: 2n,
      nonce: 22n,
    });
    expect(audit.read(oldest, AUDIT_SCALAR)).toMatchObject({
      value: 1n,
      nonce: 11n,
    });
    expect(
      (await token.getPublicState()).Audit__auditTrails.lookup(AUDIT_KEY).head()
        .value,
    ).toStrictEqual(newest);
  });

  it('should leave earlier records untouched', async () => {
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const [first] = await records();
    await token._record(
      AUDIT_KEY,
      OTHER_OWNER,
      5n,
      55n,
      OTHER_SLOT,
      freshSeed(),
    );

    expect((await records())[1]).toStrictEqual(first);
  });

  it('should open to the value, the nonce and the two owner limbs under the audit scalar', async () => {
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const [record] = await records();

    expect(audit.read(record, AUDIT_SCALAR)).toStrictEqual({
      value: NOTE.value,
      nonce: NOTE.nonce,
      ownerLo: OWNER_LO,
      ownerHi: OWNER_HI,
    });
  });

  // The widest inputs force the wrap arm of every pad. `head()` is the accessor
  // a wider ciphertext atom breaks.
  it('should open the widest record through head() with every ciphertext below 2^248', async () => {
    const widest = keyArm(new Uint8Array(32).fill(0xff));
    await token._record(
      AUDIT_KEY,
      widest,
      U128 - 1n,
      U248 - 1n,
      SLOT,
      freshSeed(),
    );
    const trail = (await token.getPublicState()).Audit__auditTrails.lookup(
      AUDIT_KEY,
    );
    const [record] = [...trail];

    for (const ct of [
      record.valueCt,
      record.nonceCt,
      record.ownerLoCt,
      record.ownerHiCt,
    ]) {
      expect(ct).toBeLessThan(U248);
    }
    expect(record.ownerLoCt).not.toBe(record.ownerHiCt);
    expect(trail.head().value).toStrictEqual(record);
    const opened = audit.read(record, AUDIT_SCALAR);
    expect(opened).toStrictEqual({
      value: U128 - 1n,
      nonce: U248 - 1n,
      ownerLo: U128 - 1n,
      ownerHi: U128 - 1n,
    });
    expect(ownerOf(opened.ownerLo, opened.ownerHi)).toStrictEqual(widest);
  });

  // Each field has its own pad tag: equal plaintexts must not give equal
  // ciphertexts.
  it('should give four fields with one plaintext four distinct ciphertexts', async () => {
    const bytes = new Uint8Array(32);
    bytes[0] = 5;
    bytes[16] = 5;
    await token._record(AUDIT_KEY, keyArm(bytes), 5n, 5n, SLOT, freshSeed());
    const [record] = await records();

    expect(audit.read(record, AUDIT_SCALAR)).toStrictEqual({
      value: 5n,
      nonce: 5n,
      ownerLo: 5n,
      ownerHi: 5n,
    });
    expect(
      new Set([
        record.valueCt,
        record.nonceCt,
        record.ownerLoCt,
        record.ownerHiCt,
      ]).size,
    ).toBe(4);
  });

  it('should open a zero-value record with a zero nonce', async () => {
    await token._record(AUDIT_KEY, OWNER, 0n, 0n, SLOT, freshSeed());
    const [record] = await records();

    expect(audit.read(record, AUDIT_SCALAR)).toMatchObject({
      value: 0n,
      nonce: 0n,
    });
  });

  it('should record a zero key owner', async () => {
    await token._record(
      AUDIT_KEY,
      keyArm(ZERO),
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const [record] = await records();
    const opened = audit.read(record, AUDIT_SCALAR);

    expect(opened).toStrictEqual({ ...NOTE, ownerLo: 0n, ownerHi: 0n });
  });

  it('should not accept a nonce of 2^248', async () => {
    await expectRejection(
      token._record(AUDIT_KEY, OWNER, 1n, U248, SLOT, freshSeed()),
      ERR.castNonce,
    );
    expect(await trailLength()).toBe(0n);
  });

  it('should not accept a zero seed', async () => {
    await expectRejection(
      token._record(AUDIT_KEY, OWNER, NOTE.value, NOTE.nonce, SLOT, ZERO),
      ERR.zeroSeed,
    );
    expect(await trailLength()).toBe(0n);
  });

  it('should give two records of one note distinct ephemerals under fresh seeds', async () => {
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const [second, first] = await records();

    expect(second.ephemeralPk).not.toStrictEqual(first.ephemeralPk);
    expect(audit.read(second, AUDIT_SCALAR)).toStrictEqual(
      audit.read(first, AUDIT_SCALAR),
    );
  });

  it.each([
    { label: 'a key never added', key: THIRD_KEY },
    { label: 'the identity point', key: IDENTITY },
  ])('should not record to $label', async ({ key }) => {
    await expectRejection(
      token._record(key, OWNER, NOTE.value, NOTE.nonce, SLOT, freshSeed()),
      ERR.unknownAuditor,
    );
    expect(await trailLength()).toBe(0n);
    expect(await registrySize()).toBe(1n);
  });
});

// ---------------------------------------------------------------------------
// Two auditors
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenAudit: two auditors', () => {
  beforeEach(async () => {
    token = await deploy();
    await token._addAuditor(OTHER_KEY);
  });

  it('should give each registered key its own list', async () => {
    await token._record(AUDIT_KEY, OWNER, 1n, 11n, SLOT, freshSeed());
    await token._record(OTHER_KEY, OTHER_OWNER, 2n, 22n, SLOT, freshSeed());
    await token._record(OTHER_KEY, OWNER, 3n, 33n, SLOT, freshSeed());

    const toAudit = await records(AUDIT_KEY);
    const toOther = await records(OTHER_KEY);
    expect(toAudit).toHaveLength(1);
    expect(toOther).toHaveLength(2);
    expect(audit.read(toAudit[0], AUDIT_SCALAR)).toStrictEqual({
      value: 1n,
      nonce: 11n,
      ownerLo: OWNER_LO,
      ownerHi: OWNER_HI,
    });
    expect(
      toOther.map((record) => audit.read(record, OTHER_SCALAR).value),
    ).toStrictEqual([3n, 2n]);
  });

  it("should keep a record under one key out of the other key's list", async () => {
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const [record] = await records(AUDIT_KEY);
    expect(await records(OTHER_KEY)).toStrictEqual([]);

    await token._record(
      OTHER_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const toOther = await records(OTHER_KEY);
    expect(toOther).toHaveLength(1);
    expect(toOther).not.toContainEqual(record);
    expect(await records(AUDIT_KEY)).toStrictEqual([record]);
  });

  it("should not let the other key's scalar open a record", async () => {
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    await token._record(
      OTHER_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    const [toAudit] = await records(AUDIT_KEY);
    const [toOther] = await records(OTHER_KEY);

    expect(passesFilter(audit.read(toAudit, OTHER_SCALAR))).toBe(false);
    expect(passesFilter(audit.read(toOther, AUDIT_SCALAR))).toBe(false);
    expect(audit.read(toOther, OTHER_SCALAR)).toStrictEqual(
      audit.read(toAudit, AUDIT_SCALAR),
    );
  });
});

// ---------------------------------------------------------------------------
// Owner checks
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenAudit: owner checks', () => {
  beforeEach(async () => {
    token = await deploy();
  });

  it.each([
    {
      label: 'a contract arm',
      owner: contractArm(OWNER.left),
      limbs: { ownerLo: OWNER_LO, ownerHi: OWNER_HI },
    },
    {
      label: 'the zero contract arm',
      owner: contractArm(ZERO),
      limbs: { ownerLo: 0n, ownerHi: 0n },
    },
  ])(
    'should record $label and open to its address bytes',
    async ({ owner, limbs }) => {
      await token._record(
        AUDIT_KEY,
        owner,
        NOTE.value,
        NOTE.nonce,
        SLOT,
        freshSeed(),
      );
      const [record] = await records();

      expect(await trailLength()).toBe(1n);
      expect(audit.read(record, AUDIT_SCALAR)).toStrictEqual({
        ...NOTE,
        ...limbs,
      });
    },
  );

  it.each([
    {
      label: 'a key arm whose inactive arm is non-zero',
      owner: { ...OWNER, right: { bytes: bytes32('CONTRACT') } },
    },
    {
      label: 'a contract arm whose inactive arm is non-zero',
      owner: { ...contractArm(bytes32('CONTRACT')), left: OWNER.left },
    },
  ])('should not record $label', async ({ owner }) => {
    await expectRejection(
      token._record(
        AUDIT_KEY,
        owner,
        NOTE.value,
        NOTE.nonce,
        SLOT,
        freshSeed(),
      ),
      ERR.nonCanonicalOwner,
    );
    expect(await trailLength()).toBe(0n);
  });
});

// ---------------------------------------------------------------------------
// read
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenAudit: read', () => {
  let record: AuditRecord;

  beforeEach(async () => {
    token = await deploy();
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      freshSeed(),
    );
    [record] = await records();
  });

  it('should return a quadruple the filter drops under another scalar', () => {
    const wrong = audit.read(record, OTHER_SCALAR);

    expect(passesFilter(wrong)).toBe(false);
    expect(wrong.nonce).not.toBe(NOTE.nonce);
  });

  // The shared point collapses to the identity; the circuit still returns.
  it('should return under the zero scalar', () => {
    const wrong = audit.read(record, 0n);

    expect(passesFilter(wrong)).toBe(false);
    expect(wrong.nonce).not.toBe(NOTE.nonce);
  });

  it('should return for a record no circuit wrote', () => {
    const forged: AuditRecord = {
      ephemeralPk: ecMulGenerator(42n),
      valueCt: 1n,
      nonceCt: 2n,
      ownerLoCt: 3n,
      ownerHiCt: 4n,
    };

    expect(() => audit.read(forged, AUDIT_SCALAR)).not.toThrow();
  });

  it('should reject a scalar of the group order at the API boundary', () => {
    expect(() => audit.read(record, L)).toThrow(
      'expected value of type JubjubScalar',
    );
  });

  it('should not open a record whose ephemeral is the identity', () => {
    const placeholder = { ...record, ephemeralPk: IDENTITY };

    expect(() => audit.read(placeholder, AUDIT_SCALAR)).toThrow(
      ERR.identityEphemeral,
    );
  });
});

// ---------------------------------------------------------------------------
// Pads under a reused seed
// ---------------------------------------------------------------------------

/**
 * The ephemeral is `PrfExpand.expand(tag, slot, [nonce, key, value, owner],
 * seed)`, so with the seed pinned those five inputs are what separates two
 * records.
 */
describe('ConfidentialNoteFungibleTokenAudit: pads under a reused seed', () => {
  beforeEach(async () => {
    token = await deploy();
  });

  it('should repeat the record when every input repeats', async () => {
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      FIXED_SEED,
    );
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      FIXED_SEED,
    );
    const [second, first] = await records();

    expect(second).toStrictEqual(first);
  });

  // The record carries the active arm's bytes and no arm.
  it('should repeat the record for a key and a contract with the same bytes', async () => {
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      FIXED_SEED,
    );
    await token._record(
      AUDIT_KEY,
      contractArm(OWNER.left),
      NOTE.value,
      NOTE.nonce,
      SLOT,
      FIXED_SEED,
    );
    const [second, first] = await records();

    expect(second).toStrictEqual(first);
  });

  it.each([
    {
      input: 'slot',
      second: () =>
        token._record(
          AUDIT_KEY,
          OWNER,
          NOTE.value,
          NOTE.nonce,
          OTHER_SLOT,
          FIXED_SEED,
        ),
    },
    {
      input: 'nonce',
      second: () =>
        token._record(
          AUDIT_KEY,
          OWNER,
          NOTE.value,
          NOTE.nonce + 1n,
          SLOT,
          FIXED_SEED,
        ),
    },
    {
      input: 'value',
      second: () =>
        token._record(
          AUDIT_KEY,
          OWNER,
          NOTE.value + 1n,
          NOTE.nonce,
          SLOT,
          FIXED_SEED,
        ),
    },
    {
      input: 'owner',
      second: () =>
        token._record(
          AUDIT_KEY,
          OTHER_OWNER,
          NOTE.value,
          NOTE.nonce,
          SLOT,
          FIXED_SEED,
        ),
    },
  ])(
    'should move the ephemeral when only the $input differs',
    async ({ second }) => {
      await token._record(
        AUDIT_KEY,
        OWNER,
        NOTE.value,
        NOTE.nonce,
        SLOT,
        FIXED_SEED,
      );
      await second();
      const [later, first] = await records();

      expect(later.ephemeralPk).not.toStrictEqual(first.ephemeralPk);
      expect(passesFilter(audit.read(later, AUDIT_SCALAR))).toBe(true);
    },
  );

  it('should move the ephemeral when only the key differs', async () => {
    await token._addAuditor(OTHER_KEY);
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      FIXED_SEED,
    );
    await token._record(
      OTHER_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      FIXED_SEED,
    );
    const [toAudit] = await records(AUDIT_KEY);
    const [toOther] = await records(OTHER_KEY);

    expect(toOther.ephemeralPk).not.toStrictEqual(toAudit.ephemeralPk);
    expect(audit.read(toOther, OTHER_SCALAR)).toStrictEqual(
      audit.read(toAudit, AUDIT_SCALAR),
    );
  });

  it('should give one note to two auditors unrelated records', async () => {
    await token._addAuditor(OTHER_KEY);
    await token._record(
      AUDIT_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      FIXED_SEED,
    );
    await token._record(
      OTHER_KEY,
      OWNER,
      NOTE.value,
      NOTE.nonce,
      SLOT,
      FIXED_SEED,
    );
    const [toAudit] = await records(AUDIT_KEY);
    const [toOther] = await records(OTHER_KEY);

    expect(toOther.valueCt).not.toBe(toAudit.valueCt);
    expect(toOther.nonceCt).not.toBe(toAudit.nonceCt);
    expect(toOther.ownerLoCt).not.toBe(toAudit.ownerLoCt);
    expect(toOther.ownerHiCt).not.toBe(toAudit.ownerHiCt);
  });
});

// ---------------------------------------------------------------------------
// Replacing an auditor
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleTokenAudit: replacing an auditor', () => {
  beforeEach(async () => {
    token = await deploy();
  });

  it('should replace one key with another by an add then a remove', async () => {
    await token._record(AUDIT_KEY, OWNER, 1n, 11n, SLOT, freshSeed());
    await token._addAuditor(OTHER_KEY);
    await token._record(OTHER_KEY, OWNER, 2n, 22n, SLOT, freshSeed());
    await token._removeAuditor(AUDIT_KEY);

    const [after] = await records(OTHER_KEY);
    expect(await isRegistered(AUDIT_KEY)).toBe(false);
    expect(await trailLength(OTHER_KEY)).toBe(1n);
    expect(audit.read(after, OTHER_SCALAR)).toStrictEqual({
      value: 2n,
      nonce: 22n,
      ownerLo: OWNER_LO,
      ownerHi: OWNER_HI,
    });
    expect(passesFilter(audit.read(after, AUDIT_SCALAR))).toBe(false);
  });
});
