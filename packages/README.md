---
summary: Which package owns what and is built on what, what each may import, and what a new package needs
---
# Packages

| Package | Owns | Built on |
| --- | --- | --- |
| [`api`](api/README.md) | The client contract: one table of typed operations, their errors and receipts | zod; `node:net` |
| [`artifacts`](artifacts/README.md) | Immutable Artifacts: their identity, content and origin | DSH attachments and storage, SQLite |
| [`cli`](cli/README.md) | The command `system`, made from the table of `api` | zod, `yaml` |
| [`gate`](gate/README.md) | Saying whether a pull request into `dev` meets the merge rule. It merges nothing | `git`, `gh`, `yaml`, zod |
| [`git`](git/README.md) | Exact Git identity, snapshots and worktrees | `git` |
| [`host`](host/README.md) | Starting, serving and stopping a Host, its home, its install and its update | [Cordis](https://www.npmjs.com/package/@deepseek-ai/cordis), DSH |
| [`mcp`](mcp/README.md) | The MCP way to a Host, on stdio and over HTTP | [Official MCP SDK](https://github.com/modelcontextprotocol/typescript-sdk) |
| [`merge`](merge/README.md) | One pass over the open pull requests, drafts too: merging what the gate allows | `gate`, `gh`, `git`, a systemd timer |
| [`reports`](reports/README.md) | Research results as pull requests in private repositories | `gh`, `yaml`, zod |
| [`research`](research/README.md) | The stored results of research, the marks of what became of them, and the removal of raw text; the one reader of the directions, the outlines and the text of joined reports, and the one writer of what the operator says of them; the rounds of Questions of a Topic and their judgement | DSH storage, `yaml`, zod |
| [`runtime`](runtime/README.md) | Attempts of the Workers with a command line | Claude Code, Codex, Antigravity CLIs; DSH; `git` |
| [`schedule`](schedule/README.md) | Declared Schedules and their Questions | Cordis, `yaml`, zod, `systemd-analyze` on Linux |
| [`ui`](ui/README.md) | The dashboard | `node:http`, `yaml`, `tailscale`; [Blood](https://github.com/anomalyco/blood) 0.0.28 (MIT), whose library is part of the built program |
| [`verification`](verification/README.md) | The Check, the check of quotations, and the limits of a case | [bubblewrap](https://github.com/containers/bubblewrap) or `sandbox-exec`; `git`, OpenSSH, Poppler, `undici` |
| [`website`](website/README.md) | Attempts through a website session | [AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0) (MIT) for [Gemini](website/docs/providers.md#gemini), [chat2api](https://github.com/lanqian528/chat2api/tree/a63a90cec90dea3fea3e272d22f8c5799de14e30) (MIT) for [ChatGPT](website/docs/providers.md#chatgpt), [muse-cli](https://github.com/nikships/muse-cli) (MIT) for Muse |
| [`work`](work/README.md) | Admission, the Work Controller and the Work Ledger | DSH storage, zod, `yaml`, `git`, OpenSSH |

The skills `test` and `verify` began as files of `github.com/tsuuanmi/craft` at `dc257bc60e65957dd6aa5bc31db3f61258e8bf90`, which has no license file and the same author.

## Layers

A package imports only itself and the names in code in the last column. A name allows every entry of that package, a name with a path only that entry. [`host/tests/layers.test.ts`](host/tests/layers.test.ts) reads this table and fails the Check on any other import, or a package that is missing here.

| Layer | Packages | May import |
| --- | --- | --- |
| 0. Contracts and libraries | `api`, `git`, `artifacts` | Nothing of System |
| 1. The authority | `work` | `api`, `git`, `artifacts` |
| 2. Implementations of its ports | `runtime`, `verification`, `website` | `work` for the port they implement; `api`, `git`, `artifacts` |
| 2. Results of research | `research` | `work` for the records, and for admission, since the row `research-flow` submits the Questions of a round and its judgement; `api`, `git`, `artifacts`; of the citation check only its reader of quotations, `verification/quotations` |
| 2. Declared submission | `schedule` | `work` for admission and status; `api`, `git`, `artifacts` |
| 3. The composition root | `host` | `work`, `api`, `git`, `artifacts`; it names the other rows in the Profile, and loads a row's module to check a changed config, that of `mcp` also to read which devices may submit |
| Clients, outside the Host | `cli`, `reports` | `api` |
| A client with a row that runs it beside the Host | `mcp` | `api`; of the dashboard only what keeps such a process, `ui/beside` |
| A client that also shows the Schedules and research, and stores a login | `ui` | `api`; of research the one reader and writer of its files, `research/learning`, `research/inbox` and `research/files`; of the Schedules their calendar, `schedule/calendar`, and the check of an entry, `schedule/declaration`; of the authority only what checks a Task, `work/task` and `work/workflows`, and `work/accounts`, which compares two emails; of the website Workers only the check of a pasted login, `website/login` |
| A client that reads a change | `gate` | `api`, `git` and the GitHub reader, `reports/github` |
| A client that merges what the gate allows | `merge` | `api` |

A contract, such as the table of `api`, imports no client SDK, provider or storage. The table covers `src` and `bin`, not tests. A type-only import is allowed from any package. A relative import that leaves its package counts as one of the package it reaches.

## Add a package

Its name is one lowercase word for the responsibility it owns. It needs an ownership, dependency, distribution or trust boundary of its own, and a schema checked at run time where data crosses a process or is stored.
