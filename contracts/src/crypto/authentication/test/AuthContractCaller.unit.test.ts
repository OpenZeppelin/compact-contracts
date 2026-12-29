import {
  encodeContractAddress,
  type PublicAddress,
} from '@midnightntwrk/compact-runtime-v1';
import { isLiveBackend } from '@openzeppelin/compact-simulator';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CrossContractWorld,
  type Deployed,
} from '#test-utils/c2c/CrossContractWorld.js';
import { contractCaller, userCaller } from '#test-utils/c2c/caller.js';
import {
  circuitSurface,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';
import * as MockAuthContractCaller from '../../../../artifacts/crypto/authentication/test/mocks/MockAuthContractCaller/contract/index.js';
import {
  AuthContractCallerSimulator,
  type Caller,
} from './simulators/AuthContractCallerSimulator.js';

const VAULT = 'c7'.repeat(32);
const OTHER_VAULT = '5a'.repeat(32);
const ZERO_ADDRESS = '00'.repeat(32);

const ARTIFACT = 'crypto/authentication/test/mocks/MockAuthContractCaller';

const NOT_A_CONTRACT = 'AuthContractCaller: caller is not a contract';

/** The account of the contract at `address`, with a zero `left` arm. */
const contractAccount = (address: string): Caller['identifier'] => ({
  is_left: false,
  left: new Uint8Array(32),
  right: { bytes: encodeContractAddress(address) },
});

describe('AuthContractCaller', () => {
  describe('authenticate, called by a client', () => {
    it('rejects a call that has no caller', async () => {
      const auth = await AuthContractCallerSimulator.create();

      await expect(auth.authenticate()).rejects.toThrow(NOT_A_CONTRACT);
    });
  });

  describe.skipIf(isLiveBackend())('authenticate, under a set caller', () => {
    let world: CrossContractWorld;
    let auth: Deployed;

    const authenticateAs = (caller: PublicAddress): Promise<Caller> =>
      world.call<Caller>(auth, 'authenticate', [], { caller });

    beforeEach(async () => {
      world = new CrossContractWorld();
      auth = await world.deploy(MockAuthContractCaller);
    });

    it('returns the calling contract as a canonical contract account', async () => {
      expect(await authenticateAs(contractCaller(VAULT))).toStrictEqual({
        identifier: contractAccount(VAULT),
      });
    });

    it('returns to each of two contracts its own account', async () => {
      const first = await authenticateAs(contractCaller(VAULT));
      const second = await authenticateAs(contractCaller(OTHER_VAULT));

      expect([first, second]).toStrictEqual([
        { identifier: contractAccount(VAULT) },
        { identifier: contractAccount(OTHER_VAULT) },
      ]);
    });

    it('rejects a user at the bytes of a contract it accepts', async () => {
      await authenticateAs(contractCaller(VAULT));

      await expect(authenticateAs(userCaller(VAULT))).rejects.toThrow(
        NOT_A_CONTRACT,
      );
    });

    it('rejects a contract at the zero address', async () => {
      await expect(
        authenticateAs(contractCaller(ZERO_ADDRESS)),
      ).rejects.toThrow('AuthContractCaller: zero caller');
    });
  });

  describe('surface', () => {
    it('is one provable circuit with no parameter and no witness', () => {
      const info = readContractInfo(ARTIFACT);

      expect(circuitSurface(info)).toStrictEqual([
        { name: 'authenticate', pure: false, proof: true },
      ]);
      expect(info.circuits.map((circuit) => circuit.arguments)).toStrictEqual([
        [],
      ]);
      expect(info.witnesses).toStrictEqual([]);
    });
  });
});
