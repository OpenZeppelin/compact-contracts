/**
 * `SharedAllowlistCollision` composes PolicyA and PolicyB, which each import
 * `AllowlistPrivate<32>` from one directory, PolicyShallow, which imports it at
 * depth 16, and PolicyApart, which imports it at depth 32 from another
 * directory.
 *
 * The compiler gives the two same-directory imports one `_allowed`, `_members`
 * and `_revisions`, so those policies edit and check one list. The depth-16
 * import and the other-directory import each hold their own three slots. The
 * module's Composition notice states both.
 *
 * `DirectAllowlistImport` sits in PolicyA's directory, imports
 * `AllowlistPrivate<32>` itself and composes PolicyA. The contract file's
 * import holds its own slots too.
 *
 * Dry-only: this is a compiler-semantics test.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectRejection } from '#test-utils/assertions/rejection.js';
import {
  ledgerSlots,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import {
  type Identifier,
  SharedAllowlistCollisionSimulator,
} from '../fixtures/sharedAllowlistCollision.js';

const bytes32 = (label: string): Uint8Array => {
  const bytes = new Uint8Array(32);
  bytes.set(new TextEncoder().encode(label));
  return bytes;
};

const ACCOUNT: Identifier = {
  is_left: true,
  left: bytes32('SHARED'),
  right: { bytes: new Uint8Array(32) },
};

const ERR = {
  notAllowed: 'AllowlistPrivate: account not allowed',
  alreadyAllowed: 'AllowlistPrivate: account already allowed',
} as const;

describe.skipIf(isLiveBackend())('AllowlistPrivate state sharing', () => {
  let contract: SharedAllowlistCollisionSimulator;

  const isMember = async (account: Identifier): Promise<boolean> =>
    (await contract.getPublicState()).A__members.member(
      contract.leafOf(account),
    );

  beforeEach(async () => {
    contract = await SharedAllowlistCollisionSimulator.create();
  });

  it('should hold one set of list slots per directory and depth', () => {
    const slots = ledgerSlots(
      readContractInfo('integration/SharedAllowlistCollision'),
    );

    expect(
      slots.map((slot) => [
        slot.name,
        'depth' in slot ? slot.depth : undefined,
      ]),
    ).toStrictEqual([
      ['_allowed', 32],
      ['_allowed', 16],
      ['_members', undefined],
      ['_members', undefined],
      ['_revisions', undefined],
      ['_revisions', undefined],
      ['_allowed', 32],
      ['_members', undefined],
      ['_revisions', undefined],
    ]);
  });

  it('should hold separate list slots for an import by the contract file', () => {
    const slots = ledgerSlots(
      readContractInfo('integration/sharedAllowlist/DirectAllowlistImport'),
    );

    expect(slots.map((slot) => [slot.name, slot.index])).toStrictEqual([
      ['_allowed', 0],
      ['_members', 1],
      ['_revisions', 2],
      ['_allowed', 3],
      ['_members', 4],
      ['_revisions', 5],
    ]);
  });

  it("should pass policy B's check after a grant through policy A", async () => {
    await contract.allowA(ACCOUNT);

    expect(
      await contract.checkB(ACCOUNT, await contract.allowPathOf(ACCOUNT)),
    ).toStrictEqual([]);
  });

  it('should not allow through policy B an account allowed through policy A', async () => {
    await contract.allowA(ACCOUNT);

    await expectRejection(contract.allowB(ACCOUNT), ERR.alreadyAllowed);
  });

  it('should remove for policy A an account removed through policy B', async () => {
    await contract.allowA(ACCOUNT);
    const path = await contract.allowPathOf(ACCOUNT);

    await contract.disallowB(ACCOUNT, path);

    expect(await isMember(ACCOUNT)).toBe(false);
    await expectRejection(contract.checkA(ACCOUNT, path), ERR.notAllowed);
  });

  it('should keep the depth-16 list apart from the depth-32 one', async () => {
    await contract.allowA(ACCOUNT);
    const leaf = contract.leafOf(ACCOUNT);
    expect(
      (await contract.getPublicState()).Shallow__members.member(leaf),
    ).toBe(false);

    await contract.allowShallow(ACCOUNT);

    const state = await contract.getPublicState();
    expect(state.Shallow__members.member(leaf)).toBe(true);
    expect(state.A__revisions.lookup(leaf)).toBe(1n);
  });

  it('should keep the other-directory list apart from the shared one', async () => {
    await contract.allowA(ACCOUNT);
    const leaf = contract.leafOf(ACCOUNT);
    expect((await contract.getPublicState()).Apart__members.member(leaf)).toBe(
      false,
    );

    await contract.allowApart(ACCOUNT);

    expect((await contract.getPublicState()).Apart__members.member(leaf)).toBe(
      true,
    );
  });

  it("should still pass the other-directory policy's check after a removal through policy A", async () => {
    await contract.allowA(ACCOUNT);
    await contract.allowApart(ACCOUNT);

    await contract.disallowA(ACCOUNT, await contract.allowPathOf(ACCOUNT));

    expect(await isMember(ACCOUNT)).toBe(false);
    expect(
      await contract.checkApart(ACCOUNT, await contract.apartPathOf(ACCOUNT)),
    ).toStrictEqual([]);
  });
});
