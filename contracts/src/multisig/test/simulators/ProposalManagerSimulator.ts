import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockProposalManager,
  pureCircuits,
} from '../../../../artifacts/multisig/test/mocks/MockProposalManager/contract/index.js';
import { EmptyPrivateState, emptyWitnesses } from '../EmptyWitnesses.js';

type Recipient = { kind: number; address: Uint8Array };
type Proposal = {
  to: Recipient;
  color: Uint8Array;
  amount: bigint;
  expiry: bigint;
  status: number;
};

type ProposalManagerArgs = readonly [];

const ProposalManagerSimulatorBase = createSimulator<
  EmptyPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof emptyWitnesses>,
  MockProposalManager<EmptyPrivateState>,
  ProposalManagerArgs
>({
  contractFactory: (witnesses) =>
    new MockProposalManager<EmptyPrivateState>(witnesses),
  defaultPrivateState: () => EmptyPrivateState,
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => emptyWitnesses(),
  artifactName: 'MockProposalManager',
});

export class ProposalManagerSimulator extends ProposalManagerSimulatorBase {
  static async create(
    options: SimulatorOptions<
      EmptyPrivateState,
      ReturnType<typeof emptyWitnesses>
    > = {},
  ): Promise<ProposalManagerSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create([], options) as Promise<ProposalManagerSimulator>;
  }

  // Pure circuits (recipient helpers)
  public shieldedUserRecipient(key: { bytes: Uint8Array }): Recipient {
    return pureCircuits.shieldedUserRecipient(key);
  }

  public unshieldedUserRecipient(addr: { bytes: Uint8Array }): Recipient {
    return pureCircuits.unshieldedUserRecipient(addr);
  }

  public contractRecipient(addr: { bytes: Uint8Array }): Recipient {
    return pureCircuits.contractRecipient(addr);
  }

  public toShieldedRecipient(r: Recipient): {
    is_left: boolean;
    left: { bytes: Uint8Array };
    right: { bytes: Uint8Array };
  } {
    return pureCircuits.toShieldedRecipient(r);
  }

  public toUnshieldedRecipient(r: Recipient): {
    is_left: boolean;
    left: { bytes: Uint8Array };
    right: { bytes: Uint8Array };
  } {
    return pureCircuits.toUnshieldedRecipient(r);
  }

  // Guards
  public assertProposalExists(id: bigint): Promise<[]> {
    return this.circuits.impure.assertProposalExists(id);
  }

  public assertProposalActive(id: bigint): Promise<[]> {
    return this.circuits.impure.assertProposalActive(id);
  }

  // Lifecycle
  /** TEST-ONLY. Rewinds the proposal counter to force an id collision. */
  public rewindProposalCounter(by: bigint): Promise<[]> {
    return this.circuits.impure.rewindProposalCounter(by);
  }

  /**
   * TEST-ONLY. Writes a raw `status` onto a proposal, modelling a consuming
   * contract that imports `_proposals` by name and mutates it directly.
   */
  public forceProposalStatus(id: bigint, status: number): Promise<[]> {
    return this.circuits.impure.forceProposalStatus(id, status);
  }

  /** TEST-ONLY. Writes a raw `expiry` onto a proposal; see `forceProposalStatus`. */
  public forceProposalExpiry(id: bigint, expiry: bigint): Promise<[]> {
    return this.circuits.impure.forceProposalExpiry(id, expiry);
  }

  public _createProposal(
    to: Recipient,
    color: Uint8Array,
    amount: bigint,
    expiry: bigint,
  ): Promise<bigint> {
    return this.circuits.impure._createProposal(to, color, amount, expiry);
  }

  public _cancelProposal(id: bigint): Promise<[]> {
    return this.circuits.impure._cancelProposal(id);
  }

  public _markExecuted(id: bigint): Promise<[]> {
    return this.circuits.impure._markExecuted(id);
  }

  // View
  public getProposal(id: bigint): Promise<Proposal> {
    return this.circuits.impure.getProposal(id);
  }

  public getProposalRecipient(id: bigint): Promise<Recipient> {
    return this.circuits.impure.getProposalRecipient(id);
  }

  public getProposalAmount(id: bigint): Promise<bigint> {
    return this.circuits.impure.getProposalAmount(id);
  }

  public getProposalColor(id: bigint): Promise<Uint8Array> {
    return this.circuits.impure.getProposalColor(id);
  }

  public getProposalStatus(id: bigint): Promise<number> {
    return this.circuits.impure.getProposalStatus(id);
  }
}
