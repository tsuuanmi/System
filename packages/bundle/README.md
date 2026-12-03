---
description: "The only bundle of the system DSH profile: the Cordis rows System mounts and why; for operators changing or disabling a row and maintainers adding one."
kind: "package-reference"
---

# @system/bundle

## Summary

The only bundle of the `system` DSH profile. It has no `src/`: [cordis.patch.yml](cordis.patch.yml) inserts the complete
Cordis tree. It does **not** layer over `dsh-base`, so no agent loop, model adapter, web server or telemetry row is
mounted. It owns the composition, not the behaviour of any row: each row's package owns that. Governing documents:
[ADR-0001](../../docs/decisions/ADR-0001-control-plane-on-dsh.md) point 3,
[ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) and the
[control-plane architecture](../../docs/architecture/control-plane.md).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The profile lists only this bundle. The `system` CLI boots it as a DSH profile; an operator changes it through the
profile's own patch, `$DSH_HOME/profiles/system/cordis.patch.yml`.

### Composition

Each row is mounted because a System contract needs it; adding a row adds a line here and to `EXPECTED_ROWS` in the
[smoke test](../testing/smoke/smoke.test.ts). `system doctor` reads the mounted rows from the Loader, so it needs no
line.

| Row | Package | Service | Required | Why |
|---|---|---|---|---|
| `storage` | `@deepseek-ai/dsh-storage` | `storage` | yes | storage hub |
| `storage-sqlite` | `@deepseek-ai/dsh-storage-sqlite` | `storage.backend.sqlite` | yes | SQLite file `$DSH_HOME/system/state.sqlite`, WAL journal |
| `storage-domain` | `@deepseek-ai/dsh-storage-domain` | `storageDomain` | yes | Work and Artifact records (ADR-0004 decision 9), default backend `sqlite` |
| `attachment-local` | `@deepseek-ai/dsh-attachment-local` | `attachments` | yes | content-addressed Artifact bytes |
| `artifacts` | `@system/artifacts` | `artifacts` | yes | immutable Artifacts over `storageDomain` and `attachments` (ADR-0003) |
| `work` | `@system/work` | `work`, `capabilities` | yes | Work records, the capability registry and the controller (ADR-0002, ADR-0004) |
| `subprocess` | `@deepseek-ai/dsh-subprocess-local` | `subprocess` | yes | Worker and verifier processes (from M3) |
| `sandbox-local` | `@deepseek-ai/dsh-sandbox-local` | `sandbox` | no | DSH's Sandbox, with System's local patch ([patches](../../patches/README.md)): confines Worker and check processes to a policy |
| `verifiers` | `@system/verifiers` | `verifiers` | no | `code.required-checks`, `research.citation-check` (ADR-0003, ADR-0004) |
| `effects` | `@system/effects` | `effects` | no | `git.publish` to GitHub (ADR-0004 decision 10): push, a pull request, and a merge only into `mergeInto` (`dev`, ADR-0008); token `GITHUB_TOKEN` |
| `runtime-cli` | `@system/runtime-cli` | `runtime-cli` | no | Claude Code and Codex Accounts as Workers, their own `config.accounts` (ADR-0004, ADR-0005); accounts without a CLI or credential are skipped; Brainstorm roles are account capabilities |
| `runtime-web` | `@system/runtime-web` | — | no, **off** | the `web` Runtime and its own Accounts (`config.accounts`); enable with `disabled: false` ([runbook](../../docs/operations/accounts-and-workers.md#the-web-account)); off, there are no web Accounts and nothing of the browser is loaded |
| `credentials` | `@deepseek-ai/dsh-credentials-local` | `credentials` | no | Worker tokens (`system credentials`, ADR-0005); may be disabled when no real Worker runs |
| `system-doctor` | `@system/doctor` | `doctor` | no | what `system doctor` reads: the rows of this composition from the Loader, the storage probe, the store walk (`--store`) and the profile check |
| `system-host` | `@system/host` | `hostProcess` | no | the Host `system host` runs: the lock, the operation table on its sockets, signals and the upgrade exit; its `credentials.*` operations are served only while `credentials` is mounted |
| `system-app` | `@system/cli/row` | — | no | the CLI (`doctor` and `host`; the `./row` entry of `@system/cli`) |

The test-only `fakes` plugin (`@system/testing`, which the bundle depends on because a DSH profile resolves plugins
only from its bundle's dependencies) is not a row: a test inserts it through its own profile patch, `withFakes` in
[`packages/testing/support/fakes.ts`](../testing/support/fakes.ts).

A profile that still patches the old row ids `agents` or `web-worker` is refused at start
([how to move](../../docs/operations/accounts-and-workers.md#moving-the-accounts-to-runtime-cli-and-runtime-web)).

### Changing a row's config

An entry of the profile's own patch with `config` merges into this bundle's config of that row instead of replacing it,
accounts by `ref`
([runbook](../../docs/operations/accounts-and-workers.md#changing-the-profiles-config)).

### Disabling a row

Rows are disabled in the profile's own patch, `$DSH_HOME/profiles/system/cordis.patch.yml`, never by deleting the
package:

```yaml
- id: credentials
  disabled: true
```

`system doctor` then reports the row as `disabled`. Disabling a required row (the seven storage, artifact, work and
subprocess rows, `REQUIRED_ROWS` in [`doctor.ts`](../doctor/src/doctor.ts)) makes `system doctor` fail with the row
named (exit 1). Toggling a row while Work is in flight is MVP-1.

### Web canary units

[`system-web-canary.service`](system-web-canary.service) and [`.timer`](system-web-canary.timer) are templates
(`@NODE@`, `@REPO@`, `@PATH@`) for a systemd user timer that runs
[`packages/runtime-web/bin/web-canary`](../../packages/runtime-web/bin/web-canary) every six hours, with a random delay
and a catch-up after downtime. They are not part of the profile and `system init` does not install them; the
[runbook](../../docs/operations/accounts-and-workers.md#the-web-canary) says how.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

Install scripts of DSH dependencies are denied in [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml) (`allowBuilds`).

### Source map

| File | Role |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | the `insert` of every row above, with their config; named by `dsh.bundle.patch` in [`package.json`](package.json) |
| [`package.json`](package.json) | the dependencies a DSH profile resolves plugins from (every row's package, and `@system/testing` for tests) and `engines.dsh` |
| [`system-web-canary.service`](system-web-canary.service) | systemd user service template for the web canary |
| [`system-web-canary.timer`](system-web-canary.timer) | systemd user timer template, every six hours |
| [`tests/`](tests/README.md) | the tests below |

### Pins

DSH's SQLite backend is patched to wait up to 60 s for another process's write lock
([patches](../../patches/README.md)): `system doctor` boots its own host beside the Host on the same store.

All DSH packages are `0.2.2-rc.5`; `engines.dsh` pins the runtime.

### Durability

DSH's SQLite backend sets `journal_mode` (WAL) but not `synchronous`. The effective level on a booted profile's
`state.sqlite` is FULL (2), the default of the bundled SQLite (`DEFAULT_WAL_SYNCHRONOUS=2`);
`packages/testing/smoke/work.test.ts` reads it from that file.

### Tests

Unit tests are listed in [tests/README.md](tests/README.md). The booted composition is exercised by the [smoke tests](../testing/smoke/README.md).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ADR-0001](../../docs/decisions/ADR-0001-control-plane-on-dsh.md) — the control plane on DSH, why no `dsh-base`.
- [ADR-0004](../../docs/decisions/ADR-0004-mvp-0-operating-decisions.md) — MVP-0 operating decisions behind the rows.
- [Control-plane architecture](../../docs/architecture/control-plane.md) — the rows of `cordis.patch.yml` in context.
- [Accounts and Workers runbook](../../docs/operations/accounts-and-workers.md) — web Account, config changes, the web
  canary, moving to `runtime-cli` and `runtime-web`.
- [Patches](../../patches/README.md) — System's local patches to DSH packages (SQLite lock wait, Sandbox).
- [Testing](../testing/README.md) — the `fakes` plugin and the smoke suite that checks `EXPECTED_ROWS`.

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; [@system/mcp](../mcp/README.md) owns what a session sees.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Unmet OpenTelemetry peers** — pnpm reports unmet `@opentelemetry/api` peer ranges inside DSH's own dependencies;
  System code does not use OpenTelemetry.
- **Toggling rows with Work in flight** — disabling or enabling a row while Work is in flight is MVP-1.
