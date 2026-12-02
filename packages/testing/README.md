# @system/testing

The System work mechanism tests, in one package (ADR-0024 decision 3):

- [`smoke/`](smoke/README.md): the booted-profile smoke suite, which drives the whole `system` through a real Host
  (`corepack pnpm smoke`, `smoke:full`, `test:web`).
- [`support/`](support/README.md): the stand-ins shared by the tests of every package, imported by relative path.
- [`tests/`](tests): unit tests of the package itself (the smoke sets, the layer gate, `copyRelease`).
- [`src/`](src/README.md): the `fakes` row below, the one part that is built (`lib/`).

## fake-workers (`src/index.ts`)

The `fakes` row: a scripted Worker (`fake-worker`) and verifier
(`fake-verifier`) for offline tests. It is **not enabled in the
[System bundle](../bundle/README.md)**, which depends on this package only because a DSH profile resolves plugins
from its bundle's dependencies; a test inserts the row through its profile patch (`withFakes` in `packages/testing/support/fakes.ts`):

```yaml
- insert:
    - id: fakes
      name: '@system/testing'
      config:
        workers: [repo.write, develop.implement, research, web.search, tier.standard]
        verifiers: [code.required-checks, research.citation-check]
```

The Worker stores one `fake-output@1` Artifact per output slot, with the
step's inputs as its inputs. The verifier accepts `fake-output`, pins a
`fake-criteria@1` Artifact, stores one evidence Artifact per verdict, and
returns `pass` unless told otherwise. Turn the `verifiers` row off beside it:
both offer the same verifier capabilities. The fake publisher (`effects:
[git.publish]`) accepts `fake-output` and keeps what it published in
`$DSH_HOME/system/fake-effects.json`, so reconciliation works across hosts;
turn the `effects` row off beside it too.

Test hooks, read from the environment:

| Variable | Effect |
|---|---|
| `SYSTEM_FAKE_LOG=<file>` | append `<workId> <stepId> <attemptId>` per Worker call |
| `SYSTEM_FAKE_CRASH_AT=<stepId>` | SIGKILL the process hosting the Worker (`system host`) when that step is dispatched |
| `SYSTEM_FAKE_FAIL=<stepId>` | that step's Worker reports failure |
| `SYSTEM_FAKE_SLEEP_AT=<stepId>` | that step's Worker waits until cancelled, then reports `cancelled` with one partial output |
| `SYSTEM_FAKE_HOLD_AT=<stepId>`, `SYSTEM_FAKE_HOLD_FILE=<file>` | that step's Worker waits until the file exists, then succeeds; cancelled meanwhile, it reports `cancelled` as with `SLEEP_AT` |
| `SYSTEM_FAKE_LOG_BYTES=<n>` | a Worker that succeeds also stores an Attempt log of `n` bytes (byte `i` is `i % 251`) |
| `SYSTEM_FAKE_VERDICT=<verdict>` | every verdict (`pass`, `fail`, `inconclusive`, `error`) |

Source: [src/index.ts](src/index.ts).

It stays in the `dependencies` of `@system/bundle` (rm-2 tried a devDependency): a DSH profile resolves a plugin only from its bundle's dependencies, so a test profile could not mount it otherwise. The row is off unless a test's patch inserts it.
