---
id: RES-0010
type: research
status: active
date: 2026-12-19
summary: DSH 0.3.0-rc.4, Cordis 4.2.1 and MCP SDK 2.6.0 resolve together and boot a Host unpatched from one Cordis configuration file; four known DSH faults remain and none needs a patch yet.
related: [ADR-0001, ADR-0009, architecture/system-architecture, operations/setup, governance/documentation]
---

# DSH 0.3 Stack Qualification

**Recommendation:** Pin DSH 0.3.0-rc.4, Cordis 4.2.1 and MCP SDK 2.6.0, use DSH
as a library of plugins and not as an application, and carry no local patch of
DSH for now. A Host boots without one. Four known faults are still in DSH, so
make a patch when the first thing that meets its fault is built, and prove the
fault on the installed version first.

## Question

[ADR-0001](../decisions/ADR-0001-control-plane-boundaries.md) asks that the stack
versions be qualified together and each local patch be reassessed. Do the current
releases install and boot together, and does the workspace need a patch of DSH?

## Method

On 2026-12-19, one Linux x86-64 machine, Node 24.22.3 and pnpm 12.30.1:

1. Installed the workspace from the registry with no dependency install script
   allowed, then ran the Check; measured the install whole and trimmed.
2. Booted the Profile of the [host package](../../packages/host/README.md) in
   fresh homes, first as a bundle through DSH's own launcher and then as one
   Cordis configuration file through DSH's boot library: a first boot, a second
   boot, a boot with an overlay, and a boot on an unsupported Node.
3. Read the 0.3.0-rc.4 source of four packages for the faults known in DSH
   0.2.2-rc.5, and compared the exported types of the packages System imports
   between the two versions. The faults were read in the source; one was also
   run, as its row says.
4. Installed and imported `@modelcontextprotocol/server` 2.6.0 beside Cordis 4.2.1
   in a scratch project. No server was started.

## Findings

**The versions resolve and boot together.** pnpm's supply-chain policy passes.
Every `@deepseek-ai/dsh-*` package is 0.3.0-rc.4, with Cordis 4.2.1, its loader
1.2.1 and schemastery 3.20.1. The DSH rows mount, the `sandbox` row stays
disabled, and the Host exits 0. A row
that cannot mount is reported and the Host exits 1. TypeScript 7.1.2 checks the
workspace, and Node runs the TypeScript sources directly, so there is no build
output to go stale.

**No patch is needed to boot; all four faults remain in DSH.**

| Package | Fault, still in 0.3.0-rc.4 | Size of a fix | Patch it when |
| --- | --- | --- | --- |
| `dsh-storage-sqlite` | No `busy_timeout`, an unretried WAL switch and a plain `INSERT` of the units row: a second process on the store can fail with "database is locked". | Small: a pragma, a retry and an upsert. | A second process opens the store. Callers reaching the Host only through its API never meet it. |
| `dsh` | Each boot truncates and rewrites the profile's `cordis.yml`; a boot beside it can read it empty. | None needed: System does not boot through the launcher, and its Profile file is never rewritten. | Never, unless the launcher returns. |
| `dsh-app-boot` | A patch entry's `config` replaces the row's whole config instead of merging. Run on 2026-12-19: `{ b: 3 }` patched over `{ a: 1, b: 2 }` gave `{ b: 3 }`. | About 45 lines, to be checked against the per-key patch ownership. | An overlay must change part of a row's config. Until then an operator's patch states the row's whole config. |
| `dsh-sandbox-local` | The policy cannot hide a path, pin one read-only, or allow one writable file. | The largest: the bwrap arguments live in `dsh-util-bwrap`. | The `sandbox` row is enabled, last in [ADR-0009](../decisions/ADR-0009-development-phase.md). |

**What code written for DSH 0.2 meets.** Read in the packages, not run:

- Cordis 4.2 removes `ctx.root` (now `ctx[Context.root]`) and the `Service.config`
  and `Service.resolveConfig` symbols; `ctx.emit()` now runs every listener and
  throws one `AggregateError`.
- `ProfileContext.overlays` is now `overlayPaths`, and the patch files are parsed
  by `yaml` instead of `js-yaml`.
- DSH's own base bundle names its Sandbox row `sandbox`, as System's Profile does.
- DSH now ships `@deepseek-ai/dsh-cli-account`, a Host service for a vendor CLI
  and its account. Read it before building Accounts.

**DSH is a library here, not the application.** `boot` of `@deepseek-ai/dsh-app-boot`
starts Cordis and its Loader on one configuration file, resolves a row's package
beside that file, evaluates `!!js dshHomePath(...)` in it, applies a list of
patches, and reports a row that did not mount. That is all a Host needs from
DSH's start-up, so the Profile is `packages/host/cordis.yml` and System installs
neither DSH's launcher nor a profile or bundle.

| Way to boot the same rows | Packages installed | Size | One boot |
| --- | --- | --- | --- |
| DSH's launcher, as published | 676 | 833 MB | about 2 s, and it runs a package manager |
| DSH's launcher, its unused dependencies dropped by a pnpm hook | 78 | 117 MB | about 1 s |
| The boot library on one configuration file | 69 | 103 MB | about 0.1 s in the process, 0.6 s with Node's start |

The launcher package `@deepseek-ai/dsh` depends on the whole DSH application, 98
direct dependencies of which a LibreOffice kit alone is 242 MB, so that DSH's own
profiles can mount it. What is left in the third row is TypeScript (35 MB), and
the dependencies of the plugins themselves: `node-pty` under `subprocess` (24 MB)
and an image library under `attachment-local` (18 MB).

**Other costs seen.**

- DSH declares Node `^24.22.3 || >=26.13.1` for security fixes in a dependency
  (its upgrade guide, v0.2.3-alpha.1). Nothing enforces this at boot: a Host also
  started on Node 22. The workspace fails the install on an older Node.
- Without the launcher there is no `dsh plugin` and no `--dump-config`. A row is
  added by editing the Profile and the manifest beside it.
- DSH's launcher, asked for a profile that does not exist, creates DSH's default
  one, which boots a different composition and writes an anonymous user id.
  System's Profile mounts no such row and no such file appears in its home.

**pnpm supplies what System would otherwise build.** Its catalog holds each
stack version once. Its `permissions` setting can link an agent skill that a
dependency ships into `.agents/skills` and `.claude/skills`; System does not use
it, because DSH's documentation skill comes only inside its agent preset, a
package nothing else here needs. System's own `dsh-doc` skill says where the
installed packages document themselves.

## Limits

One machine and one platform. No concurrent processes, no long-running Host, no
Work. The MCP SDK was imported, not used. The 0.3.0-rc.4 release is a
pre-release. Three of the four fault verdicts rest on reading the source, so each
fault is proven before a patch is made.

## Sources

- [DSH 0.3.0-rc.4 release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4)
  and the packages as published to npm on 2026-12-17; the upgrade guide is
  `docs/upgrade-guide/README.md` inside `@deepseek-ai/dsh`.
- [`@deepseek-ai/cordis`](https://www.npmjs.com/package/@deepseek-ai/cordis?activeTab=versions) 4.2.1
  and [`@modelcontextprotocol/server`](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/server/CHANGELOG.md#260) 2.6.0.
- This repository's `pnpm-lock.yaml`, and the tests in `packages/host/tests`.
