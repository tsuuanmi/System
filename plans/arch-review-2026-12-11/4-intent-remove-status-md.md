# Intent draft: remove the STATUS.md read path (review issue 3)

Submit with the System MCP: `intent.new` with the text below, then a `plan` Work on it
(`work_submit`, workflow `plan`). The `plan` Worker proposes the Items; the operator agrees before
any is written (packages/workflows/plan.yaml).

**Precondition the operator checks first:** every repository the Host carries Items for
(System and DNA) has `.system/items/` on its integration branch. If DNA still has only
STATUS.md, run `system items migrate` there and commit the files before this Intent.

---

**Outcome.** System reads Items only from `.system/items/*.yaml`. The STATUS.md read path,
its parser and the migration command are deleted, as ADR-0033 decision 7 promised
("STATUS.md is migrated once and read for one more release").

**Why.** itemf-10 shipped on 2026-12-09 and 11 releases have merged into `main` since, so the
N-1 window is long past. The path is still imported in about 15 source files (work, schedule,
bootstrap, host-protocol) and about 37 test files, and it keeps `@system/work` larger than it
needs to be. AGENTS.md: code nothing needs is deleted.

**What goes.** `packages/work/src/status-parse.ts` (its `ITEM_ID` moves to `item.ts`),
`packages/work/src/items-migrate.ts`, `packages/schedule/src/migrate.ts` and the command
`system items migrate`, the N-1 branches in `packages/work/src/gate.ts` and
`packages/bootstrap/src/bootstrap.ts`, `packages/work/bin/check-status.ts` (the `statusmd`
check runs `check-items.ts` alone and is renamed `items`), and the STATUS.md fixtures of the
tests, rewritten as Item files.

**Constraints.**
- A repository with no `.system/items/` gets one clear refusal that names the directory,
  never a silent empty list.
- A stored Work whose Task was taken from a STATUS.md line still replays and still shows in
  `system work show` (stored records stay readable, operator 2026-12-07).
- Split so that each Item is one Worker attempt; test-fixture rewrites can go first, in
  parallel per package, then the deletion.
- `.system/checks.yaml` is a Gate path: the check rename is held for the operator's approve.
