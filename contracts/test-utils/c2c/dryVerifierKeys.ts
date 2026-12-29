/**
 * Stand-in verifier keys, so that a cross-contract call resolves dry.
 *
 * Before a call the runtime compares the key deployed for the callee's circuit
 * with the hash recorded in its generated module. A `SKIP_ZK` build has neither,
 * and `ContractOperation` rejects made-up key bytes, so {@link dryKeyedState}
 * overrides the lookup itself. No proof is checked: the two sides only have to
 * agree.
 *
 * This is the one part of the harness tied to undocumented behaviour of
 * `compact-runtime`:
 * - it reads the key through `operation(id)?.verifierKey` on the JS object,
 * - it accepts a subclass of `ContractState`, and reads its `data` and
 *   `balance`,
 * - it does not serialize the state in a dry run.
 */

import {
  type ChargedState,
  type CircuitId,
  type ContractAddress,
  type ContractOperation,
  ContractState,
  verifierKeyHashOf,
} from '@midnightntwrk/compact-runtime-v1';

const standInKey = (address: ContractAddress, circuitId: CircuitId) =>
  new TextEncoder().encode(`dry-verifier-key:${address}:${circuitId}`);

class DryKeyedState extends ContractState {
  private readonly keys: ReadonlyMap<CircuitId, Uint8Array>;

  constructor(state: ChargedState, keys: ReadonlyMap<CircuitId, Uint8Array>) {
    super();
    this.data = state;
    this.keys = keys;
  }

  override operation(
    circuitId: string | Uint8Array,
  ): ContractOperation | undefined {
    const verifierKey =
      typeof circuitId === 'string' ? this.keys.get(circuitId) : undefined;
    return verifierKey === undefined
      ? undefined
      : ({ verifierKey } as ContractOperation);
  }
}

/** A `ContractState` that reports a stand-in key for each circuit in `circuitIds`. */
export function dryKeyedState(
  address: ContractAddress,
  state: ChargedState,
  circuitIds: readonly CircuitId[],
): ContractState {
  return new DryKeyedState(
    state,
    new Map(circuitIds.map((id) => [id, standInKey(address, id)])),
  );
}

/** The `expectedVk` record that matches {@link dryKeyedState}. */
export function dryExpectedVk(
  address: ContractAddress,
  circuitIds: readonly CircuitId[],
): Readonly<Record<CircuitId, string>> {
  return Object.fromEntries(
    circuitIds.map((id) => [id, verifierKeyHashOf(standInKey(address, id))]),
  );
}
