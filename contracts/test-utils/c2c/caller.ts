/**
 * What `kernel.caller()` returns in a dry run.
 *
 * A top-level call built by a client has no caller. The runtime gives a callee
 * the address of the contract that called it, so a call tree needs none of
 * this: use it for the root call, and to replay a transcript.
 */

import type {
  ContractAddress,
  PublicAddress,
  QueryContext,
  UserAddress,
} from '@midnightntwrk/compact-runtime-v1';

/** A contract as the caller. */
export function contractCaller(address: ContractAddress): PublicAddress {
  return { tag: 'contract', address };
}

/** A user as the caller. */
export function userCaller(address: UserAddress): PublicAddress {
  return { tag: 'user', address };
}

/** Sets what `kernel.caller()` returns in `queryContext`. `undefined` clears it. */
export function setCaller(
  queryContext: QueryContext,
  caller: PublicAddress | undefined,
): void {
  // `block` returns a copy: only the assignment reaches the context.
  queryContext.block = { ...queryContext.block, caller };
}
