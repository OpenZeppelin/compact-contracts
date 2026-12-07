import { configDefaults, defineConfig } from 'vitest/config';

/**
 * One config, one project per test flavour. Select with `--project <name>`:
 *
 *   - `unit`         — dry simulator run of the per-module specs (`src/**`).
 *   - `unit-live`    — the same specs against the local stack (`make env-up`),
 *                      via the live backend registered in `live.setup`. Driven
 *                      by `MIDNIGHT_BACKEND=live` (set by the `test:live` script).
 *   - `integration`  — composed-contract specs (`test/integration/specs`) and fixture helper tests.
 *   - `integration-live` — the same specs against the local stack, through the
 *                      same harness as `unit-live`. Only the blocks a spec marks
 *                      `runIf(isLiveBackend())` run; see `test:live integration`.
 *   - `harness`      — dry unit tests for the live harness itself (`test-utils`).
 *   - `harness-live` — live smoke that the real wallet pool funds + resolves on
 *                      the node, before the expensive contract live specs.
 *   - `scripts`      — dry unit tests for the live orchestrator (`scripts/live`).
 *
 * Only ONE live project may run per vitest invocation: each derives its wallets
 * from `walletSeedsFor(VITEST_POOL_ID)`, so worker 1 of two live projects would
 * resolve to the same genesis deployer. `live.globalSetup` enforces this.
 *
 * Coverage is a root-level concern (applies to whichever project runs with
 * `--coverage`); the `unit` project is the one gated in CI.
 */

const NODE = { globals: true, environment: 'node' as const };
const ARCHIVE_EXCLUDE = [...configDefaults.exclude, 'src/archive/**'];

// `unit-live` additionally drops the `test/witnesses/**` specs: they build a
// fabricated `WitnessContext` and assert on the private-state / `wit_*`
// helpers directly — no simulator, no deploy, no backend surface — so
// `MIDNIGHT_BACKEND=live` changes nothing about them. Running them on the node
// would only burn a worker slot; the dry `unit` project still covers them.
const LIVE_EXCLUDE = [...ARCHIVE_EXCLUDE, 'src/**/test/witnesses/**'];

// Generous timeouts every live project shares (real proofs + on-chain finality
// are slow). Split out from the sequential/parallel knobs below.
const LIVE_TIMEOUTS = {
  testTimeout: 600_000,
  hookTimeout: 300_000,
} as const;

// Fully-sequential live run: no file parallelism, no concurrent tests. Used by
// `harness-live` (a single shared node, no per-worker wallet partition).
const LIVE_SEQUENTIAL = {
  ...LIVE_TIMEOUTS,
  fileParallelism: false,
  sequence: { concurrent: false },
} as const;

// `unit-live` parallelism. Each vitest worker drives a disjoint wallet
// partition (see WalletPool.walletSeedsFor), so up to MIDNIGHT_LIVE_WORKERS
// spec files run concurrently against the shared node. Tests WITHIN a file stay
// sequential (`sequence.concurrent: false`). Bounded by the 3 genesis-funded
// deployer seeds; forced to 1 when MIDNIGHT_WALLET_SEED pins a custom deployer
// (it would collide across workers).
const MAX_LIVE_WORKERS = 3;
const liveWorkers = process.env.MIDNIGHT_WALLET_SEED
  ? 1
  : Math.min(
      MAX_LIVE_WORKERS,
      Math.max(
        1,
        Number(process.env.MIDNIGHT_LIVE_WORKERS ?? MAX_LIVE_WORKERS) || 1,
      ),
    );

// Publish the resolved count as the process-wide fallback. Each live project
// ALSO sets it per-project below (see `liveWorkerCount`), because the two differ:
// a global value would make `integration-live` (one worker) print `w1/3`.
process.env.MIDNIGHT_LIVE_WORKERS = String(liveWorkers);

// Per-project worker total, handed to `live.setup` so its `w<n>/<total>` banner
// matches that project's own `maxWorkers` rather than `unit-live`'s.
const liveWorkerCount = (workers: number) => ({
  MIDNIGHT_LIVE_WORKERS: String(workers),
});

