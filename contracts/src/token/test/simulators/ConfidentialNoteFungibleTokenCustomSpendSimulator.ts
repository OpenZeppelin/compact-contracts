import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockCustomSpend,
} from '../../../../artifacts/token/test/mocks/MockConfidentialNoteFungibleTokenCustomSpend/contract/index.js';
import {
  type ConfidentialNoteFungibleTokenPrivateState,
  ConfidentialNoteFungibleTokenWitnesses,
  createNoteWallet,
  INSTANCE_SALT,
  type Note,
  type NoteWallet,
  ConfidentialNoteFungibleTokenPrivateState as PrivateState,
} from '../witnesses/ConfidentialNoteFungibleTokenWitnesses.js';

type Options = SimulatorOptions<
  ConfidentialNoteFungibleTokenPrivateState,
  ReturnType<typeof ConfidentialNoteFungibleTokenWitnesses>
>;

/** Same role as `pendingWallet` in ConfidentialNoteFungibleTokenSimulator. */
let pendingWallet: NoteWallet = createNoteWallet();

const ConfidentialNoteFungibleTokenCustomSpendSimulatorBase = createSimulator<
  ConfidentialNoteFungibleTokenPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof ConfidentialNoteFungibleTokenWitnesses>,
  MockCustomSpend<ConfidentialNoteFungibleTokenPrivateState>,
  readonly [instanceSalt: Uint8Array]
>({
  contractFactory: (witnesses) =>
    new MockCustomSpend<ConfidentialNoteFungibleTokenPrivateState>(witnesses),
  defaultPrivateState: () => PrivateState.generate(),
  contractArgs: (instanceSalt) => [instanceSalt],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => ConfidentialNoteFungibleTokenWitnesses(pendingWallet),
  artifactName: 'MockConfidentialNoteFungibleTokenCustomSpend',
});

/**
 * Simulator for a composer that pairs `_consumeNote` with `_mintNote` under
 * its own conservation check. The input note is a witness input: set it on
 * {@link wallet}.
 */
export class ConfidentialNoteFungibleTokenCustomSpendSimulator extends ConfidentialNoteFungibleTokenCustomSpendSimulatorBase {
  /** The private inputs the witnesses answer with. Mutate between calls. */
  public wallet!: NoteWallet;

  /**
   * @param options Standard simulator options, plus an optional `wallet` and
   * the `instanceSalt` (default {@link INSTANCE_SALT}).
   */
  static async create(
    options: Options & { wallet?: NoteWallet; instanceSalt?: Uint8Array } = {},
  ): Promise<ConfidentialNoteFungibleTokenCustomSpendSimulator> {
    const { wallet: givenWallet, instanceSalt, ...rest } = options;
    const wallet = givenWallet ?? createNoteWallet();
    pendingWallet = wallet;
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    const simulator = (await super.create(
      [instanceSalt ?? INSTANCE_SALT],
      rest,
    )) as ConfidentialNoteFungibleTokenCustomSpendSimulator;
    simulator.wallet = wallet;
    return simulator;
  }

  /** Commits a caller-built note to `ownerPk`. Ungated. */
  public _mintNote(note: Note, ownerPk: bigint): Promise<[]> {
    return this.circuits.impure._mintNote(note, ownerPk);
  }

  /** Spends the caller's input note into two caller-built notes. */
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
