import {
  constructJubjubPoint,
  ecMulGenerator,
  type JubjubPoint,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { pureCircuits as ecdh } from '../../../artifacts/crypto/test/mocks/MockEcdh/contract/index.js';
import {
  type Ciphertext,
  EcdhMaskSimulator,
} from './simulators/EcdhMaskSimulator.js';
import { ElGamalSimulator } from './simulators/ElGamalSimulator.js';

// Jubjub prime-order subgroup order. Valid scalars are [1, L-1]; the runtime
// faults ecMul on scalars >= L (see crypto/ElGamal), so L-1 is the largest
// valid scalar.
const L =
  6554484396890773809930967563523245729705921265872317281365359162392183254199n;

// A recipient's secret scalar and their derived public key g^ek.
const EK = 111222333444555n;
const PK = ecMulGenerator(EK);

// A consumer-supplied domain-separation tag. Must match on encrypt/decrypt.
const domain = (label: string): Uint8Array => {
  const d = new Uint8Array(32);
  d.set(new TextEncoder().encode(label).slice(0, 32));
  return d;
};
const DOMAIN = domain('ecdh_mask_test');

const U248_BOUND = 1n << 248n;
const MAX_U248 = U248_BOUND - 1n;

// Every run is a transaction on the live backend, so the property shrinks to a
// handful of cases there and keeps its full sample space dry.
const PROPERTY_RUNS = isLiveBackend() ? 3 : 100;

// A fixed encrypt input/output pair, recorded before encrypt delegated to
// crypto/Ecdh, under its own tag so a change to the tests above cannot move it.
const GOLDEN_VALUE = (1n << 127n) + 12345n;
const GOLDEN_E = 424242n;
const GOLDEN_DOMAIN = domain('ecdh_mask_golden');
const GOLDEN_CIPHERTEXT = {
  ephemeralPk: {
    x: 29744007854499136538279777804045376227924513599493318762246204369493933045815n,
    y: 2604409624680019572520314011984821445135836579833696274586703556773097648664n,
  },
  cts: [
    92943607126214901997092911019500281461782473933829915198787051090573790098n,
  ],
};

let contract: EcdhMaskSimulator;

// The widths the library instantiates `encrypt<#n>` and `decrypt<#n>` at.
const WIDTHS = [
  {
    n: 2,
    encrypt: (pk: JubjubPoint, values: bigint[], e: bigint, ds: Uint8Array[]) =>
      contract.encrypt2(pk, values, e, ds),
    decrypt: (ciphertext: Ciphertext, ek: bigint, ds: Uint8Array[]) =>
      contract.decrypt2(ciphertext, ek, ds),
  },
  {
    n: 4,
    encrypt: (pk: JubjubPoint, values: bigint[], e: bigint, ds: Uint8Array[]) =>
      contract.encrypt4(pk, values, e, ds),
    decrypt: (ciphertext: Ciphertext, ek: bigint, ds: Uint8Array[]) =>
      contract.decrypt4(ciphertext, ek, ds),
  },
];

const slotDomains = (n: number): Uint8Array[] =>
  Array.from({ length: n }, (_, i) => domain(`ecdh_mask_slot_${i}`));

const slotValues = (n: number): bigint[] =>
  Array.from({ length: n }, (_, i) => 1000n * BigInt(i + 1));

describe('EcdhMask', () => {
  beforeAll(async () => {
    contract = await EcdhMaskSimulator.create();
  });

  describe('encrypt golden vector', () => {
    it('reproduces the pinned ciphertext bit for bit', async () => {
      // encrypt's output is part of its API, so an importer that recompiles
      // still decrypts what it wrote before the split.
      expect(
        await contract.encrypt(PK, GOLDEN_VALUE, GOLDEN_E, GOLDEN_DOMAIN),
      ).toStrictEqual(GOLDEN_CIPHERTEXT);
    });
  });

  describe('composition with crypto/Ecdh', () => {
    it('encrypt equals deriveShared then kdf then add', async () => {
      const shared = ecdh.deriveShared(PK, 42n);
      const mask = await contract.kdf(shared.sShared, DOMAIN);
      expect(await contract.encrypt(PK, 1000n, 42n, DOMAIN)).toStrictEqual({
        ephemeralPk: shared.ephemeralPk,
        cts: [(1000n + mask) % U248_BOUND],
      });
    });
  });

  describe('encrypt / decrypt round-trip', () => {
    it('recovers the encrypted value', async () => {
      const ciphertext = await contract.encrypt(PK, 1000n, 42n, DOMAIN);
      expect(await contract.decrypt(ciphertext, EK, DOMAIN)).toBe(1000n);
    });

    it('round-trips zero', async () => {
      const ciphertext = await contract.encrypt(PK, 0n, 42n, DOMAIN);
      expect(await contract.decrypt(ciphertext, EK, DOMAIN)).toBe(0n);
    });

    it('round-trips a value far above 2^48 (no discrete-log bound)', async () => {
      // This is the whole point of the ECDH mask: values are delivered
      // directly, so there is no BSGS table and no 2^48 cap.
      const big = 1n << 120n;
      const ciphertext = await contract.encrypt(PK, big, 42n, DOMAIN);
      expect(await contract.decrypt(ciphertext, EK, DOMAIN)).toBe(big);
    });

    it('round-trips the maximum Uint<128> value', async () => {
      // Recovery is subtraction mod 2^248, which is exact even if value + mask
      // wrapped, so the max value round-trips regardless of wrap.
      const max = (1n << 128n) - 1n;
      const ciphertext = await contract.encrypt(PK, max, 42n, DOMAIN);
      expect(await contract.decrypt(ciphertext, EK, DOMAIN)).toBe(max);
    });

    it('should round-trip the maximum Uint<248> value', async () => {
      const ciphertext = await contract.encrypt(PK, MAX_U248, 42n, DOMAIN);
      expect(await contract.decrypt(ciphertext, EK, DOMAIN)).toBe(MAX_U248);
    });

    it('should round-trip a value whose padded sum wraps past 2^248', async () => {
      const value = MAX_U248 - 1000n;
      const shared = ecdh.deriveShared(PK, 42n);
      const mask = await contract.kdf(shared.sShared, DOMAIN);
      expect(value + mask).toBeGreaterThanOrEqual(U248_BOUND);

      const ciphertext = await contract.encrypt(PK, value, 42n, DOMAIN);
      expect(ciphertext.cts[0]).toBeLessThan(U248_BOUND);
      expect(ciphertext.cts[0]).toBe(value + mask - U248_BOUND);
      expect(await contract.decrypt(ciphertext, EK, DOMAIN)).toBe(value);
    });

    it('should reject a value of 2^248 at the API boundary', async () => {
      await expect(
        contract.encrypt(PK, U248_BOUND, 42n, DOMAIN),
      ).rejects.toThrow(`Uint<0..${U248_BOUND}>`);
    });

    it('round-trips at the maximum valid scalar (L - 1) for key and ephemeral', async () => {
      // Exercise the top of the valid scalar range: both the recipient key's
      // secret and the ephemeral are L - 1, the largest scalar the runtime
      // accepts (L and above fault ecMul).
      const ek = L - 1n;
      const e = L - 1n;
      const max = (1n << 128n) - 1n;
      const pk = ecMulGenerator(ek);
      const ciphertext = await contract.encrypt(pk, max, e, DOMAIN);
      expect(await contract.decrypt(ciphertext, ek, DOMAIN)).toBe(max);
    });

    // Dry only: MockElGamal is over the local-node deploy block limit.
    it.skipIf(isLiveBackend())(
      'round-trips through the real crypto/ElGamal key derivation',
      async () => {
        // The CFT memo path derives the recipient pair from a Bytes<32> EK via
        // crypto/ElGamal: pk = derivePk(EK), ekScalar = secretToScalar(EK). Pin
        // that shared-key infrastructure end to end rather than using raw scalars.
        const elgamal = await ElGamalSimulator.create();
        const ekBytes = new Uint8Array(32).fill(0x11);
        const pk = await elgamal.derivePk(ekBytes);
        const ekScalar = await elgamal.secretToScalar(ekBytes);
        const ciphertext = await contract.encrypt(pk, 4242n, 99n, DOMAIN);
        expect(await contract.decrypt(ciphertext, ekScalar, DOMAIN)).toBe(
          4242n,
        );
      },
    );

    it('round-trips for arbitrary keys, ephemerals, and values (property)', async () => {
      await fc.assert(
        fc.asyncProperty(
          // Keys and ephemerals stay well under the Jubjub subgroup order ℓ
          // (~2^252) so they are valid scalars; values span the full Uint<248>.
          fc.bigInt({ min: 1n, max: 1n << 200n }),
          fc.bigInt({ min: 1n, max: 1n << 200n }),
          fc.bigInt({ min: 0n, max: MAX_U248 }),
          async (ek, e, value) => {
            const pk = ecMulGenerator(ek);
            const ciphertext = await contract.encrypt(pk, value, e, DOMAIN);
            expect(await contract.decrypt(ciphertext, ek, DOMAIN)).toBe(value);
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    });
  });

  describe('freshness / pad reuse', () => {
    it('reusing the ephemeral to one recipient leaks the value difference', async () => {
      // The freshness footgun in executable form: a repeated `e` to the same
      // recipient reuses the one-time pad, so the ciphertext difference equals
      // the plaintext difference. This is exactly why `e` MUST be fresh; the
      // test also pins the pad semantics against a KDF regression.
      const e = 7n;
      const c1 = await contract.encrypt(PK, 1000n, e, DOMAIN);
      const c2 = await contract.encrypt(PK, 250n, e, DOMAIN);
      expect((c1.cts[0] - c2.cts[0] + U248_BOUND) % U248_BOUND).toBe(
        1000n - 250n,
      );
    });

    it('should leak the plaintext difference when two masks share S and domain', async () => {
      // A fresh `e` does not help on the decomposed path: two kdf calls under
      // one `S` and one domain return the same pad.
      const shared = ecdh.deriveShared(PK, 7n);
      const ct1 =
        (1000n + (await contract.kdf(shared.sShared, DOMAIN))) % U248_BOUND;
      const ct2 =
        (250n + (await contract.kdf(shared.sShared, DOMAIN))) % U248_BOUND;
      expect((ct1 - ct2 + U248_BOUND) % U248_BOUND).toBe(1000n - 250n);
    });

    it('should leak the plaintext difference when two kdfFromDigest calls share a digest and domain', async () => {
      const shared = ecdh.deriveShared(PK, 7n);
      const digest = await contract.pointDigest(shared.sShared);
      const ct1 =
        (1000n + (await contract.kdfFromDigest(digest, DOMAIN))) % U248_BOUND;
      const ct2 =
        (250n + (await contract.kdfFromDigest(digest, DOMAIN))) % U248_BOUND;
      expect((ct1 - ct2 + U248_BOUND) % U248_BOUND).toBe(1000n - 250n);
    });

    it('should not leak the plaintext difference under a distinct domain per value', async () => {
      // One digest, one pad per domain: the shape a consumer uses to deliver
      // several values from one shared point.
      const shared = ecdh.deriveShared(PK, 7n);
      const digest = await contract.pointDigest(shared.sShared);
      const ct1 =
        (1000n + (await contract.kdfFromDigest(digest, domain('a')))) %
        U248_BOUND;
      const ct2 =
        (250n + (await contract.kdfFromDigest(digest, domain('b')))) %
        U248_BOUND;
      expect((ct1 - ct2 + U248_BOUND) % U248_BOUND).not.toBe(1000n - 250n);
    });
  });

  describe('weak-input guards', () => {
    // Both guards live in crypto/Ecdh and are covered in Ecdh.test.ts; encrypt
    // raises that module's messages.
    it('rejects encryption to the identity public key', async () => {
      const identity = ecMulGenerator(0n);
      await expect(
        contract.encrypt(identity, 1000n, 42n, DOMAIN),
      ).rejects.toThrow('identity pk');
    });

    it('rejects the identity public key given as the coordinate pair (0, 1)', async () => {
      // The guard compares against `ecMulGenerator(0)`; the same point spelled
      // as affine coordinates must be caught too.
      const identity = constructJubjubPoint(0n, 1n);
      await expect(
        contract.encrypt(identity, 1000n, 42n, DOMAIN),
      ).rejects.toThrow('Ecdh: identity pk');
    });

    it('rejects a zero ephemeral', async () => {
      await expect(contract.encrypt(PK, 1000n, 0n, DOMAIN)).rejects.toThrow(
        'zero ephemeral',
      );
    });

    it('rejects an identity ephemeral on decrypt', async () => {
      // The shape encrypt can never emit. Its mask is kdf(identity, domain), a
      // public constant.
      const placeholder = { ephemeralPk: ecMulGenerator(0n), cts: [0n] };
      await expect(contract.decrypt(placeholder, EK, DOMAIN)).rejects.toThrow(
        'EcdhMask: identity ephemeral',
      );
    });
  });

  describe('confidentiality / correctness properties', () => {
    it('distinct ephemerals yield distinct ciphertexts for the same value', async () => {
      const c1 = await contract.encrypt(PK, 1000n, 1n, DOMAIN);
      const c2 = await contract.encrypt(PK, 1000n, 2n, DOMAIN);
      expect(c1.cts[0]).not.toBe(c2.cts[0]);
      expect(c1.ephemeralPk).not.toEqual(c2.ephemeralPk);
    });

    it('distinct values yield distinct ciphertexts under the same ephemeral', async () => {
      const c1 = await contract.encrypt(PK, 1000n, 5n, DOMAIN);
      const c2 = await contract.encrypt(PK, 2000n, 5n, DOMAIN);
      expect(c1.cts[0]).not.toBe(c2.cts[0]);
    });

    it('does not recover the value under the wrong secret key', async () => {
      const ciphertext = await contract.encrypt(PK, 1000n, 42n, DOMAIN);
      const WRONG_EK = 999999n;
      expect(await contract.decrypt(ciphertext, WRONG_EK, DOMAIN)).not.toBe(
        1000n,
      );
    });

    it('does not recover the value under the wrong domain', async () => {
      const ciphertext = await contract.encrypt(PK, 1000n, 42n, DOMAIN);
      expect(await contract.decrypt(ciphertext, EK, domain('other'))).not.toBe(
        1000n,
      );
    });
  });

  describe('kdf', () => {
    it('is deterministic for the same shared point and domain', async () => {
      expect(await contract.kdf(PK, DOMAIN)).toBe(
        await contract.kdf(PK, DOMAIN),
      );
    });

    it('differs for distinct shared points', async () => {
      const other = ecMulGenerator(222n);
      expect(await contract.kdf(PK, DOMAIN)).not.toBe(
        await contract.kdf(other, DOMAIN),
      );
    });

    it('differs for distinct domains (domain separation)', async () => {
      expect(await contract.kdf(PK, domain('a'))).not.toBe(
        await contract.kdf(PK, domain('b')),
      );
    });

    it('should equal kdfFromDigest over pointDigest', async () => {
      const digest = await contract.pointDigest(PK);

      expect(await contract.kdfFromDigest(digest, DOMAIN)).toBe(
        await contract.kdf(PK, DOMAIN),
      );
    });

    it('should digest distinct points to distinct digests', async () => {
      expect(await contract.pointDigest(PK)).not.toStrictEqual(
        await contract.pointDigest(ecMulGenerator(222n)),
      );
    });

    it('should derive distinct masks from one digest under distinct domains', async () => {
      const digest = await contract.pointDigest(PK);

      expect(await contract.kdfFromDigest(digest, domain('a'))).not.toBe(
        await contract.kdfFromDigest(digest, domain('b')),
      );
    });

    it('produces a mask below 2^248 (hiding-margin regression)', async () => {
      // The pad must cover the whole Uint<248> plaintext range, and the
      // module's hiding claim assumes a mask in [0, 2^248), the
      // degradeToTransient range. Pin that stdlib behavior over several points
      // so a regression surfaces here.
      const bound = 1n << 248n;
      for (const s of [2n, 5n, 222n, 999999n]) {
        expect(await contract.kdf(ecMulGenerator(s), DOMAIN)).toBeLessThan(
          bound,
        );
      }
    });
  });

  describe.each(WIDTHS)(
    'encrypt<$n> / decrypt<$n>',
    ({ n, encrypt, decrypt }) => {
      const domains = slotDomains(n);
      const values = slotValues(n);

      describe('composition', () => {
        it('equals deriveShared then kdf then add in every slot', async () => {
          const shared = ecdh.deriveShared(PK, 42n);
          const cts: bigint[] = [];
          for (const [i, value] of values.entries()) {
            const mask = await contract.kdf(shared.sShared, domains[i]);
            cts.push((value + mask) % U248_BOUND);
          }
          expect(await encrypt(PK, values, 42n, domains)).toStrictEqual({
            ephemeralPk: shared.ephemeralPk,
            cts,
          });
        });

        it('matches the single-value encrypt under the same domain in every slot', async () => {
          const ciphertext = await encrypt(PK, values, 42n, domains);
          for (const [i, value] of values.entries()) {
            expect(
              await contract.encrypt(PK, value, 42n, domains[i]),
            ).toStrictEqual({
              ephemeralPk: ciphertext.ephemeralPk,
              cts: [ciphertext.cts[i]],
            });
          }
        });
      });

      describe('round-trip', () => {
        it('recovers every slot', async () => {
          const ciphertext = await encrypt(PK, values, 42n, domains);
          expect(await decrypt(ciphertext, EK, domains)).toStrictEqual(values);
        });

        it('recovers zero and the maximum Uint<248> value in alternating slots', async () => {
          const edges = Array.from({ length: n }, (_, i) =>
            i % 2 === 0 ? 0n : MAX_U248,
          );
          const ciphertext = await encrypt(PK, edges, 42n, domains);
          expect(await decrypt(ciphertext, EK, domains)).toStrictEqual(edges);
        });

        it('recovers every slot when each padded sum wraps past 2^248', async () => {
          const high = Array.from({ length: n }, () => MAX_U248 - 1000n);
          const shared = ecdh.deriveShared(PK, 42n);
          const ciphertext = await encrypt(PK, high, 42n, domains);
          for (const [i, value] of high.entries()) {
            const mask = await contract.kdf(shared.sShared, domains[i]);
            expect(value + mask).toBeGreaterThanOrEqual(U248_BOUND);
            expect(ciphertext.cts[i]).toBe(value + mask - U248_BOUND);
          }
          expect(await decrypt(ciphertext, EK, domains)).toStrictEqual(high);
        });

        it('rejects 2^248 in the last slot at the API boundary', async () => {
          const overflow = [...values.slice(0, n - 1), U248_BOUND];
          await expect(encrypt(PK, overflow, 42n, domains)).rejects.toThrow(
            `Uint<0..${U248_BOUND}>`,
          );
        });

        it('recovers every slot at the maximum valid scalar (L - 1) for key and ephemeral', async () => {
          const pk = ecMulGenerator(L - 1n);
          const ciphertext = await encrypt(pk, values, L - 1n, domains);
          expect(await decrypt(ciphertext, L - 1n, domains)).toStrictEqual(
            values,
          );
        });

        it('recovers every slot for arbitrary keys, ephemerals, and values (property)', async () => {
          await fc.assert(
            fc.asyncProperty(
              fc.bigInt({ min: 1n, max: 1n << 200n }),
              fc.bigInt({ min: 1n, max: 1n << 200n }),
              fc.array(fc.bigInt({ min: 0n, max: MAX_U248 }), {
                minLength: n,
                maxLength: n,
              }),
              async (ek, e, vector) => {
                const pk = ecMulGenerator(ek);
                const ciphertext = await encrypt(pk, vector, e, domains);
                expect(await decrypt(ciphertext, ek, domains)).toStrictEqual(
                  vector,
                );
              },
            ),
            { numRuns: PROPERTY_RUNS },
          );
        });
      });

      describe('slot independence', () => {
        it('pads equal plaintexts in distinct slots to distinct ciphertexts', async () => {
          const equal = Array.from({ length: n }, () => 1000n);
          const ciphertext = await encrypt(PK, equal, 42n, domains);
          expect(new Set(ciphertext.cts).size).toBe(n);
        });

        it('moves only the slot whose value changed', async () => {
          const before = await encrypt(PK, values, 5n, domains);
          const changed = [values[0] + 1n, ...values.slice(1)];
          const after = await encrypt(PK, changed, 5n, domains);
          expect(after.cts[0]).not.toBe(before.cts[0]);
          expect(after.cts.slice(1)).toStrictEqual(before.cts.slice(1));
        });

        it('leaks the plaintext difference when two slots share a domain', async () => {
          const shared = Array.from({ length: n }, () => DOMAIN);
          const ciphertext = await encrypt(PK, values, 42n, shared);
          expect(
            (ciphertext.cts[1] - ciphertext.cts[0] + U248_BOUND) % U248_BOUND,
          ).toBe(values[1] - values[0]);
        });

        it('leaks the value difference in every slot when the ephemeral is reused', async () => {
          const c1 = await encrypt(PK, values, 7n, domains);
          const lower = values.map((value) => value - 250n);
          const c2 = await encrypt(PK, lower, 7n, domains);
          const diffs = c1.cts.map(
            (ct, i) => (ct - c2.cts[i] + U248_BOUND) % U248_BOUND,
          );
          expect(diffs).toStrictEqual(Array.from({ length: n }, () => 250n));
        });
      });

      describe('weak-input guards', () => {
        it('rejects encryption to the identity public key', async () => {
          await expect(
            encrypt(ecMulGenerator(0n), values, 42n, domains),
          ).rejects.toThrow('identity pk');
        });

        it('rejects a zero ephemeral', async () => {
          await expect(encrypt(PK, values, 0n, domains)).rejects.toThrow(
            'zero ephemeral',
          );
        });

        it('rejects an ephemeral of L at the API boundary', async () => {
          await expect(encrypt(PK, values, L, domains)).rejects.toThrow(
            'expected value of type JubjubScalar',
          );
        });

        it('rejects an identity ephemeral on decrypt', async () => {
          const placeholder = {
            ephemeralPk: ecMulGenerator(0n),
            cts: Array.from({ length: n }, () => 0n),
          };
          await expect(decrypt(placeholder, EK, domains)).rejects.toThrow(
            'EcdhMask: identity ephemeral',
          );
        });
      });

      describe('confidentiality', () => {
        it('distinct ephemerals yield distinct ciphertexts in every slot', async () => {
          const c1 = await encrypt(PK, values, 1n, domains);
          const c2 = await encrypt(PK, values, 2n, domains);
          expect(c1.ephemeralPk).not.toStrictEqual(c2.ephemeralPk);
          for (const [i, ct] of c1.cts.entries()) {
            expect(ct).not.toBe(c2.cts[i]);
          }
        });

        it('opens no slot under the wrong secret key', async () => {
          const ciphertext = await encrypt(PK, values, 42n, domains);
          const opened = await decrypt(ciphertext, 999999n, domains);
          expect(opened).toHaveLength(n);
          for (const [i, value] of values.entries()) {
            expect(opened[i]).not.toBe(value);
          }
        });

        it('opens no slot under the domains in reverse order', async () => {
          const ciphertext = await encrypt(PK, values, 42n, domains);
          const opened = await decrypt(ciphertext, EK, [...domains].reverse());
          expect(opened).toHaveLength(n);
          for (const [i, value] of values.entries()) {
            expect(opened[i]).not.toBe(value);
          }
        });
      });
    },
  );
});
