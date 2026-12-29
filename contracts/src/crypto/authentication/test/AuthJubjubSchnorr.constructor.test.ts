/**
 * The platform fact behind the module's `@dev Constructor`: `kernel.self()`
 * is zero in a constructor, so `authenticate` there checks a signature made
 * for the zero address. If this suite fails, revisit that note.
 */

import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  challengeBytes,
  groundTamper,
  keyPairFromSeed,
  pad,
  type Signature,
  scalarFromSeed,
  sign,
} from '#test-utils/fixtures/jubjubSchnorr.js';
import { REASON } from '../../signature/test/JubjubSchnorrTestUtils.js';
import {
  AUTH_ADDRESS,
  accountOf,
  domainFor,
  ZERO,
} from './AuthJubjubSchnorrTestUtils.js';
import { AuthJubjubSchnorrConstructorSimulator } from './simulators/AuthJubjubSchnorrConstructorSimulator.js';

const SIGNER = keyPairFromSeed('AuthJubjubSchnorr constructor/signer');
const SALT = pad(32, 'AuthJubjubSchnorr ctor/salt');
const MESSAGE = pad(32, 'initialize');

// The address the deployed contract gets. The constructor never receives it.
const NON_ZERO = Uint8Array.from(Buffer.from(AUTH_ADDRESS, 'hex'));

const deploy = (
  signature: Signature,
): Promise<AuthJubjubSchnorrConstructorSimulator> =>
  AuthJubjubSchnorrConstructorSimulator.create(
    SALT,
    SIGNER.publicKey,
    signature,
    MESSAGE,
    { contractAddress: AUTH_ADDRESS },
  );

let deployed: AuthJubjubSchnorrConstructorSimulator;

// TODO: run on live once the deployer is at 0.5.3 or later.
describe.skipIf(isLiveBackend())('AuthJubjubSchnorr in a constructor', () => {
  beforeAll(async () => {
    const { signature } = sign(
      domainFor(ZERO),
      SIGNER.secretKey,
      MESSAGE,
      scalarFromSeed('AuthJubjubSchnorr constructor/nonce'),
    );
    deployed = await deploy(signature);
  });

  it('reads kernel.self() as the zero address', async () => {
    expect((await deployed.getPublicState()).selfAtDeploy).toStrictEqual({
      bytes: ZERO,
    });
  });

  it('authenticates a signature made for the zero address', async () => {
    expect((await deployed.getPublicState()).accountAtDeploy).toStrictEqual(
      accountOf(SALT, SIGNER.publicKey),
    );
  });

  it('derives the authenticateForThisContract account under a zero salt', async () => {
    expect(
      (await deployed.getPublicState()).accountForThisContractAtDeploy,
    ).toStrictEqual(accountOf(ZERO, SIGNER.publicKey));
  });

  it('rejects a signature made for a non-zero address', async () => {
    const { signature } = groundTamper(
      (counter) =>
        sign(
          domainFor(NON_ZERO),
          SIGNER.secretKey,
          MESSAGE,
          scalarFromSeed(`AuthJubjubSchnorr constructor/nonce ${counter}`),
        ),
      ({ signature: candidate }) =>
        challengeBytes(
          domainFor(ZERO),
          candidate.r,
          SIGNER.publicKey,
          MESSAGE,
          candidate.grindNonce,
        ),
    );

    await expect(deploy(signature)).rejects.toThrow(REASON.invalid);
  });
});
