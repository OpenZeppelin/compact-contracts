import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  Contract as ConfidentialNoteFungibleTokenCustomSpend,
  type Ledger,
  ledger,
  type Core_Note as Note,
} from '../../../artifacts/integration/ConfidentialNoteFungibleTokenCustomSpend/contract/index.js';
import {
  type ConfidentialNoteFungibleTokenPrivateState,
  ConfidentialNoteFungibleTokenWitnesses,
  createNoteWallet,
  INSTANCE_SALT,
  type NoteWallet,
  ConfidentialNoteFungibleTokenPrivateState as PrivateState,
} from '../../../src/token/extensions/test/witnesses/ConfidentialNoteFungibleTokenNoteWalletWitnesses.js';

/**
 * Integration fixture for
 * `test/integration/_mocks/ConfidentialNoteFungibleTokenCustomSpend`: the note
 * core under a composer that pairs `_consumeNote` with `_mintNote` and asserts
 * conservation itself.
 */
type Witnesses = ReturnType<
  typeof ConfidentialNoteFungibleTokenWitnesses<Ledger>
>;

/** The wallet the next construction binds its witnesses to. */
let pendingWallet: NoteWallet = createNoteWallet();

const Base = createSimulator<
  ConfidentialNoteFungibleTokenPrivateState,
  Ledger,
  Witnesses,
  ConfidentialNoteFungibleTokenCustomSpend<ConfidentialNoteFungibleTokenPrivateState>,
  readonly [instanceSalt: Uint8Array]
>({
  contractFactory: (witnesses) =>
    new ConfidentialNoteFungibleTokenCustomSpend<ConfidentialNoteFungibleTokenPrivateState>(
      witnesses,
    ),
  defaultPrivateState: () => PrivateState.generate(),
  contractArgs: (instanceSalt) => [instanceSalt],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () =>
    ConfidentialNoteFungibleTokenWitnesses<Ledger>(pendingWallet),
  artifactName: 'ConfidentialNoteFungibleTokenCustomSpend',
});

export class ConfidentialNoteFungibleTokenCustomSpendSimulator extends Base {
  /** The private inputs the witnesses answer with. Mutate between calls. */
  public wallet!: NoteWallet;

  /**
   * @param options Standard simulator options, plus an optional `wallet` and
   * the `instanceSalt` (default {@link INSTANCE_SALT}).
   */
  static async create(
    options: SimulatorOptions<
      ConfidentialNoteFungibleTokenPrivateState,
      Witnesses
    > & { wallet?: NoteWallet; instanceSalt?: Uint8Array } = {},
  ): Promise<ConfidentialNoteFungibleTokenCustomSpendSimulator> {
    const { wallet: givenWallet, instanceSalt, ...rest } = options;
    const wallet = givenWallet ?? createNoteWallet();
    pendingWallet = wallet;
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    const simulator = (await super.create(
      [instanceSalt ?? INSTANCE_SALT],
      rest,
    )) as ConfidentialNoteFungibleTokenCustomSpendSimulator;
    simulator.wallet = wallet;
    return simulator;
  }

  public _mintNote(note: Note, ownerPk: bigint): Promise<[]> {
    return this.circuits.impure._mintNote(note, ownerPk);
  }

  public spend(
    recipientNote: Note,
    recipientPk: bigint,
    changeNote: Note,
    changePk: bigint,
  ): Promise<[]> {
    return this.circuits.impure.spend(
      recipientNote,
      recipientPk,
      changeNote,
      changePk,
    );
  }
}
