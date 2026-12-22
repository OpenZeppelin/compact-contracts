# Engineering Guidelines

## Testing

Code must be thoroughly tested with quality unit tests.

We defer to the [Moloch Testing Guide](https://github.com/MolochVentures/moloch/tree/master/test#readme) for specific recommendations, though not all of it is relevant here. Note the introduction:

> Tests should be written, not only to verify correctness of the target code, but to be comprehensively reviewed by other programmers. Therefore, for mission critical Compact code, the quality of the tests is just as important (if not more so) than the code itself, and should be written to the highest standards of clarity and elegance.

Every addition or change to the code must come with relevant and comprehensive tests.

A unit mock wraps its module one to one: one mock circuit per module circuit, with the same parameters. A circuit that takes a `Caller` receives it as an argument, so the mock declares no authenticator. A contract that composes a module with an authenticator belongs under `contracts/test/integration`.

Refactors should avoid simultaneous changes to tests.

Flaky tests are not acceptable.

The test suite should run automatically for every change in the repository, and in pull requests tests must pass before merging.

In some cases unit tests may be insufficient and complementary techniques should be used:

1. Property-based tests (aka. fuzzing) for math-heavy code.
2. Formal verification for state machines.

## Code style

TypeScript code should be written in a consistent format enforced by the project's chosen formatting tool, [biomejs](https://biomejs.dev/).

### Order inside a math module

Declare the contents of a module under `contracts/src/math` in this order:

1. Types: structs and re-exports.
2. Constants, public or private: `MAX`, `FIELD_MODULUS`.
3. Comparisons: `lt`, `lte`, `gt`, `gte`, `min`, `max`.
4. Arithmetic: `add`, `sub`, `mul`, `divRem`, `div`, `rem`, `pow`, `sqrt`.
5. Bit operations: `shr`, `exp2`.
6. Conversions: `into`, `to...` and `from...`.

Place a `verify...` circuit right after the circuit whose result it checks.
Place a private helper right after the first circuit that calls it.
List the "Supported Operations" of the module doc in the same order.

## Hashing and domain tags

Hash preimages are fixed-width:
a struct hashes identically to a `Vector` of the same field types,
so the struct type is not a separator.
Separate hash domains with a fixed tag,
`pad(32, "<Module>:<purpose>")`, named after the module that owns the derivation.

Put the tag first.
In a new hashed structure, the domain tag is the first word of the preimage,
so preimages of the same shape always carry their tag in the same position.

Keep existing orders until further notice.
Moving a tag in an existing derivation changes every value derived from it and is treated as a breaking change.

## Documentation

The online version of the Compact contracts documentation is maintained at [OpenZeppelin/docs](https://github.com/OpenZeppelin/docs).
It should mirror all documentation embedded within the contracts themselves with additional context and usage examples if applicable.
Pull requests in [OpenZeppelin/docs](https://github.com/OpenZeppelin/docs) should be linked to the corresponding pull request in this repo.

For contributors, project guidelines and processes must be documented publicly.

For users, features must be abundantly documented. Documentation should include answers to common questions, solutions to common problems, and recommendations for critical decisions that the user may face.

Method documentation must list all requirements necessary for the method to execute without error.

Comments do not restate a count or a position that the code beside them states:
how many ledger slots a module adds, a slot's index, how fields nest.
The declaration or the assertion carries the number, and the comment goes stale on the next added field.
Measured values such as `@constraints` rows are not covered: no code states them.

## Peer review

All changes must be submitted through pull requests and go through peer code review.

The review must be approached by the reviewer in a similar way as if it was an audit of the code in question (but importantly it is not a substitute for and should not be considered an audit).

Reviewers should enforce code and project guidelines.

Small external contributions and documentation changes must be reviewed by a at least a single maintainer. Large PRs and critical code changes must be reviewed by multiple maintainers.

## Automation

Automation should be used as much as possible to reduce the possibility of human error and forgetfulness.

Automations that make use of sensitive credentials must use secure secret management, and must be strengthened against attacks such as [those on GitHub Actions workflows](https://github.com/nikitastupin/pwnhub).

Some other examples of automation are:

- Looking for common security vulnerabilities or errors in our code (eg. reentrancy analysis).
- Keeping dependencies up to date and monitoring for vulnerable dependencies.

## Pull requests

Pull requests are squash-merged to keep the `main` branch history clean. The title of the pull request becomes the commit message, so it must follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/): `type(scope): summary`, e.g. `fix(token): reject zero-amount transfers`.

1. Keep the summary short and imperative: "add feature X" and not "adds feature X" or "added feature X".
2. Do not end with a period.
3. Use the scope to name the module or area the change touches.

Work in progress pull requests should be submitted as Drafts and should not be prefixed with "WIP:".

Branch names don't matter. Commits within a pull request must be signed and follow the same Conventional Commits format; see [`CONTRIBUTING.md`](CONTRIBUTING.md#commit-and-pr-conventions).
