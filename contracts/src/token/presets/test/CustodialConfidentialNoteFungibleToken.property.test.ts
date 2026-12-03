/**
 * Properties of the two salts, the issuer gate, holder spends, deliveries and
 * the allowlist over generated secrets, salts and keys.
 *
 * The unit suite states each claim at hand-picked points. This states the same
 * claims where nobody chose, and a failure shrinks to the smallest
 * counterexample.
 *
 * Runs on either backend. `deriveIdentifier` is pure and evaluates locally even
 * on live, so its properties run 100 times anywhere. The other properties
 * deploy the mock per run, and every call is a transaction on live, so they
 * run twice there.
 */

import { ecMulGenerator } from '@midnight-ntwrk/compact-runtime';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { pureCircuits as preset } from '../../../../artifacts/token/presets/test/mocks/MockCustodialConfidentialNoteFungibleToken/contract/index.js';
import {
  AUDIT_KEY,
  CustodialConfidentialNoteFungibleTokenSimulator,
} from './simulators/CustodialConfidentialNoteFungibleTokenSimulator.js';

// ---------------------------------------------------------------------------
// Generators, each pinned to the circuit's own type
// ---------------------------------------------------------------------------

/** `Bytes<32>`, the declared width of a secret. */
const secret = () => fc.uint8Array({ minLength: 32, maxLength: 32 });

/** A `Bytes<32>` salt `initialize` accepts on its own: anything but zero. */
const salt = () =>
  fc
    .uint8Array({ minLength: 32, maxLength: 32 })
    .filter((bytes) => bytes.some((byte) => byte !== 0));

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

const PROPERTY_RUNS = isLiveBackend() ? 2 : 25;

// Generated-input tests deploy on every run, so dry runs get their own
// timeout. On live the project's timeout applies.
const GENERATED_INPUT_OPTIONS = isLiveBackend() ? {} : { timeout: 60_000 };

const ERR = {
  equalSalts: 'CustodialConfidentialNoteFungibleToken: salts must differ',
  notOwner: 'Ownable: caller is not the owner',
  rootNotRecognized: 'ConfidentialNoteFungibleToken: input root not recognized',
  notAllowed: 'AllowlistPrivate: account not allowed',
} as const;

/** Deploys with `sk` as the issuer under the given salts and registers `AUDIT_KEY`. */
const deploy = async (
  sk: Uint8Array,
  issuerSalt: Uint8Array,
  noteSalt: Uint8Array,
) => {
  const token = await CustodialConfidentialNoteFungibleTokenSimulator.create({
    wallet: { secretKey: sk },
    issuerSalt,
    noteSalt,
  });
  await token.addAuditor(AUDIT_KEY);
  return token;
};

