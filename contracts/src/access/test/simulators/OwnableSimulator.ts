import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  type Caller,
  type ContractAddress,
  type Either,
  ledger,
  Contract as MockOwnable,
} from '../../../../artifacts/access/test/mocks/MockOwnable/contract/index.js';

// The mock declares no witnesses, so the private state and witness set are
// both empty.
export type OwnablePrivateState = Record<string, never>;
export const OwnablePrivateState: OwnablePrivateState = {};
export const OwnableWitnesses = () => ({});

/**
 * Type constructor args
 */
type OwnableArgs = readonly [
  initialOwner: Either<Uint8Array, ContractAddress>,
  isInit: boolean,
];

const OwnableSimulatorBase = createSimulator<
  OwnablePrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof OwnableWitnesses>,
  MockOwnable<OwnablePrivateState>,
  OwnableArgs
>({
  contractFactory: (witnesses) =>
    new MockOwnable<OwnablePrivateState>(witnesses),
  defaultPrivateState: () => OwnablePrivateState,
  contractArgs: (initialOwner, isInit) => [initialOwner, isInit],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => OwnableWitnesses(),
  artifactName: 'MockOwnable',
});

/**
 * Ownable Simulator
 *
 * Each method is a thin pass-through to the mock's matching circuit. The
 * caller is an argument: a spec acts as any account by passing it.
 */
export class OwnableSimulator extends OwnableSimulatorBase {
  static async create(
    initialOwner: Either<Uint8Array, ContractAddress>,
    isInit: boolean,
    options: SimulatorOptions<
      OwnablePrivateState,
      ReturnType<typeof OwnableWitnesses>
    > = {},
  ): Promise<OwnableSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [initialOwner, isInit],
      options,
    ) as Promise<OwnableSimulator>;
  }

  /**
   * @description Sets the initial owner. The constructor already calls it when
   * `isInit` is true.
   * @param initialOwner - The initial owner.
   */
  public initialize(
    initialOwner: Either<Uint8Array, ContractAddress>,
  ): Promise<[]> {
    return this.circuits.impure.initialize(initialOwner);
  }

  /**
   * @description Returns the current contract owner.
   * @returns The contract owner.
   */
  public owner(): Promise<Either<Uint8Array, ContractAddress>> {
    return this.circuits.impure.owner();
  }

  /**
   * @description Transfers ownership of the contract to `newOwner`.
   * @param caller - The caller to act as.
   * @param newOwner - The new owner.
   */
  public transferOwnership(
    caller: Caller,
    newOwner: Either<Uint8Array, ContractAddress>,
  ): Promise<[]> {
    return this.circuits.impure.transferOwnership(caller, newOwner);
  }

  /**
   * @description Unsafe variant of `transferOwnership`.
   * @param caller - The caller to act as.
   * @param newOwner - The new owner.
   */
  public _unsafeTransferOwnership(
    caller: Caller,
    newOwner: Either<Uint8Array, ContractAddress>,
  ): Promise<[]> {
    return this.circuits.impure._unsafeTransferOwnership(caller, newOwner);
  }

  /**
   * @description Leaves the contract without an owner.
   * It will not be possible to call `assertOnlyOnwer` circuits anymore.
   * Can only be called by the current owner.
   * @param caller - The caller to act as.
   */
  public renounceOwnership(caller: Caller): Promise<[]> {
    return this.circuits.impure.renounceOwnership(caller);
  }

  /**
   * @description Throws if `caller` is not the owner.
   * Use this to restrict access of specific circuits to the owner.
   * @param caller - The caller to act as.
   */
  public assertOnlyOwner(caller: Caller): Promise<[]> {
    return this.circuits.impure.assertOnlyOwner(caller);
  }

  /**
   * @description Transfers ownership of the contract to `newOwner` without
   * enforcing permission checks on the caller.
   * @param newOwner - The new owner.
   */
  public _transferOwnership(
    newOwner: Either<Uint8Array, ContractAddress>,
  ): Promise<[]> {
    return this.circuits.impure._transferOwnership(newOwner);
  }

  /**
   * @description Unsafe variant of `_transferOwnership`.
   * @param newOwner - The new owner.
   */
  public _unsafeUncheckedTransferOwnership(
    newOwner: Either<Uint8Array, ContractAddress>,
  ): Promise<[]> {
    return this.circuits.impure._unsafeUncheckedTransferOwnership(newOwner);
  }
}

export type { Caller, ContractAddress, Either };
