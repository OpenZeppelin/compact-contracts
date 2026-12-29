import {
  ChargedState,
  type PublicAddress,
  QueryContext,
  StateValue,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { contractCaller, setCaller, userCaller } from '../caller.js';

const SELF = '0a'.repeat(32);
const VAULT = 'c7'.repeat(32);
const USER = '3b'.repeat(32);

const CONTRACT: PublicAddress = { tag: 'contract', address: VAULT };

describe('contractCaller and userCaller', () => {
  it('tag the address with the kind of caller', () => {
    expect(contractCaller(VAULT)).toStrictEqual(CONTRACT);
    expect(userCaller(USER)).toStrictEqual({ tag: 'user', address: USER });
  });
});

describe.skipIf(isLiveBackend())('setCaller', () => {
  let queryContext: QueryContext;

  beforeEach(() => {
    queryContext = new QueryContext(
      new ChargedState(StateValue.newArray()),
      SELF,
    );
    // Each differs from its default, so a reset field shows.
    queryContext.block = {
      ...queryContext.block,
      secondsSinceEpoch: 1_700_000_000n,
      secondsSinceEpochErr: 7,
      parentBlockHash: '1f'.repeat(32),
      lastBlockTime: 1_699_999_994n,
      balance: new Map([[{ tag: 'unshielded', raw: '2e'.repeat(32) }, 5n]]),
    };
  });

  it('sets a caller where there was none', () => {
    expect(queryContext.block.caller).toBeUndefined();

    setCaller(queryContext, CONTRACT);

    expect(queryContext.block.caller).toStrictEqual(CONTRACT);
  });

  it('replaces the caller', () => {
    setCaller(queryContext, CONTRACT);
    setCaller(queryContext, userCaller(USER));

    expect(queryContext.block.caller).toStrictEqual({
      tag: 'user',
      address: USER,
    });
  });

  it('clears the caller on undefined', () => {
    setCaller(queryContext, CONTRACT);
    setCaller(queryContext, undefined);

    expect(queryContext.block.caller).toBeUndefined();
  });

  it('changes no other block field', () => {
    const before = queryContext.block;
    expect(before.secondsSinceEpoch).toBe(1_700_000_000n);
    expect(before.parentBlockHash).toBe('1f'.repeat(32));

    setCaller(queryContext, CONTRACT);

    expect(queryContext.block).toStrictEqual({ ...before, caller: CONTRACT });
  });
});
