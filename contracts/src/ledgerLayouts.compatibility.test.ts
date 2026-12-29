/**
 * The ledger layout of every module and preset that has one.
 *
 * A deployed contract keeps its state under slot indices, so moving a slot or
 * changing its type makes a new build misread an old contract.
 *
 * A FAILURE HERE IS NOT A TEST TO FIX. Revert, or accept deliberately and
 * update the record in the same commit; post-release it is a migration.
 *
 * PROVENANCE. The record was read from artifacts of compiler 0.36.0.
 */

import { globSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type CompactTypeInfo,
  type LedgerSlot,
  ledgerSlots,
  readContractInfo,
} from '#test-utils/compiler/contractInfo.js';

// ---------------------------------------------------------------------------
// Rendering a slot
// ---------------------------------------------------------------------------

/** Standard-library addresses, one `Bytes<32>` each. */
const ADDRESSES = ['ContractAddress', 'UserAddress', 'ZswapCoinPublicKey'];

/**
 * `Uint<bits>` for a full-width integer, `Uint<0..max>` otherwise. Exact up to
 * `2^53`: a larger bound close to a power of two reads as full width.
 */
function uintName(maxval: number): string {
  const bits = Math.round(Math.log2(maxval + 1));
  return 2 ** bits - 1 === maxval ? `Uint<${bits}>` : `Uint<0..${maxval}>`;
}

/** A type as Compact writes it, with struct fields and enum variants in place. */
function typeName(type: CompactTypeInfo): string {
  switch (type['type-name']) {
    case 'Alias':
      return typeName(type.type);
    case 'Bytes':
      return `Bytes<${type.length}>`;
    case 'Enum':
      return `${type.name}{${type.elements.join(', ')}}`;
    case 'List':
      return `List<${typeName(type.type)}>`;
    case 'Map':
      return `Map<${typeName(type.key)}, ${typeName(type.value)}>`;
    case 'Opaque':
      return `Opaque<${type.tsType}>`;
    case 'Struct': {
      const { name, elements } = type;
      if (ADDRESSES.includes(name)) return name;
      if (name === 'Either') {
        const [left, right] = elements.slice(1).map((e) => typeName(e.type));
        return `Either<${left}, ${right}>`;
      }
      const fields = elements.map((e) => `${e.name}: ${typeName(e.type)}`);
      return `${name}{${fields.join(', ')}}`;
    }
    case 'Tuple':
      return `[${type.types.map(typeName).join(', ')}]`;
    case 'Uint':
      return uintName(type.maxval);
    case 'Vector':
      return `Vector<${type.length}, ${typeName(type.type)}>`;
    default:
      return type['type-name'];
  }
}

function slotType(slot: LedgerSlot): string {
  switch (slot.storage) {
    case 'Cell':
      return typeName(slot.type);
    case 'Counter':
      return 'Counter';
    case 'HistoricMerkleTree':
    case 'MerkleTree':
      return `${slot.storage}<${slot.depth}, ${typeName(slot.type)}>`;
    case 'Map':
      return `Map<${typeName(slot.key)}, ${typeName(slot.value)}>`;
    default:
      return `${slot.storage}<${typeName(slot.type)}>`;
  }
}

/** One line per slot: `<index> <name>: <type>`. */
const layoutOf = (artifact: string): string[] =>
  ledgerSlots(readContractInfo(artifact)).map(
    (slot) =>
      `${[slot.index].flat().join('.')} ${slot.name}: ${slotType(slot)}`,
  );

// ---------------------------------------------------------------------------
// The record
// ---------------------------------------------------------------------------

const ACCOUNT = 'Either<Bytes<32>, ContractAddress>';
/** `ElGamal`'s ciphertext. */
const ELGAMAL = 'Ciphertext{c1: JubjubPoint, c2: JubjubPoint}';
/** `EcdhMask`'s ciphertext. */
const MASKED =
  'Ciphertext{ephemeralPk: JubjubPoint, cts: Vector<1, Uint<248>>}';
const AUDIT_RECORD =
  'AuditRecord{ephemeralPk: JubjubPoint, valueCt: Uint<248>, nonceCt: Uint<248>, ownerLoCt: Uint<248>, ownerHiCt: Uint<248>}';
const DELIVERY =
  'Delivery{ephemeralPk: JubjubPoint, valueCt: Uint<248>, nonceCt: Uint<248>}';