// ---------------------------------------------------------------------------
// deriveIdentifier
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken property: deriveIdentifier', () => {
  it('should give one secret distinct accounts under any two distinct salts', () => {
    fc.assert(
      fc.property(secret(), salt(), salt(), (sk, a, b) => {
        fc.pre(hex(a) !== hex(b));

        expect(preset.deriveIdentifier(a, sk)).not.toStrictEqual(
          preset.deriveIdentifier(b, sk),
        );
      }),
    );
  });

  // `mint` and `transfer` reject a `right` recipient, so every derived note
  // key has to be a `left`.
  it('should derive a left account for any secret and salt', () => {
    fc.assert(
      fc.property(secret(), salt(), (sk, s) => {
        const account = preset.deriveIdentifier(s, sk);

        expect(account.is_left).toBe(true);
        expect(account.right.bytes).toStrictEqual(new Uint8Array(32));
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// initialize
// ---------------------------------------------------------------------------

describe('CustodialConfidentialNoteFungibleToken property: initialize', () => {
  it('should store any two distinct non-zero salts', async () => {
    await fc.assert(
      fc.asyncProperty(secret(), salt(), salt(), async (sk, a, b) => {
        fc.pre(hex(a) !== hex(b));
        const token = await deploy(sk, a, b);
        const state = await token.getPublicState();

        expect(state.Token__issuerSalt).toStrictEqual(a);
        expect(state.Token__noteSalt).toStrictEqual(b);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });

  it('should reject any salt used for both roles', async () => {
    await fc.assert(
      fc.asyncProperty(secret(), salt(), async (sk, s) => {
        await expectRejection(deploy(sk, s, s), ERR.equalSalts);
      }),
      { numRuns: PROPERTY_RUNS },
    );
  });
});

// ---------------------------------------------------------------------------
// The issuer gate
// ---------------------------------------------------------------------------

describe(
  'CustodialConfidentialNoteFungibleToken property: mint',
  GENERATED_INPUT_OPTIONS,
  () => {
    it('should mint for the matching secret and no other, for any salts', async () => {
      await fc.assert(
        fc.asyncProperty(
          secret(),
          secret(),
          salt(),
          salt(),
          async (sk, other, a, b) => {
            fc.pre(hex(sk) !== hex(other) && hex(a) !== hex(b));
            const token = await deploy(sk, a, b);
            const recipient = preset.deriveIdentifier(b, other);
            await token.allow(recipient);

            await expect(token.mint(recipient, 1n)).resolves.toMatchObject({
              value: 1n,
            });
            token.wallet.secretKey = other;
            await expectRejection(token.mint(recipient, 1n), ERR.notOwner);
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    });

    it('should not mint for a secret whose id was derived under the note salt', async () => {
      await fc.assert(
        fc.asyncProperty(secret(), salt(), salt(), async (sk, a, b) => {
          fc.pre(hex(a) !== hex(b));
          const token =
            await CustodialConfidentialNoteFungibleTokenSimulator.create({
              wallet: { secretKey: sk },
              issuerSalt: a,
              noteSalt: b,
              issuer: preset.deriveIdentifier(b, sk),
            });

          await expectRejection(
            token.mint(preset.deriveIdentifier(b, sk), 1n),
            ERR.notOwner,
          );
        }),
        { numRuns: PROPERTY_RUNS },
      );
    });

    it('should move minting to any new issuer id on handover', async () => {
      await fc.assert(
        fc.asyncProperty(
          secret(),
          secret(),
          salt(),
          salt(),
          async (sk, next, a, b) => {
            fc.pre(hex(sk) !== hex(next) && hex(a) !== hex(b));
            const token = await deploy(sk, a, b);
            const recipient = preset.deriveIdentifier(b, next);
            await token.allow(recipient);

            await token.transferOwnership(preset.deriveIdentifier(a, next));

            await expectRejection(token.mint(recipient, 1n), ERR.notOwner);
            token.wallet.secretKey = next;
            await expect(token.mint(recipient, 1n)).resolves.toMatchObject({
              value: 1n,
            });
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    });
  },
);

// ---------------------------------------------------------------------------
// Holder spends
// ---------------------------------------------------------------------------

describe(
  'CustodialConfidentialNoteFungibleToken property: spend',
  GENERATED_INPUT_OPTIONS,
  () => {
    it("should let the note's owner spend it and no other secret, for any secrets and salts", async () => {
      await fc.assert(
        fc.asyncProperty(
          secret(),
          secret(),
          secret(),
          salt(),
          salt(),
          async (issuer, holder, other, a, b) => {
            fc.pre(hex(holder) !== hex(other) && hex(a) !== hex(b));
            const token = await deploy(issuer, a, b);
            const owner = preset.deriveIdentifier(b, holder);
            await token.allow(owner);
            const note = await token.mint(owner, 100n);
            const path = await token.pathOf(note, owner);

            token.wallet.secretKey = other;
            await expectRejection(
              token.burn(100n, note, path),
              ERR.rootNotRecognized,
            );
            token.wallet.secretKey = holder;
            await expect(token.burn(100n, note, path)).resolves.toMatchObject({
              value: 0n,
            });
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    });
  },
);

// ---------------------------------------------------------------------------
// Deliveries
// ---------------------------------------------------------------------------

/** A Jubjub scalar well below the subgroup order, never zero. */
const ekScalar = () => fc.bigInt({ min: 1n, max: 1n << 200n });

const ISSUER_SK = new Uint8Array(32).fill(1);
const RECIPIENT_SK = new Uint8Array(32).fill(2);
const ISSUER_SALT = new Uint8Array(32).fill(3);
const NOTE_SALT = new Uint8Array(32).fill(4);

describe(
  'CustodialConfidentialNoteFungibleToken property: deliveries',
  GENERATED_INPUT_OPTIONS,
  () => {
    it("should deliver both notes of any transfer to their owners' scalars only", async () => {
      await fc.assert(
        fc.asyncProperty(
          secret(),
          ekScalar(),
          ekScalar(),
          fc.bigInt({ min: 0n, max: 100n }),
          async (holder, senderEk, recipientEk, value) => {
            fc.pre(senderEk !== recipientEk);
            fc.pre(hex(holder) !== hex(RECIPIENT_SK));
            const token = await deploy(ISSUER_SK, ISSUER_SALT, NOTE_SALT);
            const sender = preset.deriveIdentifier(NOTE_SALT, holder);
            const recipient = preset.deriveIdentifier(NOTE_SALT, RECIPIENT_SK);
            await token.allow(sender);
            await token.allow(recipient);
            const note = await token.mint(sender, 100n);
            const path = await token.pathOf(note, sender);
            token.wallet.secretKey = holder;

            const [out, change] = await token.transfer(
              recipient,
              value,
              note,
              path,
              undefined,
              AUDIT_KEY,
              ecMulGenerator(recipientEk),
              ecMulGenerator(senderEk),
            );
            const [changeEntry, outEntry] = await token.deliveries();

            expect(
              await token.readDelivery(outEntry, recipientEk),
            ).toStrictEqual({ value: out.value, nonce: out.nonce });
            expect(
              await token.readDelivery(changeEntry, senderEk),
            ).toStrictEqual({ value: change.value, nonce: change.nonce });
            expect(
              (await token.readDelivery(outEntry, senderEk)).value >=
                1n << 128n,
            ).toBe(true);
            expect(
              (await token.readDelivery(changeEntry, recipientEk)).value >=
                1n << 128n,
            ).toBe(true);
          },
        ),
        { numRuns: PROPERTY_RUNS },
      );
    });
  },
);

// ---------------------------------------------------------------------------
// The allowlist
// ---------------------------------------------------------------------------

/** Where a recipient stands on the list when the mint and transfer run. */
const LIST_STATES = ['never', 'listed', 'removed', 'relisted'] as const;

describe(
  'CustodialConfidentialNoteFungibleToken property: allowlist',
  GENERATED_INPUT_OPTIONS,
  () => {
    // One case per history, so a short live run still covers all four.
    it.each(LIST_STATES)(
      'should land a mint or a transfer only on an account listed at that moment, recipient %s',
      async (listState) => {
        await fc.assert(
          fc.asyncProperty(
            secret(),
            secret(),
            secret(),
            salt(),
            salt(),
            async (issuer, holder, other, a, b) => {
              fc.pre(hex(holder) !== hex(other) && hex(a) !== hex(b));
              const token = await deploy(issuer, a, b);
              const holderPk = preset.deriveIdentifier(b, holder);
              const recipient = preset.deriveIdentifier(b, other);
              await token.allow(holderPk);
              const note = await token.mint(holderPk, 100n);
              if (listState !== 'never') await token.allow(recipient);
              if (listState === 'removed' || listState === 'relisted') {
                await token.disallow(
                  recipient,
                  await token.allowPathOf(recipient),
                );
              }
              if (listState === 'relisted') await token.allow(recipient);
              const listed = listState === 'listed' || listState === 'relisted';

              const minted = token.mint(recipient, 1n);
              if (listed) {
                await expect(minted).resolves.toMatchObject({ value: 1n });
              } else {
                await expectRejection(minted, ERR.notAllowed);
              }
              token.wallet.secretKey = holder;
              const sent = token.transfer(
                recipient,
                1n,
                note,
                await token.pathOf(note, holderPk),
              );
              if (listed) {
                await expect(sent).resolves.toHaveLength(2);
              } else {
                await expectRejection(sent, ERR.notAllowed);
              }
            },
          ),
          { numRuns: Math.ceil(PROPERTY_RUNS / LIST_STATES.length) },
        );
      },
    );
  },
);
