import { readFileSync } from 'node:fs';
import { defineSimulators, simulator } from '@openzeppelin/compact-simulator';
import { beforeAll, describe, expect, it } from 'vitest';
import * as MockPrf from '../../../../artifacts/crypto/prf/test/mocks/MockPrf/contract/index.js';
import * as MockPrfPseudonym from '../../../../artifacts/crypto/prf/test/mocks/MockPrfPseudonym/contract/index.js';

const { MockPrfPseudonym: PrfPseudonymSimulator, MockPrf: PrfSimulator } =
  defineSimulators({
    MockPrfPseudonym: simulator(MockPrfPseudonym),
    MockPrf: simulator(MockPrf),
  });
type PrfPseudonymSimulator = InstanceType<typeof PrfPseudonymSimulator>;
type PrfSimulator = InstanceType<typeof PrfSimulator>;

/** Deterministic 32 bytes from a label. */
const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const DOMAIN = bytes32('Prf:unit');
const SALT = bytes32('salt');
const SALT_TAIL = bytes32('salt:tail');
const SK = bytes32('key');
const ZERO = new Uint8Array(32);

const PRF_ADDR_SOURCE = readFileSync(
  new URL('../PrfPseudonym.compact', import.meta.url),
  'utf8',
);

/** Source lines with doc and line comments dropped. */
const codeLines = (source: string): string[] =>
  source
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        !line.startsWith('*') &&
        !line.startsWith('/*') &&
        !line.startsWith('//'),
    );

let addr: PrfPseudonymSimulator;
let prf: PrfSimulator;

describe('PrfPseudonym', () => {
  beforeAll(async () => {
    addr = await PrfPseudonymSimulator.create();
    prf = await PrfSimulator.create();
  });

  describe('derivePseudonym', () => {
    it('should return the same pseudonym for the same inputs', async () => {
      expect(await addr.derivePseudonym(DOMAIN, SALT, SK)).toStrictEqual(
        await addr.derivePseudonym(DOMAIN, SALT, SK),
      );
    });

    // No guard: an all-zero tag, salt and secret still hash.
    it('should return for an all-zero tag, salt and secret', async () => {
      expect((await addr.derivePseudonym(ZERO, ZERO, ZERO)).length).toBe(32);
    });

    it('should equal Prf over { domain, salt }', async () => {
      const digest = await prf.evaluateOfBytes(DOMAIN, SALT, SK);

      expect(await addr.derivePseudonym(DOMAIN, SALT, SK)).toStrictEqual(
        digest,
      );
    });

    it('should equal the reference', async () => {
      expect(await addr.derivePseudonym(DOMAIN, SALT, SK)).toStrictEqual(
        await addr.refDerivePk(DOMAIN, SALT, SK),
      );
    });

    it("should equal Prf's reference digest", async () => {
      expect(await prf.refEvaluateOfBytes(DOMAIN, SALT, SK)).toStrictEqual(
        await addr.refDerivePk(DOMAIN, SALT, SK),
      );
    });

    it('should hash a tuple salt as its flat fields', async () => {
      expect(
        await addr.derivePseudonymOfTuple(DOMAIN, [SALT, SALT_TAIL], SK),
      ).toStrictEqual(
        await addr.refDerivePkOfTuple(DOMAIN, [SALT, SALT_TAIL], SK),
      );
    });
  });

  describe('purity', () => {
    it('should declare one pure circuit and hold no ledger, witness or assert', () => {
      const code = codeLines(PRF_ADDR_SOURCE);

      expect(
        code
          .filter((line) => /\bcircuit\b/.test(line))
          .map((line) => line.slice(0, line.indexOf('('))),
      ).toStrictEqual(['export pure circuit derivePseudonym<S>']);
      expect(
        code.filter((line) => /\b(ledger|witness)\b/.test(line)),
      ).toStrictEqual([]);
      expect(code.join('\n')).not.toMatch(/\bassert\(/);
    });

    // The mock's call counter is unexported, so a reader sees no state.
    it('should leave the mock with no exported ledger state', async () => {
      await addr.derivePseudonym(DOMAIN, SALT, SK);

      expect(await addr.getPublicState()).toStrictEqual({});
    });
  });
});
