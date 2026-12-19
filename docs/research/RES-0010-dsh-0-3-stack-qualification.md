---
id: RES-0010
type: research
status: active
date: 2026-12-19
summary: DSH 0.3.0-rc.4, Cordis 4.2.1 and MCP SDK 2.6.0 resolve together and boot an empty Host unpatched; each System v1 patch is judged again.
related: [ADR-0001, ADR-0009, architecture/system-architecture, operations/setup, governance/documentation]
---

# DSH 0.3 Stack Qualification

**Recommendation:** Pin DSH 0.3.0-rc.4, Cordis 4.2.1 and MCP SDK 2.6.0 and carry
none of System v1's four DSH patches for now. An empty Host boots without them.
Every fault they fixed is still in DSH, so remake a patch when the first thing
that meets its fault is built, and prove the fault on the new code first.

## Question

[ADR-0001](../decisions/ADR-0001-control-plane-boundaries.md) asks that the stack
versions be qualified together and each local patch be reassessed. Do the current
releases install and boot together, and which v1 patches does the new workspace
need?

## Method

On 2026-12-19, one Linux x86-64 machine, Node 24.22.3 and pnpm 12.30.1:

1. Installed the workspace from the registry with no dependency install script
   allowed, then ran the Check; measured the install whole and trimmed.
2. Booted the Profile of the [host package](../../packages/host/README.md)
   through DSH's own launcher in fresh homes: a first boot, a second boot, a boot
   with an overlay, and a boot on an unsupported Node.
3. Read each v1 patch (`patches/` of `tsuuanmi/system-version-1` at `c6276472`)
   against the 0.3.0-rc.4 package source, and compared the exported types of the
   packages v1 imported with their 0.2.2-rc.5 copies. The faults were read in the
   source; none was reproduced.
4. Installed and imported `@modelcontextprotocol/server` 2.6.0 beside Cordis 4.2.1
   in a scratch project. No server was started.

## Findings

**The versions resolve and boot together.** pnpm's supply-chain policy passes.
Every `@deepseek-ai/dsh-*` package is 0.3.0-rc.4, with Cordis 4.2.1, its loader
1.2.1 and schemastery 3.20.1. The six DSH rows and the `host` row mount, the
`sandbox` row stays disabled, and the Host exits 0, in about one second. A row
that cannot mount is reported and the Host exits 1. TypeScript 7.1.2 checks the
workspace, and Node runs the TypeScript sources directly, so there is no build
output to go stale.

**None of v1's patches is needed to boot; all four faults remain.**

| v1 patch | Fault, still in 0.3.0-rc.4 | Applies as written | Remake when |
| --- | --- | --- | --- |
| `dsh-storage-sqlite` | No `busy_timeout`, an unretried WAL switch and a plain `INSERT` of the units row: a second process on the store can fail with "database is locked". | Yes | A second process opens the store. Callers reaching the Host only through its API would never meet it. |
| `dsh` | Each boot truncates and rewrites the profile's `cordis.yml`; a boot beside it can read it empty. | No: the file was renamed and its context changed. About 15 lines. | Two boots of one profile can overlap. |
| `dsh-app-boot` | A patch entry's `config` replaces the row's whole config instead of merging. | No. About 45 lines, to be checked against the new per-key patch ownership. | An overlay must change part of a row's config, as v1's Account lists did. |
| `dsh-sandbox-local` | The policy cannot hide a path, pin one read-only, or allow one writable file. | No: the bwrap arguments moved to a new package, `dsh-util-bwrap`. The largest remake. | The `sandbox` row is enabled, last in [ADR-0009](../decisions/ADR-0009-development-phase.md). |

**What a port from v1 will meet.** Read in the packages, not run:

- Cordis 4.2 removes `ctx.root` (now `ctx[Context.root]`) and the `Service.config`
  and `Service.resolveConfig` symbols; `ctx.emit()` now runs every listener and
  throws one `AggregateError`.
- `ProfileContext.overlays` is now `overlayPaths`, and the patch files are parsed
  by `yaml` instead of `js-yaml`.
- DSH's own base bundle names its Sandbox row `sandbox`, as System's Profile does.
- DSH now ships `@deepseek-ai/dsh-cli-account`, a Host service for a vendor CLI
  and its account. Read it before porting v1's Accounts.

**Costs seen.**

- The launcher package `@deepseek-ai/dsh` depends on the whole DSH application,
  98 direct dependencies, so that DSH's own profiles can mount it: 676 packages
  and 833 MB installed, of which a LibreOffice kit alone is 242 MB. The launcher's
  own code imports nine of them. A pnpm hook (`.pnpmfile.cjs`) keeps what a boot
  needs and drops the rest: 78 packages and 117 MB, and the same boot. The boot tests fail
  if the list ever drops a package that is needed.
- DSH declares Node `^24.22.3 || >=26.13.1` for security fixes in a dependency
  (its upgrade guide, v0.2.3-alpha.1). Nothing enforces this at boot: the empty
  Host also started on Node 22. The workspace fails the install on an older Node.
- `dsh plugin install` only links the bundle into the profile, and it runs
  whichever `pnpm` is first on `PATH`. The launcher makes that link itself, so a
  boot needs no package manager and takes about one second instead of two. The
  trimmed install has no `dsh plugin`; it returns with the plugin manager when an
  operator first needs to add a plugin to the profile.
- Asked for a profile that does not exist, `dsh plugin` creates DSH's default
  one, which then boots a different composition and writes an anonymous user id.
  System's own Profile mounts no such row and no such file appears in its home.

**pnpm supplies two things System would otherwise build.** Its `permissions`
setting links an approved agent skill of a dependency into `.agents/skills` and
`.claude/skills`, which is how DSH's documentation skill reaches every agent
tool. Its catalog holds each stack version once.

## Limits

One machine and one platform. No concurrent processes, no long-running Host, no
Work. The MCP SDK was imported, not used. The 0.3.0-rc.4 release is a
pre-release. The patch verdicts rest on reading the source, so each fault is
proven again before its patch is remade.

## Sources

- [DSH 0.3.0-rc.4 release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4)
  and the packages as published to npm on 2026-12-17; the upgrade guide is
  `docs/upgrade-guide/README.md` inside `@deepseek-ai/dsh`.
- [`@deepseek-ai/cordis`](https://www.npmjs.com/package/@deepseek-ai/cordis?activeTab=versions) 4.2.1
  and [`@modelcontextprotocol/server`](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/server/CHANGELOG.md#260) 2.6.0.
- This repository's `pnpm-lock.yaml`, and the tests in `packages/host/tests`.
