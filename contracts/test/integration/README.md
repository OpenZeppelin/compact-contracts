# Integration tests

Compose several production modules into one top-level contract and drive it
through the simulator, covering what a per-module unit test cannot.

A few specs pin compiler or runtime behavior that a module's documentation
relies on, such as what a constructor reads from `kernel.self()`. They use the
same layout and run on the dry backend only.

```sh
yarn test:integration
```
