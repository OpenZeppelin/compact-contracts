import type { MerkleTreePathEntry } from '@midnight-ntwrk/compact-runtime';
import { createSimulator } from '@openzeppelin/compact-simulator';
import {
  type ContractAddress,
  type Either,
  ledger,
  pureCircuits,
  Contract as SharedAllowlistCollision,
} from '../../../artifacts/integration/SharedAllowlistCollision/contract/index.js';

/** `Identifier`: a `left` public key or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

type EmptyPrivateState = Record<string, never>;

const SharedAllowlistCollisionSimulatorBase = createSimulator<
  EmptyPrivateState,
  ReturnType<typeof ledger>,
  // biome-ignore lint/complexity/noBannedTypes: the contract declares no witnesses
  {},
  SharedAllowlistCollision<EmptyPrivateState>,
  readonly []
>({
  contractFactory: (witnesses) =>
    new SharedAllowlistCollision<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ({}),
});

/**
 * Drives the SharedAllowlistCollision contract: PolicyA and PolicyB each
 * import `AllowlistPrivate<32>` from one directory, PolicyShallow imports it at
 * depth 16, PolicyApart at depth 32 from another directory.
 */
export class SharedAllowlistCollisionSimulator extends SharedAllowlistCollisionSimulatorBase {
  static async create(): Promise<SharedAllowlistCollisionSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], {}) as Promise<SharedAllowlistCollisionSimulator>;
  }

  public allowA(account: Identifier): Promise<[]> {
    return this.circuits.impure.allowA(account);
  }

  public allowApart(account: Identifier): Promise<[]> {
    return this.circuits.impure.allowApart(account);
  }

  public allowB(account: Identifier): Promise<[]> {
    return this.circuits.impure.allowB(account);
  }

  public allowShallow(account: Identifier): Promise<[]> {
    return this.circuits.impure.allowShallow(account);
  }

  public disallowA(
    account: Identifier,
    path: MerkleTreePathEntry[],
  ): Promise<[]> {
    return this.circuits.impure.disallowA(account, path);
  }

  public disallowB(
    account: Identifier,
    path: MerkleTreePathEntry[],
  ): Promise<[]> {
    return this.circuits.impure.disallowB(account, path);
  }

  public checkA(account: Identifier, path: MerkleTreePathEntry[]): Promise<[]> {
    return this.circuits.impure.checkA(account, path);
  }

  public checkB(account: Identifier, path: MerkleTreePathEntry[]): Promise<[]> {
    return this.circuits.impure.checkB(account, path);
  }

  public checkApart(
    account: Identifier,
    path: MerkleTreePathEntry[],
  ): Promise<[]> {
    return this.circuits.impure.checkApart(account, path);
  }

  /** The leaf of `account`, which every depth-32 policy hashes alike. */
  public leafOf(account: Identifier): Uint8Array {
    return pureCircuits.leafOf(account);
  }

  /**
   * The path of `account`'s leaf in the tree PolicyA and PolicyB share.
   *
   * @throws If the account has no live leaf.
   */
  public async allowPathOf(
    account: Identifier,
  ): Promise<MerkleTreePathEntry[]> {
    const path = (await this.getPublicState()).A__allowed.findPathForLeaf(
      this.leafOf(account),
    );
    if (path === undefined) {
      throw new Error('allowPathOf: leaf not found in tree');
    }
    return path.path;
  }

  /**
   * The path of `account`'s leaf in PolicyApart's tree.
   *
   * @throws If the account has no live leaf.
   */
  public async apartPathOf(
    account: Identifier,
  ): Promise<MerkleTreePathEntry[]> {
    const path = (await this.getPublicState()).Apart__allowed.findPathForLeaf(
      this.leafOf(account),
    );
    if (path === undefined) {
      throw new Error('apartPathOf: leaf not found in tree');
    }
    return path.path;
  }
}
