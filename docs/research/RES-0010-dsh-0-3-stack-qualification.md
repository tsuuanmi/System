---
id: RES-0010
status: active
date: 2026-12-19
summary: DSH 0.3.0-rc.4, Cordis 4.2.1 and MCP SDK 2.6.0 resolve together and boot a Host unpatched from one Cordis configuration file; four known DSH faults remain and none needs a patch yet.
related: ["[[docs/decisions/ADR-0001-control-plane-boundaries]]", "[[docs/decisions/ADR-0009-development-phase]]", "[[docs/architecture/system-architecture]]", "[[docs/operations/setup]]"]
---

# DSH 0.3 Stack Qualification

**Recommendation:** Pin DSH 0.3.0-rc.4, Cordis 4.2.1 and MCP SDK 2.6.0, use DSH
as a library of plugins and not as an application, and carry no local patch of
DSH. Four known faults are still in DSH: make a patch when the first thing that
meets its fault is built, and prove the fault on the installed version first.

## Method

[ADR-0001](../decisions/ADR-0001-control-plane-boundaries.md) asks that the stack
versions be qualified together and each patch be reassessed. On 2026-12-19, on one
Linux x86-64 machine with Node 24.22.3 and pnpm 12.30.1, the workspace was installed
and checked, and the Profile of the [host package](../../packages/host/README.md) was
booted in fresh homes, through DSH's launcher and through its boot library. The faults
known in DSH 0.2.2-rc.5 were read in the 0.3.0-rc.4 source; one was also run, as its
row says. The MCP SDK was imported beside Cordis; no server was started.

## Findings

**The versions resolve and boot together, and no patch is needed to boot.** All four
faults remain in DSH:

| Package | Fault, still in 0.3.0-rc.4 | Size of a fix | Patch it when |
| --- | --- | --- | --- |
| `dsh-storage-sqlite` | No `busy_timeout`, an unretried WAL switch and a plain `INSERT` of the units row: a second process on the store can fail with "database is locked". | Small: a pragma, a retry and an upsert. | A second process writes to the store. `system backup` only reads it, also beside a serving Host; whether that read can meet the fault was not tested. |
| `dsh` | Each boot truncates and rewrites the profile's `cordis.yml`; a boot beside it can read it empty. | None needed: System does not boot through the launcher. | Never, unless the launcher returns. |
| `dsh-app-boot` | A patch entry's `config` replaces the row's whole config instead of merging. Run on 2026-12-19: `{ b: 3 }` patched over `{ a: 1, b: 2 }` gave `{ b: 3 }`. | About 45 lines, to be checked against the per-key patch ownership. | An overlay must change part of a row's config. Until then an operator's patch states the row's whole config. |
| `dsh-sandbox-local` | The policy cannot hide a path, pin one read-only, or allow one writable file. | The largest: the bwrap arguments live in `dsh-util-bwrap`. | The `sandbox` row is enabled, in [ADR-0009](../decisions/ADR-0009-development-phase.md). |

**DSH is a library here, not the application.** `boot` of `@deepseek-ai/dsh-app-boot`
starts Cordis on one configuration file, applies patches and reports a row that did not
mount, which is all a Host needs. The launcher depends on the whole DSH application: 676
packages and 833 MB, against 69 packages and 103 MB for the boot library.

## Limits

One machine and one platform; no concurrent processes, no long-running Host, no Work.
0.3.0-rc.4 is a pre-release. Three of the four fault verdicts rest on reading the source.

## Sources

- [DSH 0.3.0-rc.4 release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4)
  and the packages as published to npm on 2026-12-17.
- [`@deepseek-ai/cordis`](https://www.npmjs.com/package/@deepseek-ai/cordis?activeTab=versions) 4.2.1
  and [`@modelcontextprotocol/server`](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/server/CHANGELOG.md#260) 2.6.0.
