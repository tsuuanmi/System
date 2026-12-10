---
description: "The System work mechanism tests in one package: the smoke suite, the shared test stand-ins and the fakes row; for anyone writing or running System tests."
kind: "package-reference"
---

# @system/testing

## Summary

The System work mechanism tests, in one package (ADR-0024 decision 3): the booted-profile smoke suite, the stand-ins
shared by the tests of every package, unit tests of the package itself, and the `fakes` Cordis row (a scripted Worker
and verifier for offline tests). The `fakes` row is the one part that is built (`lib/`); it is **not enabled in the
[System bundle](../bundle/README.md)**. It does not run real Workers or verifiers: `runtime-cli`, `runtime-web` and
`verifiers` own those.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

- [`smoke/`](smoke/README.md): the booted-profile smoke suite, which drives the whole `system` through a real Host
  (`corepack pnpm smoke`, `smoke:full`, `test:web`).
- [`support/`](support/README.md): the stand-ins shared by the tests of every package, imported by relative path.
- [`tests/`](tests): unit tests of the package itself (the smoke sets, the layer gate, `copyRelease`).
- [`src/`](src/README.md): the `fakes` row below, the one part that is built (`lib/`).

### fake-workers (`src/index.ts`)

The `fakes` row: a scripted Worker (`fake-worker`), verifier (`fake-verifier`) and publisher (`fake-publisher`) for
offline tests. The [System bundle](../bundle/README.md) depends on this package only because a DSH profile resolves
plugins from its bundle's dependencies; the row is off unless a test inserts it through its profile patch (`withFakes`
in [`support/fakes.ts`](support/fakes.ts), which also turns the `verifiers` and `effects` rows off).

#### Composition

```yaml
- insert:
    - id: fakes
      name: '@system/testing'
      config:
        workers: [repo.write, develop.implement, research, web.search, tier.standard]
        verifiers: [code.required-checks, research.citation-check]
        effects: [git.publish]   # optional
```

#### Behaviour

The Worker stores one `fake-output@1` Artifact per output slot, with the step's inputs as its inputs. The verifier
accepts `fake-output`, pins a `fake-criteria@1` Artifact, stores one evidence Artifact per verdict, and returns `pass`
unless told otherwise. The fake
publisher accepts `fake-output` and keeps what it published in `$DSH_HOME/system/fake-effects.json`, so reconciliation
works across hosts.

#### Test hooks

Read from the environment:

| Variable | Effect |
|---|---|
| `SYSTEM_FAKE_LOG=<file>` | append `<workId> <stepId> <attemptId>` per Worker call |
| `SYSTEM_FAKE_CRASH_AT=<stepId>` | SIGKILL the process hosting the Worker (`system host`) when that step is dispatched |
| `SYSTEM_FAKE_FAIL=<stepId>` | that step's Worker reports failure |
| `SYSTEM_FAKE_FAIL_KIND=<kind>` | with `SYSTEM_FAKE_FAIL`, the failed attempt carries the failure fields `{ kind }` (`failure@1`) |
| `SYSTEM_FAKE_FAIL_REF=<provider>` | with `SYSTEM_FAKE_FAIL`, only the fake Workers of that Provider (the part of their ref before `/`, config `workerRefs`) fail |
| `SYSTEM_FAKE_SLEEP_AT=<stepId>` | that step's Worker waits until cancelled, then reports `cancelled` with one partial output |
| `SYSTEM_FAKE_HOLD_AT=<stepId>`, `SYSTEM_FAKE_HOLD_FILE=<file>` | that step's Worker waits until the file exists, then succeeds; cancelled meanwhile, it reports `cancelled` as with `SLEEP_AT` |
| `SYSTEM_FAKE_SIGNIN_LOG=<file>` | the fake Workers have a sign-in: `workers.loginWait` stays until `workers.loginWait` with `cancel` ends it; each call appends `wait <ref>` or `cancel <ref>` |
| `SYSTEM_FAKE_LOG_BYTES=<n>` | a Worker that succeeds also stores an Attempt log of `n` bytes (byte `i` is `i % 251`) |
| `SYSTEM_FAKE_VERDICT=<verdict>` | every verdict (`pass`, `fail`, `inconclusive`, `error`) |

Source: [src/index.ts](src/index.ts).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

One package holds every test of the System work mechanism so that the smoke suite, the shared stand-ins and the fakes
share one dependency set ([ADR-0024](../../docs/decisions/ADR-0024-no-system-app.md) decision 3). Its tests load other
packages' sources, so those packages are devDependencies here.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | the `fakes` Cordis row: `fake-worker`, `fake-verifier` and the fake publisher, and the `fake-output@1` and `fake-criteria@1` kinds |
| [`support/`](support/README.md) | stand-ins shared by the tests of every package (fixtures, fake GitHub and quota CLIs, the git-repository builder, `copyRelease`, the layer gate, the `withFakes` profile patch) |
| [`smoke/`](smoke/README.md) | the booted-profile smoke suite |
| [`tests/`](tests/README.md) | unit tests of the package itself |

### Tests

Unit tests of `@system/testing` itself (run by `corepack pnpm test`) are listed in [tests/README.md](tests/README.md). The booted system is covered by the [smoke suite](smoke/README.md).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Smoke suite](smoke/README.md) — the tests that drive `system` through a real Host.
- [Shared stand-ins](support/README.md) — what the tests of every package import.
- [ADR-0024](../../docs/decisions/ADR-0024-no-system-app.md) decision 3 — why the work mechanism tests live in one package.

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; [@system/mcp](../mcp/README.md) owns what a session sees.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Fakes are not a real Worker** — the `fakes` row runs no process, so a lost Attempt of it is gone at once; it
  cannot show real Worker or verifier behaviour.
- **Hooks are test-only** — the `SYSTEM_FAKE_*` variables exist only while the `fakes` row is inserted by a test patch.
