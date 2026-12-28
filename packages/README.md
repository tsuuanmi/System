---
summary: Which package owns what, what each may import, and what a new package needs
related: ["[[docs/architecture/component-boundaries]]", "[[docs/architecture/built-on]]"]
---
# Packages

Each README says in one page how its package works, what must stay true and where its code is; its
`docs/` has the detail ([the format](../docs/governance/documentation.md#the-readme-of-a-package)).

| Package | Owns | Rows of the Profile |
| --- | --- | --- |
| [`api`](api/README.md) | The client contract: one table of typed operations, their errors and receipts | None |
| [`artifacts`](artifacts/README.md) | Immutable Artifacts: their identity, content and origin | `artifacts` |
| [`cli`](cli/README.md) | The command `system`, made from the table of `api` | None |
| [`evolution`](evolution/README.md) | Carrying one finding through its check and its change to a draft pull request | `evolution`, off by default |
| [`gate`](gate/README.md) | Saying whether a pull request into `dev` meets the merge rule. It merges nothing | None |
| [`git`](git/README.md) | Exact Git identity, snapshots and worktrees | None |
| [`host`](host/README.md) | Starting, serving and stopping a Host, its home, its install and its update | `machines`; it also loads the Profile |
| [`mcp`](mcp/README.md) | The MCP way to a Host, on stdio and over HTTP | `mcp`, which runs the HTTP server beside the Host |
| [`merge`](merge/README.md) | One pass over the ready pull requests: merging what the gate allows | None |
| [`reports`](reports/README.md) | Research results as pull requests in private repositories | None |
| [`research`](research/README.md) | The stored results of research, the findings and insights sorted from them, and the removal of raw text | `research` |
| [`runtime`](runtime/README.md) | Attempts of the CLI Workers: Claude Code, Codex and Antigravity | `claude-code` and `codex`; that of Antigravity is not in the Profile |
| [`schedule`](schedule/README.md) | Declared Schedules and their Questions | `schedule` |
| [`ui`](ui/README.md) | The dashboard, and the button and command that merge what the operator approved | `ui`, which runs the page beside the Host |
| [`verification`](verification/README.md) | The Check, the check of quotations, and the limits of a case | `checks` and `verifiers` |
| [`website`](website/README.md) | Attempts through a website session or the muse-cli command | One for each website; no Worker without an Account |
| [`work`](work/README.md) | Admission, the Work Controller and the Work Ledger | `work` |

The row `sandbox` of the Profile is DSH's own plugin, no package of System. Which rows are on is in
[the Development phase](../docs/architecture/development-phase.md), and what each package reuses in
[What each package is built on](../docs/architecture/built-on.md).

## Layers

A package imports only what the table below allows it: itself and the names in
code in the last column. A package name allows every entry of that package, and a
name with a path only that entry. The general rule of dependency direction is in
[Component Boundaries](../docs/architecture/component-boundaries.md#dependency-direction).

| Layer | Packages | May import |
| --- | --- | --- |
| 0. Contracts and libraries | `api`, `git`, `artifacts` | Nothing of System |
| 1. The authority | `work` | `api`, `git`, `artifacts` |
| 2. Implementations of its ports | `runtime`, `verification`, `website` | `work` for the port they implement; `api`, `git`, `artifacts` |
| 2. Results of research | `research` | `work` for the records; `api`, `git`, `artifacts` |
| 2. Declared submission | `schedule` | `work` for admission and status; `api`, `git`, `artifacts` |
| 2. A finding carried through Workflows | `evolution` | `work` for admission, status and publication; `gate/rule` and `gate/changes` for the merge rule, which load no client; `api`, `git`, `artifacts` |
| 3. The composition root | `host` | `work`, `api`, `git`, `artifacts`; it names the rows of layer 2 and the `ui` and `mcp` rows in the Profile, and loads a row's module to check a changed config, and that of `mcp` to read which devices may submit |
| Clients, outside the Host | `cli`, `reports` | `api`; they reach a Host through its socket |
| A client with a row that runs it beside the Host | `mcp` | `api`; of `ui` only what keeps such a process, `ui/beside`; it reaches a Host through its socket |
| A client that also edits the Schedules | `ui` | `api`; of the Schedules their calendar, `schedule/calendar`, and the check of an entry, `schedule/declaration`; of `work` only what checks a Task, `work/task` and `work/workflows`; it reaches a Host through its socket, or through `mcp` run as a command |
| A client that reads a change | `gate` | `api`, `git` and the GitHub reader, `reports/github` |
| A client that merges what the gate allows | `merge` | the merge command of the dashboard, `ui/approve`; it reaches the Host only through the `gate`, run as a process |

The `ui` package is a client also where the Profile names its row: the row runs the page as a
process of its own and loads no code of the `work` service. When the settings file changes, the Host asks the
row to check its new config, through the row's module as the Profile names it. The same holds for
`mcp`, whose row loads no code of the MCP SDK.

The table covers the code in `src` and `bin`, not tests and their helpers. A
type-only import (`import type`, `export type ... from`) is allowed from any package,
because it loads nothing at run time. A relative import that leaves its package
counts as an import of the package it reaches.

So a new Worker adapter or Check runner changes layer 2 alone, and a new client
route needs nothing but `api`. [`host/tests/layers.test.ts`](host/tests/layers.test.ts)
reads this table and the imports, and fails the Check on an import outside the table
or a package missing from it.

## The end-to-end test

[`host/tests/work.test.ts`](host/tests/work.test.ts) carries a Work through
everything that is real: a `host serve` process in a temporary home, the MCP
server and the command line as clients, the Work Controller on DSH storage, the
Worker adapter, the Check runner, and git. Stand-ins replace `claude` and `codex`, selected by the row's `command`
setting, which do what a line in the Task tells them, and, first on `PATH`, `gh`
and `systemd-analyze`. It needs no account and no network, so
it runs in CI on every pull request: when it passes, the path from a client to a
checked candidate works, across two Accounts when the first is out of quota. The real CLI runs in
[`runtime/tests/real-cli.test.ts`](runtime/tests/real-cli.test.ts), on request.

## Naming and new packages

Each package is one lowercase word, named for the responsibility it owns, not a
provider, platform, wire transport or command spelling. A dedicated adapter may
use its standard name, as `mcp` does. Adapters with the same build and lifecycle
are folders inside a package. A second package needs a real ownership,
dependency, distribution or trust boundary; a plugin is chosen through a supported
port, not inferred from a package name. A new package states what it is built on in
the table above. Each package states its contract as types and, where data crosses a
process or is stored, as a schema that is checked at run time.

## Before a deferred part is added

- **A browser transport for a website Worker:** [optional, not planned](../docs/research/RES-0013-website-workers.md#chatgpt).
  Schedules use website Workers unattended as they are, with a known limit:
  [no scheduled probe](website/docs/run-a-turn.md#limits) of the real site tells when one stops working.
- **A release distributed another way** than [the install](host/docs/update.md), a worktree of the
  repository in the Host home, needs the exact release and a compatible rollback tested first. Rollback switches
  code, never restores or rewrites records.
- **Schedules:** the operator declares them and their Questions after the [independent review](work/docs/review.md) and the
  [report](../docs/operations/read-the-work-report.md) exist, so that
  unattended Work is judged from its record.
- **Effects:** exact-subject Approval enforced; a lost mutation reply and an unknown
  outcome reconciled without a repeated external change.
