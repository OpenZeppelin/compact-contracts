import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  Contract as ConfidentialNoteFungibleTokenConstructorMint,
  type Ledger,
  ledger,
  type Core_Note as Note,
} from '../../../artifacts/integration/ConfidentialNoteFungibleTokenConstructorMint/contract/index.js';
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
 * `test/integration/_mocks/ConfidentialNoteFungibleTokenConstructorMint`: the
 * note core with a deployer-built note minted in the constructor.
 */
type ConstructorMintArgs = readonly [
  instanceSalt: Uint8Array,
  note: Note,
  ownerPk: bigint,
  twice: boolean,
];

type Witnesses = ReturnType<
  typeof ConfidentialNoteFungibleTokenWitnesses<Ledger>
>;

/** The wallet the next construction binds its witnesses to. */
let pendingWallet: NoteWallet = createNoteWallet();

const Base = createSimulator<
  ConfidentialNoteFungibleTokenPrivateState,
  Ledger,
  Witnesses,
  ConfidentialNoteFungibleTokenConstructorMint<ConfidentialNoteFungibleTokenPrivateState>,
  ConstructorMintArgs
>({
  contractFactory: (witnesses) =>
    new ConfidentialNoteFungibleTokenConstructorMint<ConfidentialNoteFungibleTokenPrivateState>(
      witnesses,
    ),
  defaultPrivateState: () => PrivateState.generate(),
  contractArgs: (instanceSalt, note, ownerPk, twice) => [
    instanceSalt,
    note,
    ownerPk,
    twice,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () =>
    ConfidentialNoteFungibleTokenWitnesses<Ledger>(pendingWallet),
  artifactName: 'ConfidentialNoteFungibleTokenConstructorMint',
});

export class ConfidentialNoteFungibleTokenConstructorMintSimulator extends Base {
  /** The private inputs the witnesses answer with. Mutate between calls. */
  public wallet!: NoteWallet;

  /**
   * @param options Standard simulator options, plus the `note` and `ownerPk`
   * the constructor mints, `twice` to mint it a second time, an optional
   * `wallet`, and the `instanceSalt` (default {@link INSTANCE_SALT}).
   */
  static async create(
    options: SimulatorOptions<
      ConfidentialNoteFungibleTokenPrivateState,
      Witnesses
    > & {
      note: Note;
      ownerPk: bigint;
      twice?: boolean;
      wallet?: NoteWallet;
      instanceSalt?: Uint8Array;
    },
  ): Promise<ConfidentialNoteFungibleTokenConstructorMintSimulator> {
    const {
      note,
      ownerPk,
      twice,
      wallet: givenWallet,
      instanceSalt,
      ...rest
    } = options;
    const wallet = givenWallet ?? createNoteWallet();
    pendingWallet = wallet;
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    const simulator = (await super.create(
      [instanceSalt ?? INSTANCE_SALT, note, ownerPk, twice ?? false],
      rest,
    )) as ConfidentialNoteFungibleTokenConstructorMintSimulator;
    simulator.wallet = wallet;
    return simulator;
  }

  public burn(value: bigint): Promise<Note> {
    return this.circuits.impure.burn(value);
  }

  public transfer(recipientPk: bigint, value: bigint): Promise<[Note, Note]> {
    return this.circuits.impure.transfer(recipientPk, value);
  }
}