/** Artifacts of the modules that `test/mocks/Mock<Module>` does not cover. */
const ARTIFACTS: Record<string, string> = {
  'multisig/Secp256k1EcdsaMultisig':
    'multisig/test/mocks/MockSecp256k1EcdsaMultisig2To3',
  'multisig/presets/NativeShieldedStatelessTreasury':
    'multisig/presets/test/mocks/MockNativeShieldedStatelessTreasury_2To3',
  'multisig/presets/NativeShieldedTokenIssuer':
    'multisig/presets/test/mocks/MockNativeShieldedTokenIssuer2To3',
  'token/extensions/ConfidentialFungibleTokenPublicSupply':
    'token/test/mocks/MockConfidentialFungibleTokenPublicSupply',
  'token/extensions/NativeShieldedTokenDerivedNonce':
    'token/test/mocks/MockNativeShieldedTokenDerivedNonce',
  'token/extensions/NativeShieldedTokenFamilyPublicSupply':
    'token/test/mocks/MockNativeShieldedTokenFamilyPublicSupply',
  'token/extensions/NativeShieldedTokenPublicSupply':
    'token/test/mocks/MockNativeShieldedTokenPublicSupply',
  'token/extensions/NativeShieldedTokenPublicSupplyCore':
    'token/test/mocks/MockNativeShieldedTokenPublicSupply',
};

