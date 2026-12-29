---
summary: Which package owns what, what each may import, and what a new package needs
related: ["[[docs/architecture/component-boundaries]]", "[[docs/architecture/built-on]]"]
---
# Packages

Each README says how its package works, what must stay true and where its code is; its `docs/` has the detail ([the format](../docs/governance/documentation.md#the-readme-of-a-package)).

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
| [`runtime`](runtime/README.md) | Attempts of the Workers with a command line | `claude-code` and `codex`; `antigravity` is not in the Profile |
| [`schedule`](schedule/README.md) | Declared Schedules and their Questions | `schedule` |
| [`ui`](ui/README.md) | The dashboard, and the button and command that merge what the operator approved | `ui`, which runs the page beside the Host |
| [`verification`](verification/README.md) | The Check, the check of quotations, and the limits of a case | `checks` and `verifiers` |
| [`website`](website/README.md) | Attempts through a website session | One for each website; no Worker without an Account |
| [`work`](work/README.md) | Admission, the Work Controller and the Work Ledger | `work` |

Which rows are on: [the Development phase](../docs/architecture/development-phase.md). What each package reuses: [built on](../docs/architecture/built-on.md).

## Layers

A package imports only itself and the names in code in the last column. A name allows every entry of that package, a name with a path only that entry. [`host/tests/layers.test.ts`](host/tests/layers.test.ts) reads this table and fails the Check on any other import, or a package that is missing here.

| Layer | Packages | May import |
| --- | --- | --- |
| 0. Contracts and libraries | `api`, `git`, `artifacts` | Nothing of System |
| 1. The authority | `work` | `api`, `git`, `artifacts` |
| 2. Implementations of its ports | `runtime`, `verification`, `website` | `work` for the port they implement; `api`, `git`, `artifacts` |
| 2. Results of research | `research` | `work` for the records; `api`, `git`, `artifacts` |
| 2. Declared submission | `schedule` | `work` for admission and status; `api`, `git`, `artifacts` |
| 2. A finding carried through Workflows | `evolution` | `work`; `gate/rule` and `gate/changes` for the merge rule; `api`, `git`, `artifacts` |
| 3. The composition root | `host` | `work`, `api`, `git`, `artifacts`; it names the other rows in the Profile, and loads a row's module to check a changed config, that of `mcp` also to read which devices may submit |
| Clients, outside the Host | `cli`, `reports` | `api` |
| A client with a row that runs it beside the Host | `mcp` | `api`; of `ui` only what keeps such a process, `ui/beside` |
| A client that also edits the Schedules | `ui` | `api`; of the Schedules their calendar, `schedule/calendar`, and the check of an entry, `schedule/declaration`; of the Works what checks a Task, `work/task` and `work/workflows`, and what the names of Workflows and Workers say, `work/names` |
| A client that reads a change | `gate` | `api`, `git` and the GitHub reader, `reports/github` |
| A client that merges what the gate allows | `merge` | the merge command of the dashboard, `ui/approve` |

The table covers `src` and `bin`, not tests. A type-only import is allowed from any package. A relative import that leaves its package counts as one of the package it reaches.

## The end-to-end test

[`host/tests/work.test.ts`](host/tests/work.test.ts) carries a Work through everything that is real: a served Host in a temporary home, both client routes, the Work controller, the Worker adapter, the Check runner and git. Stand-ins replace the agents and `gh`. The real agents run in [`runtime/tests/real-cli.test.ts`](runtime/tests/real-cli.test.ts), on request.

## Add a package

Its name is one lowercase word for the responsibility it owns, not a provider, platform or transport. A new package needs an ownership, dependency, distribution or trust boundary of its own, and states its contract as types and, where data crosses a process or is stored, as a schema that is checked at run time.

## Before a deferred part is added

- **A browser transport for a website Worker:** [the condition](../docs/research/RES-0018-free-research-websites.md#what-live-turns-showed).
- **A release distributed another way** than [the install](host/docs/update.md): the exact release and a compatible way back are tested first. Going back switches code and never rewrites records.
