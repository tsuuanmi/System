# Packages

System's source packages, one pnpm workspace member each. Packages are split
only when lifecycle or configuration demands it (package guidance of the [MVP-0 plan](https://github.com/tsuuanmi/System/blob/709942819e56c57452bf72c2db019c845fca1d74/PLAN.md), historical).

- [bundle](bundle/README.md) — `@system/bundle`, the only bundle of the
  `system` DSH profile: the explicit Cordis tree.
- [artifacts](artifacts/README.md) — `@system/artifacts`, the `artifacts` row:
  immutable content-addressed Artifacts.
- [work](work/README.md) — `@system/work`, the `work` row: Work records, the
  Workflow compiler and the Work Controller.
- [git](git/README.md) — `@system/git`, a library: the safe `git` call, detached
  worktrees and exact capture of a worktree; no Cordis entry.
- [host](host/README.md) — `@system/host`, the Host's transport: JSON-RPC
  over a Unix socket, the version handshake and the caller.
- [fake-workers](fake-workers/README.md) — `@system/fake-workers`, a scripted Worker and verifier,
  test-only and not in the shipped bundle.
- [test-support](test-support/README.md) — `@system/test-support`, the
  helpers and stand-ins shared by the tests; never shipped.
- [web-driver](web-driver/README.md) — `@system/web-driver`, System 1's ChatGPT
  web driver, its UI map and its UI engine, ported whole; the page logic of the
  `web` Runtime (used by runtime-web).
- [runtime-cli](runtime-cli/README.md) — `@system/runtime-cli`, the `runtime-cli` row: Claude Code,
  Codex and Antigravity accounts as Workers.
- [runtime-web](runtime-web/README.md) — `@system/runtime-web`, the optional,
  off-by-default `runtime-web` row: the `web` Runtime (browser, sign-in and
  remote viewer) and the browser dependencies, depended on by nothing in the core.
- [verifiers](verifiers/README.md) — `@system/verifiers`, the `verifiers` row:
  `code.required-checks` and `research.citation-check`.
- [effects](effects/README.md) — `@system/effects`, the `effects` row:
  `git.publish`, push and one pull request, merged only into the `mergeInto` allowlist.
- [bootstrap](bootstrap/README.md) — `@system/bootstrap`, a library: `system bootstrap check|plan`.
- [cli](cli/README.md) — `@system/cli`, a library: the thin client of the Host, the `system` commands over its socket (no DSH boot).
- [schedule](schedule/README.md) — `@system/schedule`, a library: `system items carry` and Schedule files, the deterministic caller of ADR-0020.
- [mcp-server](mcp-server/README.md) — `@system/mcp-server`, a library: `system mcp`, the stdio MCP server (a client of the Host) and its front.
- [app](app/README.md) — `@system/app`, the smoke tests of `system` (they drive it through a real Host) and the command table; deleted in release B of ADR-0024 (the `system` entry and the `system-app` row are in [cli](cli/README.md)).
- [install](install/README.md) — `@system/install`, a library plus scripts: `bin/service.mjs` and
  `bin/update.mjs` of the `system` wrapper (the unit text, the Node choice, `system update`), the
  `system release prepare` report and the pending install check; no Cordis entry.
- [workflows](workflows/README.md) — `@system/workflows`, the bundled Workflows
  (data only, no code).
- [doctor](doctor/README.md) — `@system/doctor`, the `system-doctor` row: the rows of the composition (from the Loader), the storage probe, the store walk and the profile check behind `system doctor`.
- [host-process](host-process/README.md) — `@system/host-process`, the `system-host` row: the Host process behind `system host` (the lock, the operation table on its sockets, signals, the upgrade exit); its `credentials.*` operations are served only while `credentials` is mounted.

## Build

`corepack pnpm build` is one `tsc -b packages/*/tsconfig.build.json`
(TypeScript build mode): each package compiles `src/` to `lib/` after the
packages its `tsconfig.build.json` lists in `references`, the `@system/*`
packages its `src` imports. Every package but `app`, `mcp-server` and
`schedule` is `composite` (it emits `.d.ts`; a referenced package must be).
A package that imports a new `@system/*` package adds it to `references`;
without it a build from a clean tree may compile the importer first and fail.
`tsc -b` keeps its incremental state in the git-ignored
`packages/*/tsconfig.build.tsbuildinfo`, so a rebuild compiles only what
changed.
