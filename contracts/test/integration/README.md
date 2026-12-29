# Integration tests

Compose several production modules into one top-level contract and drive it
through the simulator, or through `test-utils/c2c` when one contract calls
another, covering what a per-module unit test cannot.

```sh
yarn test:integration
```
