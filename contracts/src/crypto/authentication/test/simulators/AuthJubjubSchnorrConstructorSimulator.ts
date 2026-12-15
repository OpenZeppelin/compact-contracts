import type { JubjubPoint } from '@midnight-ntwrk/compact-runtime';
import {
  createSimulator,
  type SimulatorOptions,
} from '@openzeppelin/compact-simulator';
import {
  ledger,
  Contract as MockAuthJubjubSchnorrConstructor,
  type JubjubSchnorr_Signature as Signature,
} from '../../../../../artifacts/crypto/authentication/test/mocks/MockAuthJubjubSchnorrConstructor/contract/index.js';

/** The mock declares no witnesses, so it keeps no private state. */
export type AuthJubjubSchnorrConstructorPrivateState = Record<string, never>;

export const AuthJubjubSchnorrConstructorWitnesses = () => ({});

type AuthJubjubSchnorrConstructorArgs = readonly [
  salt: Uint8Array,
  pk: JubjubPoint,
  signature: Signature,
  message: Uint8Array,
];

const AuthJubjubSchnorrConstructorSimulatorBase = createSimulator<
  AuthJubjubSchnorrConstructorPrivateState,
  ReturnType<typeof ledger>,
  ReturnType<typeof AuthJubjubSchnorrConstructorWitnesses>,
  MockAuthJubjubSchnorrConstructor<AuthJubjubSchnorrConstructorPrivateState>,
  AuthJubjubSchnorrConstructorArgs
>({
  contractFactory: (witnesses) =>
    new MockAuthJubjubSchnorrConstructor<AuthJubjubSchnorrConstructorPrivateState>(
      witnesses,
    ),
  defaultPrivateState: () => ({}),
  contractArgs: (salt, pk, signature, message) => [
    salt,
    pk,
    signature,
    message,
  ],
  ledgerExtractor: (state) => ledger(state),
  witnessesFactory: () => AuthJubjubSchnorrConstructorWitnesses(),
  artifactName: 'MockAuthJubjubSchnorrConstructor',
});

/** Deploys the mock, whose constructor authenticates; read the result with `getPublicState`. */
export class AuthJubjubSchnorrConstructorSimulator extends AuthJubjubSchnorrConstructorSimulatorBase {
  static async create(
    salt: Uint8Array,
    pk: JubjubPoint,
    signature: Signature,
    message: Uint8Array,
    options: SimulatorOptions<
      AuthJubjubSchnorrConstructorPrivateState,
      ReturnType<typeof AuthJubjubSchnorrConstructorWitnesses>
    > = {},
  ): Promise<AuthJubjubSchnorrConstructorSimulator> {
    // biome-ignore lint/complexity/noThisInStatic: super.create must keep the subclass `this`
    return super.create(
      [salt, pk, signature, message],
      options,
    ) as Promise<AuthJubjubSchnorrConstructorSimulator>;
  }
}
