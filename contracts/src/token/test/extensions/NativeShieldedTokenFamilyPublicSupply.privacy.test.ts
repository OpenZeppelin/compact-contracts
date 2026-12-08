/**
 * What a family burn publishes about its `domain`, with and without the
 * supply extension. Each probe drives a mock artifact directly so the call
 * keeps its `proofData`: `publicTranscript` is what the transaction publishes,
 * `input` stays on the prover.
 */

import type { AlignedValue, Op } from '@midnight-ntwrk/compact-runtime';
import {
  bigIntToValue,
  copyCircuitContext,
  emptyZswapLocalState,
} from '@midnight-ntwrk/compact-runtime';
import {
  CircuitContextManager,
  isLiveBackend,
} from '@openzeppelin/compact-simulator';
import { describe, expect, it } from 'vitest';
import { toHexPadded } from '#test-utils/fixtures/address.js';
import {
  Contract as MockFamily,
  type QualifiedShieldedCoinInfo,
  type ShieldedCoinInfo,
  type ZswapCoinPublicKey,
} from '../../../../artifacts/token/test/mocks/MockNativeShieldedTokenFamily/contract/index.js';
import { Contract as MockFamilySupply } from '../../../../artifacts/token/test/mocks/MockNativeShieldedTokenFamilyPublicSupply/contract/index.js';

type PrivateState = Record<string, never>;

type Trace = {
  transcript: Op<AlignedValue>[];
  input: AlignedValue;
};

type CircuitCall = (context: never) => Promise<{
  result: unknown;
  context: {
    callProofDataTrace: {
      publicTranscript: Op<AlignedValue>[];
      input: AlignedValue;
    }[];
  };
}>;

const SELF = toHexPadded('SELF');
const CALLER = toHexPadded('CALLER');

/** Every byte non-zero, so the runtime publishes it untrimmed. */
const DOMAIN = Uint8Array.from({ length: 32 }, (_, i) => 0xa0 + i);
const REFUND_TO: ZswapCoinPublicKey = { bytes: new Uint8Array(32).fill(0x5c) };
const COIN_NONCE = new Uint8Array(32).fill(0x3e);
// Wide enough that no encoding collides with a one-byte field index.
const VALUE = 0x1234_5678n;
const PARTIAL = 0x0012_3456n;

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');

/** Every byte string appearing anywhere in a transcript or aligned value. */
const bytesIn = (node: unknown, found: string[] = []): string[] => {
  if (node instanceof Uint8Array) {
    found.push(hex(node));
  } else if (Array.isArray(node)) {
    for (const child of node) bytesIn(child, found);
  } else if (node !== null && typeof node === 'object') {
    for (const child of Object.values(node)) bytesIn(child, found);
  }
  return found;
};

const contains = (published: string[], secret: string): boolean =>
  published.some((value) => value.includes(secret));

class Probe<C extends { impureCircuits: Record<string, unknown> }> {
  private constructor(
    private readonly contract: C,
    private readonly manager: CircuitContextManager<PrivateState>,
  ) {}

  static async create<C extends { impureCircuits: Record<string, unknown> }>(
    contract: C,
    ...args: unknown[]
  ): Promise<Probe<C>> {
    const manager = new CircuitContextManager<PrivateState>(
      contract as never,
      {},
      CALLER,
      SELF,
      0,
      ...args,
    );
    await manager.init();
    return new Probe(contract, manager);
  }

  async call<T>(name: string, ...args: unknown[]): Promise<[T, Trace]> {
    const ctx = copyCircuitContext(this.manager.getContext());
    ctx.callContext.currentZswapLocalState = emptyZswapLocalState(CALLER);
    const circuit = (
      this.contract.impureCircuits as Record<string, CircuitCall>
    )[name] as (...a: unknown[]) => ReturnType<CircuitCall>;
    const { result, context } = await circuit(ctx, ...args);
    this.manager.setContext(context as never);
    // One entry per call in the tree, depth-first, so the root circuit is last.
    const proofData = context.callProofDataTrace.at(-1);
    if (proofData === undefined) {
      throw new Error('probe: circuit produced no proof data');
    }
    return [
      result as T,
      { transcript: proofData.publicTranscript, input: proofData.input },
    ];
  }
}

const familyProbe = () =>
  Probe.create(
    new MockFamily<PrivateState>({}),
    'Family Token',
    'FAM',
    6n,
    true,
  );

describe.skipIf(isLiveBackend())(
  'NativeShieldedTokenFamilyPublicSupply privacy: the burn domain',
  () => {
    it('_addBurned publishes the domain', async () => {
      const probe = await Probe.create(new MockFamilySupply<PrivateState>({}));
      await probe.call('_addMinted', DOMAIN, VALUE);
      const [, trace] = await probe.call('_addBurned', DOMAIN, PARTIAL);
      const published = bytesIn(trace.transcript);

      expect(contains(published, hex(DOMAIN))).toBe(true);
      expect(published).toStrictEqual(
        expect.arrayContaining(bigIntToValue(PARTIAL).map(hex)),
      );
    });

    const bareBurns: [
      name: string,
      burn: (
        probe: Probe<MockFamily<PrivateState>>,
        color: Uint8Array,
      ) => Promise<[unknown, Trace]>,
    ][] = [
      [
        'a partial _burn',
        (probe, color) =>
          probe.call(
            '_burn',
            DOMAIN,
            {
              nonce: COIN_NONCE,
              color,
              value: VALUE,
            } satisfies ShieldedCoinInfo,
            PARTIAL,
            REFUND_TO,
          ),
      ],
      [
        'a full _burn',
        (probe, color) =>
          probe.call(
            '_burn',
            DOMAIN,
            {
              nonce: COIN_NONCE,
              color,
              value: VALUE,
            } satisfies ShieldedCoinInfo,
            VALUE,
            REFUND_TO,
          ),
      ],
      [
        'a partial _burnFromSelf',
        (probe, color) =>
          probe.call(
            '_burnFromSelf',
            DOMAIN,
            {
              nonce: COIN_NONCE,
              color,
              value: VALUE,
              mt_index: 0n,
            } satisfies QualifiedShieldedCoinInfo,
            PARTIAL,
          ),
      ],
    ];

    it.each(bareBurns)(
      '%s publishes neither the domain, the color nor the amount',
      async (_name, burn) => {
        const probe = await familyProbe();
        const [color] = await probe.call<Uint8Array>('tokenColor', DOMAIN);
        const [, trace] = await burn(probe, color);
        const published = bytesIn(trace.transcript);

        // The coin's commitment and nullifier reach the transcript as digests.
        expect(published.some((value) => value.length >= 56)).toBe(true);
        expect(contains(published, hex(DOMAIN))).toBe(false);
        expect(contains(published, hex(color))).toBe(false);
        for (const amount of [PARTIAL, VALUE, VALUE - PARTIAL]) {
          for (const encoding of bigIntToValue(amount).map(hex)) {
            expect(published).not.toContain(encoding);
          }
        }
        // The domain is a circuit input, so an empty scan cannot pass.
        expect(contains(bytesIn(trace.input), hex(DOMAIN))).toBe(true);
      },
    );
  },
);
