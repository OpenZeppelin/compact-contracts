import type { ContractAddress } from '@midnightntwrk/compact-runtime-v1';
import {
  CrossContractWorld,
  type Deployed,
  type DeployOptions,
  type GeneratedModule,
} from '#test-utils/c2c/CrossContractWorld.js';
import * as DualCallerOwnable from '../../../artifacts/integration/DualCallerOwnable/contract/index.js';
import * as OwnerContract from '../../../artifacts/integration/OwnerContract/contract/index.js';
import { AuthPrfPseudonymWitnesses } from './AuthPrfPseudonymWitnesses.js';
import type { Identifier } from './authentication.js';
import {
  as,
  contractRef,
  type Guarded,
  type KeyHolder,
  type KeyUser,
  makeKeyUser,
  SALT,
  ZERO_CONTRACT_ADDRESS,
} from './crossContract.js';

/**
 * Integration fixture for `test/integration/_mocks/DualCallerOwnable`, Ownable
 * behind both authenticators, and for `OwnerContract`, which calls it.
 */

export const NOT_OWNER = 'Ownable: caller is not the owner';

/** The key the constructor makes the owner, unless a contract owner is given. */
export const OWNER = makeKeyUser('OWNER');
export const NEW_OWNER = makeKeyUser('NEW_OWNER');
export const STRANGER = makeKeyUser('STRANGER');

/** The guarded circuits of Ownable. */
export const GUARDED: readonly Guarded[] = [
  { circuit: 'assertOnlyOwner', args: [] },
  { circuit: 'transferOwnership', args: [NEW_OWNER.identifier] },
  { circuit: 'renounceOwnership', args: [] },
];

/** Constructor arguments: owned by `contractOwner` if given, else by OWNER's key. */
export const ownableArgs = (contractOwner?: ContractAddress) => [
  SALT,
  OWNER.identifier,
  {
    is_some: contractOwner !== undefined,
    value: contractRef(contractOwner ?? ZERO_CONTRACT_ADDRESS),
  },
];

/** Deploys the owned contract. Its calls act as OWNER unless told otherwise. */
export const deployOwnable = (
  world: CrossContractWorld,
  {
    contractOwner,
    module = DualCallerOwnable,
    ...options
  }: Pick<DeployOptions<never>, 'address'> & {
    contractOwner?: ContractAddress;
    module?: GeneratedModule;
  } = {},
): Promise<KeyHolder> =>
  world.deploy(module, {
    ...options,
    ...as(OWNER),
    witnesses: AuthPrfPseudonymWitnesses<DualCallerOwnable.Ledger>(),
    args: ownableArgs(contractOwner),
  });

/** Deploys a contract that forwards to the one at `ownable`. */
export const deployOwnerContract = (
  world: CrossContractWorld,
  ownable: ContractAddress,
  address?: ContractAddress,
): Promise<Deployed<undefined>> =>
  world.deploy(OwnerContract, { address, args: [contractRef(ownable)] });

/** The contract that {@link deployOwnedByContract} makes the owner. */
export const OWNER_CONTRACT: ContractAddress = 'c0'.repeat(32);

/** An owned contract and the contract that owns it. */
export const deployOwnedByContract = async (
  world: CrossContractWorld = new CrossContractWorld(),
) => {
  const ownable = await deployOwnable(world, {
    contractOwner: OWNER_CONTRACT,
  });
  const ownerContract = await deployOwnerContract(
    world,
    ownable.address,
    OWNER_CONTRACT,
  );
  return { world, ownable, ownerContract };
};

export const ownerOf = (
  world: CrossContractWorld,
  ownable: KeyHolder,
): Promise<Identifier> => world.call<Identifier, unknown>(ownable, 'owner');

/** One party of a race: a contract instance whose witness answers with `user`'s key. */
export const ownableParty = (user: KeyUser) =>
  new DualCallerOwnable.Contract<undefined>({
    wit_SecretKey: ({ privateState }) => [privateState, user.secretKey],
  });
