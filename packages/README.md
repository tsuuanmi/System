---
summary: Which package owns what and is built on what, what each may import, and what a new package needs
---
# Packages

Each README says how its package works, what must stay true and where its code is; its `docs/` has the detail ([the format](../docs/governance/documentation.md#the-format)).

| Package | Owns | Built on |
| --- | --- | --- |
<<<<<<< HEAD
| [`api`](api/README.md) | The client contract: one table of typed operations, their errors and receipts | None |
| [`artifacts`](artifacts/README.md) | Immutable Artifacts: their identity, content and origin | `artifacts` |
| [`cli`](cli/README.md) | The command `system`, made from the table of `api` | None |
| [`gate`](gate/README.md) | Saying whether a pull request into `dev` meets the merge rule. It merges nothing | None |
| [`git`](git/README.md) | Exact Git identity, snapshots and worktrees | None |
| [`host`](host/README.md) | Starting, serving and stopping a Host, its home, its install and its update | `machines`; it also loads the Profile |
| [`mcp`](mcp/README.md) | The MCP way to a Host, on stdio and over HTTP | `mcp`, which runs the HTTP server beside the Host |
| [`merge`](merge/README.md) | One pass over the open pull requests, drafts too: merging what the gate allows | None |
| [`reports`](reports/README.md) | Research results as pull requests in private repositories | None |
| [`research`](research/README.md) | The stored results of research, the marks of what became of them, and the removal of raw text | `research` |
| [`runtime`](runtime/README.md) | Attempts of the Workers with a command line | `claude-code` and `codex`; `antigravity` is not in the Profile |
| [`schedule`](schedule/README.md) | Declared Schedules and their Questions | `schedule` |
| [`ui`](ui/README.md) | The dashboard | `ui`, which runs the page beside the Host |
| [`verification`](verification/README.md) | The Check, the check of quotations, and the limits of a case | `checks` and `verifiers` |
| [`website`](website/README.md) | Attempts through a website session | One for each website; no Worker without an Account |
| [`work`](work/README.md) | Admission, the Work Controller and the Work Ledger | `work` |
=======
| [`api`](api/README.md) | The client contract: one table of typed operations, their errors and receipts | zod; `node:net` |
| [`artifacts`](artifacts/README.md) | Immutable Artifacts: their identity, content and origin | DSH attachments and storage, SQLite |
| [`cli`](cli/README.md) | The command `system`, made from the table of `api` | zod, `yaml` |
| [`gate`](gate/README.md) | Saying whether a pull request into `dev` meets the merge rule. It merges nothing | `git`, `gh`, `yaml`, zod |
| [`git`](git/README.md) | Exact Git identity, snapshots and worktrees | `git` |
| [`host`](host/README.md) | Starting, serving and stopping a Host, its home, its install and its update | [Cordis](https://www.npmjs.com/package/@deepseek-ai/cordis), DSH |
| [`mcp`](mcp/README.md) | The MCP way to a Host, on stdio and over HTTP | [Official MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) |
| [`merge`](merge/README.md) | One pass over the ready pull requests: merging what the gate allows | `gh`, `git`, a systemd timer |
| [`reports`](reports/README.md) | Research results as pull requests in private repositories | `gh`, `yaml`, zod |
| [`research`](research/README.md) | The stored results of research, the marks of what became of them, and the removal of raw text | DSH storage, zod |
| [`runtime`](runtime/README.md) | Attempts of the Workers with a command line | Claude Code, Codex, Antigravity CLIs; DSH; `git` |
| [`schedule`](schedule/README.md) | Declared Schedules and their Questions | Cordis, `yaml`, `systemd-analyze` on Linux |
| [`ui`](ui/README.md) | The dashboard, and the command that merges what the operator approved | `node:http`, MCP SDK, `yaml`, `gh`, `git` |
| [`verification`](verification/README.md) | The Check, the check of quotations, and the limits of a case | [bubblewrap](https://github.com/containers/bubblewrap) or `sandbox-exec`; `git`, OpenSSH, Poppler, `undici` |
| [`website`](website/README.md) | Attempts through a website session | [AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0) (MIT) for [Gemini](website/docs/providers.md#gemini), [chat2api](https://github.com/lanqian528/chat2api/tree/a63a90cec90dea3fea3e272d22f8c5799de14e30) (MIT) for [ChatGPT](website/docs/providers.md#chatgpt), [muse-cli](https://github.com/nikships/muse-cli) (MIT) for Muse |
| [`work`](work/README.md) | Admission, the Work Controller and the Work Ledger | DSH storage, zod, `yaml`, `git`, OpenSSH |
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

The skills `test` and `verify` began as files of `github.com/tsuuanmi/craft` at `dc257bc60e65957dd6aa5bc31db3f61258e8bf90`, which has no license file and the same author.

Which rows are on: [the Development phase](../docs/architecture/development-phase.md).

## Layers

A package imports only itself and the names in code in the last column. A name allows every entry of that package, a name with a path only that entry. [`host/tests/layers.test.ts`](host/tests/layers.test.ts) reads this table and fails the Check on any other import, or a package that is missing here.

| Layer | Packages | May import |
| --- | --- | --- |
| 0. Contracts and libraries | `api`, `git`, `artifacts` | Nothing of System |
| 1. The authority | `work` | `api`, `git`, `artifacts` |
| 2. Implementations of its ports | `runtime`, `verification`, `website` | `work` for the port they implement; `api`, `git`, `artifacts` |
| 2. Results of research | `research` | `work` for the records; `api`, `git`, `artifacts` |
| 2. Declared submission | `schedule` | `work` for admission and status; `api`, `git`, `artifacts` |
| 3. The composition root | `host` | `work`, `api`, `git`, `artifacts`; it names the other rows in the Profile, and loads a row's module to check a changed config, that of `mcp` also to read which devices may submit |
| Clients, outside the Host | `cli`, `reports` | `api` |
| A client with a row that runs it beside the Host | `mcp` | `api`; of `ui` only what keeps such a process, `ui/beside` |
| A client that also shows the Schedules and stores a login | `ui` | `api`; of the Schedules their calendar, `schedule/calendar`, and the check of an entry, `schedule/declaration`; of `work` only what checks a Task, `work/task` and `work/workflows`, and `work/accounts`, which compares two emails; of `website` only the check of a pasted login, `website/login` |
| A client that reads a change | `gate` | `api`, `git` and the GitHub reader, `reports/github` |
| A client that merges what the gate allows | `merge` | `api` |

The table covers `src` and `bin`, not tests. A type-only import is allowed from any package. A relative import that leaves its package counts as one of the package it reaches.

## The end-to-end test

[`host/tests/work.test.ts`](host/tests/work.test.ts) carries a Work through everything that is real: a served Host in a temporary home, both client routes, the Work controller, the Worker adapter, the Check runner and git. Stand-ins replace the agents and `gh`. The real agents run in [`runtime/tests/real-cli.test.ts`](runtime/tests/real-cli.test.ts), on request.

## Add a package

Its name is one lowercase word for the responsibility it owns, not a provider, platform or transport. A new package needs an ownership, dependency, distribution or trust boundary of its own, and states its contract as types and, where data crosses a process or is stored, as a schema that is checked at run time.

## Before a deferred part is added

<<<<<<< HEAD
- **A browser transport for a website Worker:** [the condition](website/docs/providers.md#chatgpt).
- **A release distributed another way** than [the install](host/docs/update.md): the exact release and a compatible way back are tested first. Going back switches code and never rewrites records.
=======
- **A browser transport for a website Worker:** [the condition](../docs/research/RES-0018-free-research-websites.md#what-live-turns-showed).
- **A release distributed another way** than [the install](../docs/operations/update.md): the exact release and a compatible way back are tested first. Going back switches code and never rewrites records.
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
