import { getRandomValues } from 'node:crypto';
import type { MerkleTreePathEntry } from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type ContractAddress,
  type Either,
  ledger,
  Contract as MockCustodial,
  pureCircuits,
  type Token_Note,
} from '../../../../../artifacts/token/presets/test/mocks/MockCustodialConfidentialNoteFungibleToken/contract/index.js';
import {
  ISSUER_SALT,
  NOTE_SALT,
} from '../witnesses/CustodialConfidentialNoteFungibleTokenWitnesses.js';

/** `Identifier`: a `left` public key or a `right` contract address. */
export type Identifier = Either<Uint8Array, ContractAddress>;

export type Note = Token_Note;

// The mock declares no witnesses, so the private state and witness set are
// both empty.
type PrivateState = Record<string, never>;
const PrivateState: PrivateState = {};
const Witnesses = () => ({});

type Ledger = ReturnType<typeof ledger>;
type Options = SimulatorOptions<PrivateState, ReturnType<typeof Witnesses>>;

type CustodialArgs = readonly [
  issuer: Identifier,
  issuerSalt: Uint8Array,
  noteSalt: Uint8Array,
  inits: bigint,
];

const CustodialConfidentialNoteFungibleTokenSimulatorBase = createSimulator<
  PrivateState,
  Ledger,
  ReturnType<typeof Witnesses>,
  MockCustodial<PrivateState>,
  CustodialArgs
>({
  contractFactory: (witnesses) => new MockCustodial<PrivateState>(witnesses),
  defaultPrivateState: () => PrivateState,
  contractArgs: (issuer, issuerSalt, noteSalt, inits) => [
    issuer,
    issuerSalt,
    noteSalt,
    inits,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => Witnesses(),
  artifactName: 'MockCustodialConfidentialNoteFungibleToken',
});

/**
 * CustodialConfidentialNoteFungibleToken simulator.
 *
 * Each method is a thin pass-through to the mock's matching circuit. The
 * caller's secret and the nonce seed are arguments: a spec acts as any secret
 * by passing it. A spend takes the note and its path entries as arguments, see
 * {@link pathOf}.
 */
export class CustodialConfidentialNoteFungibleTokenSimulator extends CustodialConfidentialNoteFungibleTokenSimulatorBase {
  /**
   * @param options Standard simulator options, plus both salts (default
   * {@link ISSUER_SALT} and {@link NOTE_SALT}), the `issuer` (default: the
   * account of `secretKey` under the issuer salt, a fresh random secret when
   * none is given) and `inits`, the number of `initialize` calls the
   * constructor makes (default 1).
   */
  static async create(
    options: Options & {
      secretKey?: Uint8Array;
      issuer?: Identifier;
      issuerSalt?: Uint8Array;
      noteSalt?: Uint8Array;
      inits?: bigint;
    } = {},
  ): Promise<CustodialConfidentialNoteFungibleTokenSimulator> {
    const { secretKey, issuer, issuerSalt, noteSalt, inits, ...rest } = options;
    const salt = issuerSalt ?? ISSUER_SALT;
    // biome-ignore lint/complexity/noThisInStatic: super.create keeps subclass `this`
    return (await super.create(
      [
        issuer ??
          pureCircuits.deriveIdentifier(
            salt,
            secretKey ?? new Uint8Array(getRandomValues(Buffer.alloc(32))),
          ),
        salt,
        noteSalt ?? NOTE_SALT,
        inits ?? 1n,
      ],
      rest,
    )) as CustodialConfidentialNoteFungibleTokenSimulator;
  }

  /** Mints `value` to `recipientPk`. Gated by the issuer secret. */
  public mint(
    recipientPk: Identifier,
    value: bigint,
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.mint(recipientPk, value, secretKey, secretSeed);
  }

  /** Spends the caller's `note` into a recipient note plus change. */
  public transfer(
    recipientPk: Identifier,
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<[Note, Note]> {
    return this.circuits.impure.transfer(
      recipientPk,
      value,
      note,
      path,
      secretKey,
      secretSeed,
    );
  }

  /** Burns `value` from the caller's `note` and returns the change. */
  public burn(
    value: bigint,
    note: Note,
    path: MerkleTreePathEntry[],
    secretKey: Uint8Array,
    secretSeed: Uint8Array,
  ): Promise<Note> {
    return this.circuits.impure.burn(value, note, path, secretKey, secretSeed);
  }

  /** Hands the issuer role to `newOwner`. Gated by the issuer secret. */
  public transferOwnership(
    newOwner: Identifier,
    secretKey: Uint8Array,
  ): Promise<[]> {
    return this.circuits.impure.transferOwnership(newOwner, secretKey);
  }

  /** The current issuer id. */
  public owner(): Promise<Identifier> {
    return this.circuits.impure.owner();
  }

  public deriveIdentifier(
    salt: Uint8Array,
    secretKey: Uint8Array,
  ): Promise<Identifier> {
    return this.circuits.pure.deriveIdentifier(salt, secretKey);
  }

  public commitOf(note: Note, pk: Identifier): Promise<Uint8Array> {
    return this.circuits.pure.commitOf(note, pk);
  }

  public nullifierOf(note: Note): Promise<Uint8Array> {
    return this.circuits.pure.nullifierOf(note);
  }

  /**
   * The path entries of `note`'s commitment under `ownerPk`, read from the
   * current tree.
   *
   * @throws If no such leaf is committed.
   */
  public async pathOf(
    note: Note,
    ownerPk: Identifier,
  ): Promise<MerkleTreePathEntry[]> {
    const path = (
      await this.getPublicState()
    ).Token__commitments.findPathForLeaf(pureCircuits.commitOf(note, ownerPk));
    if (path === undefined) {
      throw new Error('pathOf: commitment not found in tree');
    }
    return path.path;
  }
}
