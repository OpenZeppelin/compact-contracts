[![Generic badge](https://img.shields.io/badge/Compact%20Compiler-0.36.0-1abc9c.svg)](https://docs.midnight.network/relnotes/compact/)
[![Contributor Covenant](https://img.shields.io/badge/Contributor%20Covenant-2.1-4baaaa.svg)](CODE_OF_CONDUCT.md)

This project is built on the Midnight Network.

# OpenZeppelin Contracts for Compact

**A library for secure smart contract development** written in Compact for [Midnight](https://midnight.network/).

> ## ⚠️ WARNING! ⚠️
>
> Pre-release versions (`-alpha`, `-rc`) contain experimental, unaudited code.
> Expect rapid iteration.
> **Use at your own risk.**

> ## ⚠️ Witnesses Are Test-Only Material ⚠️
>
> Every TypeScript witness in this repo lives under `contracts/src/<module>/test/witnesses/` or `contracts/test/integration/fixtures/` and exists **solely to drive the Compact circuits during off-chain tests**. They are not part of the published package and are not maintained as a public API.
>
> **Witness implementations are security-critical.** A witness controls the private state a circuit reads from — a buggy or malicious witness can leak secrets, produce invalid proofs, or undermine the guarantees of the contract it pairs with. Consumers of this library **must author and audit their own witnesses** for production use; the ones shipped here are reference test doubles only.
>
> OpenZeppelin does not publish witnesses as a consumable artifact and takes no responsibility for any witness implementation reused outside its test context.

## Learn

### Documentation

Check out the [full documentation site](https://docs.openzeppelin.com/contracts-compact)!

## Usage

Make sure you have [nvm](https://github.com/nvm-sh/nvm) and [yarn](https://yarnpkg.com/getting-started/install) installed on your machine.

Follow Midnight's [Compact Developer Tools installation guide](https://docs.midnight.network/develop/tutorial/building/#midnight-compact-compiler) and confirm that `compact` is in the `PATH` env variable.

```bash
$ compact compile --version

0.36.0 (b5d9e4dfc 2026-11-03)
```

### Installation

Create a directory for your project.

```bash
mkdir my-project
cd my-project
```

Install the package.

```bash
yarn add @openzeppelin/compact-contracts
```

### Write a custom contract using library modules

In the root of `my-project`, create a custom contract using OpenZeppelin Compact modules.
Import the modules through `./node_modules/@openzeppelin/compact-contracts/...`.

```typescript
// MyContract.compact

pragma language_version >= 0.28.0;

import CompactStandardLibrary;

import "./node_modules/@openzeppelin/compact-contracts/access/Ownable"
  prefix Ownable_;
import "./node_modules/@openzeppelin/compact-contracts/crypto/authentication/AuthPrfPseudonym"
  prefix AuthPrfPseudonym_;
import "./node_modules/@openzeppelin/compact-contracts/security/Pausable"
  prefix Pausable_;
import "./node_modules/@openzeppelin/compact-contracts/token/FungibleToken"
  prefix FungibleToken_;

// The salt every caller account on this deployment is derived under.
export sealed ledger _callerSalt: Bytes<32>;

// The caller's secret key: 32 bytes from a CSPRNG, never disclosed.
witness wit_SecretKey(): Bytes<32>;

constructor(
  _name: Opaque<"string">,
  _symbol: Opaque<"string">,
  _decimals: Uint<8>,
  _recipient: Either<Bytes<32>, ContractAddress>,
  _amount: Uint<128>,
  _initOwner: Either<Bytes<32>, ContractAddress>,
  _salt: Bytes<32>,
) {
  _callerSalt = disclose(_salt);
  Ownable_initialize(_initOwner);
  FungibleToken_initialize(_name, _symbol, _decimals);
  FungibleToken__mint(_recipient, _amount);
}

/** IFungibleToken */

export circuit name(): Opaque<"string"> {
  return FungibleToken_name();
}

export circuit symbol(): Opaque<"string"> {
  return FungibleToken_symbol();
}

export circuit decimals(): Uint<8> {
  return FungibleToken_decimals();
}

export circuit totalSupply(): Uint<128> {
  return FungibleToken_totalSupply();
}

export circuit balanceOf(account: Either<Bytes<32>, ContractAddress>): Uint<128> {
  return FungibleToken_balanceOf(account);
}

export circuit allowance(
  owner: Either<Bytes<32>, ContractAddress>,
  spender: Either<Bytes<32>, ContractAddress>
): Uint<128> {
  return FungibleToken_allowance(owner, spender);
}

export circuit transfer(
  to: Either<Bytes<32>, ContractAddress>,
  value: Uint<128>,
): Boolean {
  Pausable_assertNotPaused();
  const caller = AuthPrfPseudonym_authenticate(_callerSalt, wit_SecretKey());
  return FungibleToken_transfer(caller, to, value);
}

export circuit transferFrom(
  fromAddress: Either<Bytes<32>, ContractAddress>,
  to: Either<Bytes<32>, ContractAddress>,
  value: Uint<128>
): Boolean {
  Pausable_assertNotPaused();
  const caller = AuthPrfPseudonym_authenticate(_callerSalt, wit_SecretKey());
  return FungibleToken_transferFrom(caller, fromAddress, to, value);
}

export circuit approve(spender: Either<Bytes<32>, ContractAddress>, value: Uint<128>): Boolean {
  Pausable_assertNotPaused();
  const caller = AuthPrfPseudonym_authenticate(_callerSalt, wit_SecretKey());
  return FungibleToken_approve(caller, spender, value);
}

/** IOwnable */

export circuit owner(): Either<Bytes<32>, ContractAddress> {
  return Ownable_owner();
}

export circuit transferOwnership(newOwner: Either<Bytes<32>, ContractAddress>): [] {
  const caller = AuthPrfPseudonym_authenticate(_callerSalt, wit_SecretKey());
  return Ownable_transferOwnership(caller, newOwner);
}

export circuit renounceOwnership(): [] {
  const caller = AuthPrfPseudonym_authenticate(_callerSalt, wit_SecretKey());
  return Ownable_renounceOwnership(caller);
}

/** IPausable */

export circuit pause(): [] {
  const caller = AuthPrfPseudonym_authenticate(_callerSalt, wit_SecretKey());
  Ownable_assertOnlyOwner(caller);
  Pausable__pause();
}

export circuit unpause(): [] {
  const caller = AuthPrfPseudonym_authenticate(_callerSalt, wit_SecretKey());
  Ownable_assertOnlyOwner(caller);
  Pausable__unpause();
}
```

### Compile the contract

Compile the contract.

```bash
% compact compile MyContract.compact artifacts/MyContract
Compiling 14 circuits:
  circuit "allowance" (k=10, rows=511)
  circuit "approve" (k=13, rows=4246)
  circuit "balanceOf" (k=9, rows=282)
  circuit "decimals" (k=6, rows=45)
  circuit "name" (k=6, rows=45)
  circuit "owner" (k=7, rows=99)
  circuit "pause" (k=13, rows=3982)
  circuit "renounceOwnership" (k=13, rows=3997)
  circuit "symbol" (k=6, rows=45)
  circuit "totalSupply" (k=6, rows=45)
  circuit "transfer" (k=13, rows=4532)
  circuit "transferFrom" (k=13, rows=5006)
  circuit "transferOwnership" (k=13, rows=4205)
  circuit "unpause" (k=13, rows=3980)
Overall progress [====================] 14/14
```

ZKIR v3: compiler 0.36.0 emits ZKIR v3 only, and `--feature-zkir-v3` is gone.
Every `@constraints` annotation in the library is a ZKIR v3 measurement.
Key generation for a circuit that produces Jubjub points without taking a Jubjub
scalar or point as an input still fails upstream; see [Known issues](CHANGELOG.md#known-issues).

`@constraints` on a circuit that takes a `Caller` excludes authentication. A
deployed circuit adds the cost of each `authenticate` call it makes.

## Development

OpenZeppelin Contracts for Compact exists thanks to its contributors.
There are many ways you can participate and help build high quality software,
make sure to check out the [contribution guide](CONTRIBUTING.md) in advance.

> ### Requirements
>
> - [Node.js](https://nodejs.org/)
> - [Yarn](https://yarnpkg.com/getting-started/install)
> - [Compact](https://docs.midnight.network/blog/compact-developer-tools)

### Set up the project

Clone the OpenZeppelin Contracts for Compact library.

```bash
git clone git@github.com:OpenZeppelin/compact-contracts.git
```

`cd` into it and then install dependencies and prepare the environment.

```bash
nvm install && \
yarn && \
yarn compile
```

### Run tests

```bash
yarn test
```

Integration and live suites are described in [TESTING.md](TESTING.md).

### Check/apply Biome formatter

```bash
yarn lint
yarn lint:fix
```

### Advanced

#### Targeted compilation

```bash
yarn compile:access
yarn compile:archive
yarn compile:math
...
```

#### Skip ZK prover/verifier keys

ZK key generation is slow and usually unnecessary during development.

```bash
# Full compilation with skip-zk (use environment variable)
SKIP_ZK=true yarn compile

# Access compilation with skip-zk (this compiles security first as a dependency)
SKIP_ZK=true yarn compile:access
```

#### Clean environment

```bash
# WARNING!
# These are destructive commands
yarn clean
rm -rf .turbo/
```

### Troubleshooting

- **Issues with turbo's cache?** Try cleaning: `yarn clean && rm -rf .turbo/`
- **Node version issues?** Use `nvm use` to switch to the correct version

## Security

For production, use a stable release (no `-alpha` or `-rc` suffix) on the Midnight ledger it targets. Pre-releases are not audited and should not be used in production.

Scopes and audited commits are listed in [audits](./audits/README.md).

Please report any security issues you find to <security@openzeppelin.com>. See [SECURITY.md](SECURITY.md).

### Provenance

Releases are published from GitHub Actions with [npm provenance](https://docs.npmjs.com/generating-provenance-statements) enabled. Each published version carries a signed attestation in the public Sigstore transparency log linking the package to its source commit and build workflow run. View the verified source commit, build, and transparency-log links in the **Provenance** panel on the [npm package page](https://www.npmjs.com/package/@openzeppelin/compact-contracts).