const LAYOUTS: Record<string, string[]> = {
  'access/AccessControl': [
    `0 _operatorRoles: Map<Bytes<32>, Map<${ACCOUNT}, Boolean>>`,
    '1 _adminRoles: Map<Bytes<32>, Bytes<32>>',
  ],
  'access/Ownable': ['0 _isInitialized: Boolean', `1 _owner: ${ACCOUNT}`],
  'access/ShieldedAccessControl': [
    '0 _isInitialized: Boolean',
    '1 _operatorRoles: MerkleTree<20, Bytes<32>>',
    '2 _adminRoles: Map<Bytes<32>, Bytes<32>>',
    '3 _roleCommitmentNullifiers: Set<Bytes<32>>',
    '4 _grantedRoleNullifiers: Set<Bytes<32>>',
    '5 _instanceSalt: Bytes<32>',
  ],
  'access/ZOwnablePK': [
    '0 _isInitialized: Boolean',
    '1 _ownerCommitment: Bytes<32>',
    '2 _counter: Counter',
    '3 _instanceSalt: Bytes<32>',
  ],
  'multisig/ForwarderPrivate': [
    '0 _parentCommitment: Bytes<32>',
    '1 _isInitialized: Boolean',
  ],
  'multisig/ForwarderShielded': [
    '0 _parent: Either<ZswapCoinPublicKey, ContractAddress>',
    '1 _isInitialized: Boolean',
  ],
  'multisig/ForwarderUnshielded': [
    '0 _parent: Either<ContractAddress, UserAddress>',
    '1 _isInitialized: Boolean',
  ],
  'multisig/ProposalManager': [
    '0 _nextProposalId: Counter',
    '1 _proposals: Map<Uint<64>, Proposal{to: Recipient{kind: RecipientKind{ShieldedUser, UnshieldedUser, Contract}, address: Bytes<32>}, color: Bytes<32>, amount: Uint<128>, expiry: Uint<64>, status: ProposalStatus{Inactive, Active, Executed, Cancelled, Expired}}>',
  ],
  'multisig/Secp256k1EcdsaMultisig': [
    '0 _instanceSalt: Bytes<32>',
    '1 _signers: Set<Bytes<32>>',
    '2 _signerCount: Uint<8>',
    '3 _threshold: Uint<8>',
  ],
  'multisig/ShieldedTreasury': [
    '0 _coins: Map<Bytes<32>, QualifiedShieldedCoinInfo{nonce: Bytes<32>, color: Bytes<32>, value: Uint<128>, mt_index: Uint<64>}>',
    '1 _received: Map<Bytes<32>, Uint<128>>',
    '2 _sent: Map<Bytes<32>, Uint<128>>',
  ],
  'multisig/Signer': [
    '0 _signers: Set<Bytes<32>>',
    '1 _signerCount: Uint<8>',
    '2 _threshold: Uint<8>',
  ],
  'multisig/UnshieldedTreasury': ['0 _balances: Map<Bytes<32>, Uint<128>>'],
  'multisig/presets/NativeShieldedStatelessTreasury': [
    '0 _nonce: Counter',
    '1 _domainSeparator: Bytes<32>',
    '2 _epoch: Bytes<32>',
    '3 _rotations: Counter',
    '4 _depositKey: JubjubPoint',
    '5 _deposits: List<EncryptedDeposit{ephemeralPk: JubjubPoint, nonceCt: Uint<248>, colorCt: Uint<248>, valueCt: Uint<248>}>',
    '6 _instanceSalt: Bytes<32>',
    '7 _signers: Set<Bytes<32>>',
    '8 _signerCount: Uint<8>',
    '9 _threshold: Uint<8>',
  ],
  'multisig/presets/NativeShieldedTokenIssuer': [
    '0 _counter: Counter',
    '1 _domainSeparator: Bytes<32>',
    '2 _instanceSalt: Bytes<32>',
    '3 _signers: Set<Bytes<32>>',
    '4 _signerCount: Uint<8>',
    '5 _threshold: Uint<8>',
    '6 _domain: Bytes<32>',
    '7 _isInitialized: Boolean',
    '8 _name: Opaque<string>',
    '9 _symbol: Opaque<string>',
    '10 _decimals: Uint<8>',
    '11 _counter: Counter',
  ],
  'security/Allowlist': [`0 _allowed: Set<${ACCOUNT}>`],
  'security/AllowlistPrivate': [
    '0 _allowed: HistoricMerkleTree<32, Bytes<32>>',
    '1 _members: Set<Bytes<32>>',
  ],
  'security/Blocklist': [`0 _blocked: Set<${ACCOUNT}>`],
  'security/Initializable': ['0 _isInitialized: Boolean'],
  'security/Pausable': ['0 _isPaused: Boolean'],
  'token/ConfidentialFungibleToken': [
    `0 _balances: Map<Bytes<32>, ${ELGAMAL}>`,
    `1 _pending: Map<Bytes<32>, ${ELGAMAL}>`,
    '2 _encryptionKeys: Map<Bytes<32>, JubjubPoint>',
    `3 _memos: Map<Bytes<32>, List<${MASKED}>>`,
    `4 _escrow: Map<Bytes<32>, Map<Bytes<32>, EscrowEntry{spenderCt: ${ELGAMAL}, ownerCt: ${ELGAMAL}, ownerMemo: ${MASKED}}>>`,
    '5 _escrowSpendEpochs: Map<Bytes<32>, Map<Bytes<32>, Counter>>',
    '6 _creditEpochs: Map<Bytes<32>, Counter>',
    '7 _isInitialized: Boolean',
    '8 _name: Opaque<string>',
    '9 _symbol: Opaque<string>',
    '10 _decimals: Uint<8>',
  ],
  'token/ConfidentialNoteFungibleToken': [
    '0 _commitments: HistoricMerkleTree<32, Bytes<32>>',
    '1 _nullifiers: Set<Bytes<32>>',
    '2 _issuedNonces: Set<Bytes<32>>',
    '3 _isInitialized: Boolean',
    '4 _name: Opaque<string>',
    '5 _symbol: Opaque<string>',
    '6 _decimals: Uint<8>',
  ],
  'token/FungibleToken': [
    '0 _isInitialized: Boolean',
    `1 _balances: Map<${ACCOUNT}, Uint<128>>`,
    `2 _allowances: Map<${ACCOUNT}, Map<${ACCOUNT}, Uint<128>>>`,
    '3 _totalSupply: Uint<128>',
    '4 _name: Opaque<string>',
    '5 _symbol: Opaque<string>',
    '6 _decimals: Uint<8>',
  ],
  'token/MultiToken': [
    '0 _isInitialized: Boolean',
    `1 _balances: Map<Uint<128>, Map<${ACCOUNT}, Uint<128>>>`,
    `2 _operatorApprovals: Map<${ACCOUNT}, Map<${ACCOUNT}, Boolean>>`,
    '3 _uri: Opaque<string>',
  ],
  'token/NativeShieldedToken': [
    '0 _domain: Bytes<32>',
    '1 _isInitialized: Boolean',
    '2 _name: Opaque<string>',
    '3 _symbol: Opaque<string>',
    '4 _decimals: Uint<8>',
  ],
  'token/NativeShieldedTokenCore': [
    '0 _isInitialized: Boolean',
    '1 _name: Opaque<string>',
    '2 _symbol: Opaque<string>',
    '3 _decimals: Uint<8>',
  ],
  'token/NativeShieldedTokenFamily': [
    '0 _isInitialized: Boolean',
    '1 _name: Opaque<string>',
    '2 _symbol: Opaque<string>',
    '3 _decimals: Uint<8>',
  ],
  'token/NonFungibleToken': [
    '0 _name: Opaque<string>',
    '1 _symbol: Opaque<string>',
    '2 _isInitialized: Boolean',
    `3 _owners: Map<Uint<128>, ${ACCOUNT}>`,
    `4 _balances: Map<${ACCOUNT}, Uint<128>>`,
    `5 _tokenApprovals: Map<Uint<128>, ${ACCOUNT}>`,
    `6 _operatorApprovals: Map<${ACCOUNT}, Map<${ACCOUNT}, Boolean>>`,
    '7 _tokenURIs: Map<Uint<128>, Opaque<string>>',
  ],
  'token/extensions/ConfidentialFungibleTokenPublicSupply': [
    '0 _totalSupply: Uint<128>',
  ],
  'token/extensions/ConfidentialNoteFungibleTokenAudit': [
    `0 _auditTrails: Map<JubjubPoint, List<${AUDIT_RECORD}>>`,
  ],
  'token/extensions/ConfidentialNoteFungibleTokenDelivery': [
    `0 _deliveries: List<${DELIVERY}>`,
  ],
  'token/extensions/NativeShieldedTokenDerivedNonce': ['0 _counter: Counter'],
  'token/extensions/NativeShieldedTokenFamilyPublicSupply': [
    '0 _totalMinted: Map<Bytes<32>, Uint<128>>',
    '1 _totalBurned: Map<Bytes<32>, Uint<128>>',
  ],
  'token/extensions/NativeShieldedTokenPublicSupply': [
    '0 _totalMinted: Map<Bytes<32>, Uint<128>>',
    '1 _totalBurned: Map<Bytes<32>, Uint<128>>',
  ],
  'token/extensions/NativeShieldedTokenPublicSupplyCore': [
    '0 _totalMinted: Map<Bytes<32>, Uint<128>>',
    '1 _totalBurned: Map<Bytes<32>, Uint<128>>',
  ],
  'token/presets/CustodialConfidentialNoteFungibleToken': [
    '0.0 _issuerSalt: Bytes<32>',
    '1.0 _noteSalt: Bytes<32>',
    '1.1 _commitments: HistoricMerkleTree<32, Bytes<32>>',
    '1.2 _nullifiers: Set<Bytes<32>>',
    '1.3 _issuedNonces: Set<Bytes<32>>',
    '1.4 _isInitialized: Boolean',
    '1.5 _name: Opaque<string>',
    '1.6 _symbol: Opaque<string>',
    '1.7 _decimals: Uint<8>',
    '1.8 _isInitialized: Boolean',
    `1.9 _owner: ${ACCOUNT}`,
    '1.10 _allowed: HistoricMerkleTree<32, Bytes<32>>',
    '1.11 _members: Set<Bytes<32>>',
    `1.12 _blocked: Set<${ACCOUNT}>`,
    `1.13 _auditTrails: Map<JubjubPoint, List<${AUDIT_RECORD}>>`,
    `1.14 _deliveries: List<${DELIVERY}>`,
  ],
  'token/presets/ZOwnableNativeShieldedToken': [
    '0 _isInitialized: Boolean',
    '1 _ownerCommitment: Bytes<32>',
    '2 _counter: Counter',
    '3 _instanceSalt: Bytes<32>',
    '4 _domain: Bytes<32>',
    '5 _isInitialized: Boolean',
    '6 _name: Opaque<string>',
    '7 _symbol: Opaque<string>',
    '8 _decimals: Uint<8>',
    '9 _totalMinted: Map<Bytes<32>, Uint<128>>',
    '10 _totalBurned: Map<Bytes<32>, Uint<128>>',
  ],
};