export default defineConfig({
  test: {
    reporters: 'verbose',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      // compactc-generated JS, reported as the `.compact` sources it maps to.
      include: ['artifacts/**/contract/index.js', 'src/**/*.compact'],
      exclude: [
        ...(configDefaults.coverage?.exclude ?? []),
        'src/archive/**',
        // Mocks, simulators and witnesses.
        'src/**/test/**',
      ],
      // Applies `exclude` to the remapped sources too, dropping mock rows.
      excludeAfterRemap: true,
      // Lines, statements and branches are gated per file. Functions are not:
      // each module's own artifact, which no test loads, maps its constructor
      // onto the pragma line. Every glob key is checked on its own, so the
      // general key skips the files that carry an exception.
      thresholds: {
        '!(src/multisig/ShieldedTreasury.compact|src/token/ConfidentialFungibleToken.compact|src/token/MultiToken.compact)':
          {
            perFile: true,
            lines: 95,
            statements: 95,
            branches: 95,
          },
        // The uncovered arm is the compiler-generated `insertCoin` guard.
        'src/multisig/ShieldedTreasury.compact': {
          lines: 95,
          statements: 92,
          branches: 57,
        },
        // The uncovered branches are generated `ledger()` readers, mapped onto
        // the ledger declarations.
        'src/token/ConfidentialFungibleToken.compact': {
          lines: 95,
          statements: 95,
          branches: 76,
        },
        'src/token/MultiToken.compact': {
          lines: 95,
          statements: 95,
          branches: 88,
        },
      },
    },
    projects: [
      {
        test: {
          ...NODE,
          name: 'unit',
          include: ['src/**/*.test.ts'],
          exclude: ARCHIVE_EXCLUDE,
        },
      },
      {
        test: {
          ...NODE,
          ...LIVE_TIMEOUTS,
          name: 'unit-live',
          include: ['src/**/*.test.ts'],
          exclude: LIVE_EXCLUDE,
          // Fail fast (before any wallet build) if the node is dirty or another
          // live run holds the lock. See `live.globalSetup`.
          globalSetup: ['./test-utils/harness/live.globalSetup.ts'],
          setupFiles: ['./test-utils/harness/live.setup.ts'],
          // Run up to `liveWorkers` spec files concurrently (fileParallelism
          // defaults to true). `groupOrder` keeps this project in its own
          // scheduler group: a multi-project run otherwise rejects two projects
          // that share a group but differ in `maxWorkers`.
          maxWorkers: liveWorkers,
          env: liveWorkerCount(liveWorkers),
          sequence: { concurrent: false, groupOrder: 1 },
        },
      },
      {
        test: {
          ...NODE,
          name: 'integration',
          // Fixture witness helpers are tested beside the contracts that declare them.
          include: [
            'test/integration/specs/**/*.spec.ts',
            'test/integration/fixtures/**/*.test.ts',
          ],
        },
      },
      {
        // Same files as `integration`, run with `MIDNIGHT_BACKEND=live` (set by
        // `test:live integration`). That turns on the `isLiveBackend()`-gated
        // blocks and skips the dry functional ones. Today the live-gated blocks
        // are the composed deploy and the delivered-note transaction scan.
        //
        // Reuses `unit-live`'s globalSetup (freshness + run lock) and setup
        // (wallet pool + backend register) verbatim.
        test: {
          ...NODE,
          ...LIVE_TIMEOUTS,
          name: 'integration-live',
          include: ['test/integration/specs/**/*.spec.ts'],
          globalSetup: ['./test-utils/harness/live.globalSetup.ts'],
          setupFiles: ['./test-utils/harness/live.setup.ts'],
          // Only the deployer wallet is in play (the live block is one deploy
          // and a read, no `.as(alias)` impersonation), so no wallet partition is
          // needed. Widen to `unit-live`-style per-worker partitioning once
          // green functional live integration specs exist.
          maxWorkers: 1,
          env: liveWorkerCount(1),
          // Own scheduler group: `unit-live` holds group 1 with a different
          // `maxWorkers`, and a multi-project run rejects two projects that
          // share a group but differ in it.
          sequence: { concurrent: false, groupOrder: 2 },
        },
      },
      {
        test: {
          ...NODE,
          name: 'harness',
          include: ['test-utils/**/*.test.ts'],
        },
      },
      {
        // Same files as `harness`; `MIDNIGHT_BACKEND=live` (set by the
        // `test:harness:live` script) flips the `isLiveBackend()`-gated blocks
        // (e.g. the WalletPool live smoke) on. LIVE timeouts + sequential.
        test: {
          ...NODE,
          ...LIVE_SEQUENTIAL,
          name: 'harness-live',
          include: ['test-utils/**/*.test.ts'],
          globalSetup: ['./test-utils/harness/live.globalSetup.ts'],
        },
      },
      {
        // Dry unit tests for the live-orchestrator services (scripts/live). The
        // scripts tree sits at the repo root, one level above this config's
        // root, hence the `../` include. A per-project `root: '..'` override was
        // tried first and discovered no files under vitest 4.1.10.
        test: {
          ...NODE,
          name: 'scripts',
          include: ['../scripts/**/*.test.ts'],
        },
      },
    ],
  },
});
