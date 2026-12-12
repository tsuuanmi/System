---
description: "The `system-doctor` row: the mounted rows, the storage probe, the store walk and the profile check behind `system doctor`."
kind: "package-reference"
---

# @system/doctor

## Summary

The `system-doctor` row ([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)):
provides the `doctor` service that `system doctor` reads. The argv parsing stays in [`@system/cli`](../cli/README.md).
**Injects:** nothing; it reads `loader`, `storage`, `storageDomain`, `work`, `artifacts` and `profileContext` when
asked, so a composition without one still answers and the report names what is missing.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

### Composition

The row has no configuration (a config that is not an object is refused at activation). It is in
[`cordis.patch.yml`](../bundle/cordis.patch.yml):

```yaml
# What `system doctor` reads: the rows of this composition (from the Loader), the storage probe, the store walk, the profile check.
- id: system-doctor
  name: '@system/doctor'
```

### The `doctor` service

- `rows()`: every row of the effective composition from the Loader's entries (profile id, package, whether its plugin
  is active), so a row a profile patch adds is reported without a list in the code. `REQUIRED_ROWS` are the rows System
  cannot run without: one not mounted fails the report closed; every other row is optional.
- `probeStorage()`: a durable write and read back on a key of its own (the SQLite domain `system_doctor`).
- `checkStore()`: the read-only walk of every Work record and Artifact (`system doctor --store`).
- `profileProblem()`: why the profile cannot start this Host (rows to move, ADR-0018).

`runDoctor` and `formatReport` build the report over a `DoctorHost` seam, so [tests](tests) need no host.

### Observable outcomes and failures

The report fails closed when a required row is not mounted or the probe fails. The probe is not run (`not probed:
storage rows are not mounted`) when a `storage*` required row is not mounted; otherwise it reports
`storage services unavailable`, `backend not registered: ...`, or `read back a different record`. `checkStore` throws
when the `work` or `artifacts` service is not available. Whether a Host answers on the socket is reported, never a
failure of the doctor.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | The row (`apply`, `Config`): provides `doctor`; `probeStorage`, `rowsOf` |
| [`src/contract.ts`](src/contract.ts) | What other rows and the app read: the report, its formats and `DoctorService` (ADR-0017); exported as `@system/doctor/contract` |
| [`src/doctor.ts`](src/doctor.ts) | `RowStatus`, `REQUIRED_ROWS`, `REQUIRED_BACKEND`, `runDoctor`, `formatReport` |
| [`src/store-check.ts`](src/store-check.ts) | `checkStore`: reading a Work through its record schema re-folds its state; each Artifact ID its events name must be stored; each stored Artifact is verified |
| [`src/profile-migration.ts`](src/profile-migration.ts) | rt-4 (ADR-0018): `profileMigration` reads a profile's patches and, when one still patches the rows `agents` or `web-worker` or lists a `runtime: web` Account under `runtime-cli`, returns the refusal with the exact rows to write instead (never rewritten); `profileProblem` of the `doctor` service, which `system host` and `system doctor` call. The how-to is in the [runbook](../../docs/operations/accounts-and-workers.md#moving-the-accounts-to-runtime-cli-and-runtime-web). |

### Data model and lifecycle

The storage domain is `system_doctor` (version 1), one table `probe` of `{ at }`. Each probe writes, reads back and
deletes a record under a key of its own (process ID and a UUID), because every `system` command probes the one store
and a shared key let another process's write land between the write and the read.

### Tests

[tests](tests) ([tests README](tests/README.md), which names the smoke tests of the booted profile).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`@system/cli`](../cli/README.md#commands) — the `system doctor [--json] [--store]` row of the command table.
- [`@system/host`](../host/README.md) — the Host process that shares the composition.
- [ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md) — why the row exists.

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; the report is for the operator.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Rows are read from the Loader** — a row outside the Loader's entries (a group or an include only holds its own
  tree) is not listed; each required row the composition lacks altogether is reported as not mounted.
