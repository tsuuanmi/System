---
description: "`system bootstrap check|plan`: whether a repository is ready for System, read from git alone; read it to run or change those two commands."
kind: "package-reference"
---

# @system/bootstrap

## Summary

`system bootstrap check|plan` (commands in the [cli README](../cli/README.md#commands)): whether a repository is ready
for System, read from git alone. A library with no Cordis entry: `@system/cli`'s thin client calls `bootstrapMain`. It
needs no Host and writes nothing to the repository: a human commits the draft it prints.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The importer is `@system/cli` (`lib/client.js` runs `bootstrapMain(args, out)`; `bootstrap` is imported only when
`system bootstrap` runs). The package has no row in [`cordis.patch.yml`](../bundle/cordis.patch.yml).

### Commands

- `system bootstrap check [--repo path]` (`bootstrapCheck`, `formatBootstrap`; `--repo` defaults to `.`): one line per
  item, `<item>: ok` or `<item>: fail: <reason>`; exit 1 if any item fails. It writes nothing to the working tree.
  The items, in order:
  - `origin`: the repository's remote (`origin`, or the `remote` of `.system/repository.yaml`) exists, on any git host (ADR-0043);
  - `dev`: the integration branch exists, as `origin/dev` or else `dev` (read as `status` reads);
  - `checks`: `.system/checks.yaml` on it passes the checks schema (`parseChecksFile`);
  - `guard`: some check has no `paths`, or one beyond `*.md` and `docs/**`, else a code change would pass with no
    check run;
  - `status`: each Item file of `.system/items/` on it passes the Item schema and is named by its ID; a
    `.system/items/` with no Item (only a tracked `.gitkeep`) passes whatever `STATUS.md` holds; without the
    directory at the tip the item fails with one problem naming it (`STATUS.md` is never read);
  - `docs`: when the branch has `scripts/docs.py` (or, N-1, `tools/docs.py`), its `check` runs in a temporary
    worktree of that branch; a repository with neither passes.
- `system bootstrap plan [--repo path]` (`bootstrapPlan`): prints, as four sections, the file plan of
  `scripts/bootstrap_docs.py --plan` of the running release, the `check` lines, a draft `.system/checks.yaml` and the
  commands the human runs (create `dev` from `main`, commit the checks file and the Item files on `dev`, push, `check`).
  It writes no file and creates no branch or commit.

### Observable outcomes and failures

A draft is absent when no step could be translated or the draft fails the checks schema; `note` says why. A plain step
that only installs or sets up a tool (`cargo install`, `npm ci`, `rustup target add`, ...) is listed as
`setup, not a check: <workflow>/<job>/<step>: <command>`. Any other step that is not a plain `run:` is listed as
`not translated: <workflow>/<job>/<step>: <why>`: a job with a matrix or services, a `uses:` step, a step with
secrets, a `${{ }}` expression, or `if`, `env`, `working-directory` or `shell`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`src/bootstrap.ts`](src/bootstrap.ts) | `bootstrapCheck` (Item bs-2): the checks over a repository's git; `formatBootstrap`; `bootstrapMain`, the commander program of `bootstrap check` and `bootstrap plan`. The one thing it runs is the repository's `docs.py check` in a temporary worktree of `dev` |
| [`src/bootstrap-plan.ts`](src/bootstrap-plan.ts) | `bootstrapPlan` (Item bs-3): reuses `bootstrapCheck` and `scripts/bootstrap_docs.py --plan` of the running release; runs nothing else of the target |
| [`src/draft-checks.ts`](src/draft-checks.ts) | `draftChecks`: a draft `.system/checks.yaml` from GitHub Actions workflows; only a plain `run:` step is translated |
| [`src/index.ts`](src/index.ts) | Re-exports `bootstrap.ts` only; `bootstrap-plan.ts` is loaded when `plan` runs |

### Tests

Tests: [tests](tests) ([tests README](tests/README.md)). The commands through a real Host are the smoke tests
`packages/testing/smoke/bootstrap-check.test.ts` and `bootstrap-plan-cmd.test.ts`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [`@system/cli`](../cli/README.md#commands) — the command table.
- [`@system/mcp`](../mcp/README.md) — its instructions tell a session how to bootstrap a new repository.
- [PLAN.md](../../PLAN.md) — the BS milestone: bootstrap is read-only first, the first checks file is a draft a human
  commits.

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; [`@system/mcp`](../mcp/README.md)'s instructions tell a session to run `system bootstrap plan` and `check`.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **No `apply`** — bootstrap is read-only; `apply` waits (PLAN.md).
- **`tools/docs.py` fallback** — the docs check looks for `scripts/docs.py` and, N-1, `tools/docs.py`; the comment in
  `bootstrap.ts` says when to remove the fallback.