/** The artifact whose ledger is the module's own. */
function artifactOf(module: string): string {
  const name = module.slice(module.lastIndexOf('/') + 1);
  const directory = module.slice(0, module.lastIndexOf('/'));
  return ARTIFACTS[module] ?? `${directory}/test/mocks/Mock${name}`;
}

/** Whether a module has ledger fields, its own or those of its imports. */
function hasLedger(module: string): boolean {
  const source = readFileSync(
    new URL(`${module}.compact`, import.meta.url),
    'utf8',
  );
  if (/^\s*(export )?(sealed )?ledger /m.test(source)) return true;
  const imports = source.matchAll(/^\s*import [^;"]*"([^"]+)"/gm);
  return [...imports].some(([, path]) =>
    hasLedger(posix.join(posix.dirname(module), path as string)),
  );
}

describe('ledger layouts', () => {
  it.each(Object.entries(LAYOUTS))(
    'keeps the layout of %s',
    (module, layout) => {
      expect(layoutOf(artifactOf(module))).toStrictEqual(layout);
    },
  );

  it('records every module with ledger fields, its own or imported', () => {
    const modules = globSync('**/*.compact', { cwd: import.meta.dirname })
      .filter((file) => !/(^|\/)(test|examples)\//.test(file))
      .map((file) => file.replace(/\.compact$/, ''));

    expect(modules.filter(hasLedger).sort()).toStrictEqual(
      Object.keys(LAYOUTS).sort(),
    );
  });
});
