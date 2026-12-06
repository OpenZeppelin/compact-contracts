import type { MerkleTreePathEntry } from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockCore,
  type Core_Note as Note,
} from '../../../../artifacts/token/test/mocks/MockConfidentialNoteFungibleToken/contract/index.js';

export type { Note };

// The core declares no witness and no private state.
type ConfidentialNoteFungibleTokenPrivateState = Record<string, never>;
const ConfidentialNoteFungibleTokenWitnesses = () => ({});

const ConfidentialNoteFungibleTokenSimulatorBase = createSimulator<
  ConfidentialNoteFungibleTokenPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof ConfidentialNoteFungibleTokenWitnesses>,
  MockCore<ConfidentialNoteFungibleTokenPrivateState>,
  readonly []
>({
  contractFactory: (witnesses) =>
    new MockCore<ConfidentialNoteFungibleTokenPrivateState>(witnesses),
  defaultPrivateState: () => ({}),
  contractArgs: () => [],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ConfidentialNoteFungibleTokenWitnesses(),
  artifactName: 'MockConfidentialNoteFungibleToken',
});

/**
 * ConfidentialNoteFungibleToken (core) simulator. Each method passes through
 * to the mock circuit of the same name.
 */
export class ConfidentialNoteFungibleTokenSimulator extends ConfidentialNoteFungibleTokenSimulatorBase {
  static async create(
    options: SimulatorOptions<
      ConfidentialNoteFungibleTokenPrivateState,
      ReturnType<typeof ConfidentialNoteFungibleTokenWitnesses>
    > = {},
  ): Promise<ConfidentialNoteFungibleTokenSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [],
      options,
    ) as Promise<ConfidentialNoteFungibleTokenSimulator>;
  }

  public _mint(
    recipientPk: bigint,
    value: bigint,
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure._mint(recipientPk, value, secretSeed);
  }

  public _mintNote(note: Note, ownerPk: bigint): Promise<[]> {
    return this.circuits.impure._mintNote(note, ownerPk);
  }

  public _burn(
    spenderPk: bigint,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure._burn(spenderPk, value, note, path, secretSeed);
  }

  public _consumeNote(
    note: Note,
    ownerPk: bigint,
    path: MerkleTreePathEntry[],
  ): Promise<[]> {
    return this.circuits.impure._consumeNote(note, ownerPk, path);
  }

  public _transfer(
    spenderPk: bigint,
    recipientPk: bigint,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    secretSeed: Uint8Array,
  ): Promise<[Note, Note]> {
    return this.circuits.impure._transfer(
      spenderPk,
      recipientPk,
      value,
      note,
      path,
      secretSeed,
    );
  }
}
