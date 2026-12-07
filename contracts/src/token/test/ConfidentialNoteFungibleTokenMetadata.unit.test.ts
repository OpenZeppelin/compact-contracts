import { describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import { ConfidentialNoteFungibleTokenMetadataSimulator } from './simulators/ConfidentialNoteFungibleTokenMetadataSimulator.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const NAME = 'Monument Note';
const SYMBOL = 'MNT';
const DECIMALS = 18n;

const isInit = 1n;
const isBadInit = 0n;
const isDoubleInit = 2n;

let token: ConfidentialNoteFungibleTokenMetadataSimulator;

/** The metadata ledger fields, in a form `toStrictEqual` compares. */
const fieldsOf = async () => {
  const state = await token.getPublicState();
  return {
    isInitialized: state.Core__isInitialized,
    name: state.Core__name,
    symbol: state.Core__symbol,
    decimals: state.Core__decimals,
  };
};

// ---------------------------------------------------------------------------
// initialize
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken metadata: initialize', () => {
  it('should initialize', async () => {
    token = await ConfidentialNoteFungibleTokenMetadataSimulator.create(
      NAME,
      SYMBOL,
      DECIMALS,
      isInit,
    );

    expect(await fieldsOf()).toStrictEqual({
      isInitialized: true,
      name: NAME,
      symbol: SYMBOL,
      decimals: DECIMALS,
    });
  });

  it('should fail to initialize twice', async () => {
    await expectRejection(
      ConfidentialNoteFungibleTokenMetadataSimulator.create(
        NAME,
        SYMBOL,
        DECIMALS,
        isDoubleInit,
      ),
      'ConfidentialNoteFungibleToken: contract already initialized',
    );
  });
});

// ---------------------------------------------------------------------------
// Before initialize
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken metadata: before initialized', () => {
  it('should leave the flag unset', async () => {
    token = await ConfidentialNoteFungibleTokenMetadataSimulator.create(
      NAME,
      SYMBOL,
      DECIMALS,
      isBadInit,
    );

    expect((await fieldsOf()).isInitialized).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Edge values
// ---------------------------------------------------------------------------

describe('ConfidentialNoteFungibleToken metadata: edge values', () => {
  it.each([
    ['empty strings and zero decimals', '', '', 0n],
    ['non-ASCII strings', 'Jeton à note ✓ 🪙', 'ÑØT€', 6n],
    ['the widest decimals', NAME, SYMBOL, 255n],
  ] as const)('should store %s', async (_, name, symbol, decimals) => {
    token = await ConfidentialNoteFungibleTokenMetadataSimulator.create(
      name,
      symbol,
      decimals,
      isInit,
    );

    expect(await fieldsOf()).toStrictEqual({
      isInitialized: true,
      name,
      symbol,
      decimals,
    });
  });
});
