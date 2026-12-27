# Packages

This is the canonical home of the package layout: what each package owns, what it
is built on and which rows it gives the Profile. A package's README owns its contract, settings and limits.
[Component Boundaries](../docs/architecture/component-boundaries.md) owns component
ownership, dependency direction, placement rules and the Profile rows with the events
that enable them.

## Packages

| Package | Owns | Rows it gives the Profile |
| --- | --- | --- |
| [`api`](api/README.md) | The client contract: one table of typed operations, their errors and receipts, with no fixed transport. A client's identity claim is not proof of authority. | None; a contract library. |
| [`artifacts`](artifacts/README.md) | Immutable Artifact identity, content and provenance. An ID grants no read or export permission. | `artifacts`, which provides the store. Fixed wiring, not a choice. |
| [`cli`](cli/README.md) | The command-line route to a Host, generated from the table of `api`. | None; a client. |
| [`evolution`](evolution/README.md) | Carrying one finding through its check and its change, with the review and repairs of that Work, as one run, within the grant of the findings loop. It chooses no finding and merges nothing. | `evolution`, which submits through `work`; off until the operator sets `on: true`. |
| [`gate`](gate/README.md) | Saying whether a pull request into `dev` meets the merge rule. One command that merges nothing, run by a Coordinator, by `merge` and by the merge command of `ui`. | None; a client. |
| [`git`](git/README.md) | Exact Git identity, snapshots and isolated worktrees. A worktree is not a Sandbox and grants no merge or publication authority. | None; a library. |
| [`host`](host/README.md) | Host lifecycle (readiness, serving, shutdown), the composition root, the readiness report, and the install and its update. It keeps no second Work ledger. | `machines`, the [other machines](host/README.md#other-machines) that may submit Works with an SSH key. It also loads the Profile. |
| [`mcp`](mcp/README.md) | The MCP route to a Host, generated from the table of `api`, on stdio and over HTTP, keeping the MCP SDK out of the Host. Also a program for a machine without a Host, which passes [a question of a listed device](mcp/README.md#a-question-to-the-model-of-a-machine-without-a-host) to the model server there. | `mcp`, which runs the HTTP server as a process beside the Host; it starts nothing without devices. |
| [`merge`](merge/README.md) | One pass over the ready pull requests into `dev`: merging one that the gate answers `merge` for, or joining `dev` into one. It decides nothing that the gate does not answer, and only prints without `--merge`. One command for a timer. | None; a client. |
| [`reports`](reports/README.md) | Carrying the results of research Topics into private repositories, one pull request a Topic, and asking a Question that was never asked. One command for a timer. | None; a client. |
| [`research`](research/README.md) | The stored fields of each research result, the mark of what became of it, the findings and insights of each Project, and the choice of raw text that may be removed. The Work and its final text stay the evidence. | `research`, which provides the store of results. It starts no Work. |
| [`runtime`](runtime/README.md) | Attempt execution, cancellation and bounded output, and the CLI Worker adapters, Claude Code and Codex. Work owns Attempt records. | One row per CLI adapter, today `claude-code` and `codex`. It registers a Worker through the port of `work`, not a second registry. |
| [`schedule`](schedule/README.md) | Declared Schedules: next times, ordered Questions, durable requests and one retry of a failed Question. | `schedule`, which submits through `work`. |
| [`ui`](ui/README.md) | The dashboard: one page and the server that reads a Host for it, over its socket or over MCP, which ask System for no change; with a setting the page edits the Schedules and their Questions. And a button and a command that merge a pull request the operator approved. And `packages/ui/bin/changelog.ts`, a command that lists what each release brought, which the page shows with a setting. | `ui`, which runs the page as a process beside the Host; it starts nothing without its config. |
| [`verification`](verification/README.md) | The Check runner, the deterministic citation Verifier Workers and the program Workers that measure and judge an engineering case. They bind results to the exact subject and criteria; they grant no Approval. | `checks` and `verifiers`, two separate rows. |
| [`website`](website/README.md) | Text Attempts through a website session and its own web protocol, or through the muse-cli command, with no worktree. | `gemini-website`, `chatgpt-website`, `deepseek-website`, `kimi-website` and `muse-website`, one Worker per listed Account; none without. |
| [`work`](work/README.md) | Admission, the Work Controller and the Work Ledger, with explicit internal boundaries. | `work`, which provides the controller. An authority: the row is how Cordis wires a service, and no other implementation can be selected. |

The `sandbox` row of the Profile is DSH's own Sandbox plugin, reused; it is not a
System package.

## Built on

Build less, reuse more ([Philosophy](../docs/requirements/philosophy.md)): each
package is a thin layer over something that already exists and is maintained by
someone else. What System writes itself is what the package owns, above.

| Package | Built on |
| --- | --- |
| `api` | [zod](https://zod.dev) for schemas, validation and JSON Schema; JSON-RPC 2.0 over a Unix socket of `node:net` |
| `artifacts` | DSH attachments for the bytes, as files in the Host home, and the DSH storage domain for the records, on SQLite; SHA-256 of `node:crypto` |
| `cli` | The operation table of `api`; zod's JSON Schema for flags and help; `yaml` for Task files. No command-line framework |
| `evolution` | Cordis; the DSH storage domain; the Work service and its Workflows; the merge rule of `gate`; `git` and the `gh` command; zod |
| `gate` | The operations of `api`; `git` and its `merge-tree`; the `gh` reader of `reports`; `yaml`; zod |
| `git` | The `git` executable |
| `host` | [Cordis](https://www.npmjs.com/package/@deepseek-ai/cordis) for plugin lifecycle and services; DSH's boot library `dsh-app-boot` for the Profile file, the Loader and patches; DSH's plugins for storage, attachments, subprocesses, credentials and the Sandbox |
| `mcp` | The official MCP SDK, [`@modelcontextprotocol/server`](https://github.com/modelcontextprotocol/typescript-sdk), its `createMcpHandler` on `node:http`; the operation table of `api`; `ui/beside` for its row |
| `merge` | The merge command of `ui`, from its lock to its merge call; the `gate`, `gh` and `git` commands, run as processes. No scheduler: a systemd timer starts it |
| `reports` | The operations of `api`; the `gh` command for the GitHub REST API; `yaml`; zod |
| `research` | The DSH storage domain; `artifacts` for the removal of bytes; `work` for the records and the state of pull requests; zod |
| `runtime` | The Claude Code CLI and the Codex CLI: the agents, their own sandboxes and permission rules, their structured results; the DSH subprocess and credentials services; `git` |
| `schedule` | Cordis; the Work service; `yaml`; on Linux only, `systemd-analyze calendar` for the next elapse, which the row computes itself on macOS |
| `ui` | The operations of `api`; the calendar of `schedule` and its check of an entry; the Task check and Workflow files of `work`; [`yaml`](https://github.com/eemeli/yaml); `node:http`; the official MCP SDK, [`@modelcontextprotocol/client`](https://github.com/modelcontextprotocol/typescript-sdk), for a Host behind a command; for the merge command, the `gh` and `git` commands and the `gate`, run as processes; for what each release brought, the `gh` command, which then only reads; `/proc/net/tcp` of Linux for the user of a connection. No framework, bundler or build step |
| `verification` | [bubblewrap](https://github.com/containers/bubblewrap) for the containment, on macOS `sandbox-exec`; `timeout` of coreutils or, on macOS, a `perl` script; the DSH subprocess service; `git`; the OpenSSH client; `pdftotext` of Poppler for a PDF; `undici`, `net.BlockList` and `html-to-text` for citations; `yaml` and zod |
| `website` | [AGX's MIT HTTP protocol](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0) for Gemini and [chat2api's MIT proof-of-work](https://github.com/lanqian528/chat2api/tree/a63a90cec90dea3fea3e272d22f8c5799de14e30) for ChatGPT, ported to TypeScript; DeepSeek's and Kimi's web protocols read from their own traffic; the [muse-cli](https://github.com/nikships/muse-cli) command (MIT) for Muse, run as a process; Node's `fetch` with an `undici` agent; the DSH credentials service; zod ([source, revision, license and limits](website/README.md#protocol-and-qualification)) |
| `work` | The DSH storage domain; zod; the `yaml` parser, which DSH's boot library also reads the Profile with; `artifacts` and `git`; the OpenSSH client |

The toolchain is reused the same way: Node runs the TypeScript sources, so there is
no build step and no bundler; `node:test` is the test runner; pnpm's catalog holds
each stack version once. DSH is a library of plugins here, not an application
([RES-0010](../docs/research/RES-0010-dsh-0-3-stack-qualification.md)).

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
  [no scheduled probe](website/README.md#known-limits) of the real site tells when one stops working.
- **A release distributed another way** than [the install](host/README.md#the-install), a worktree of the
  repository in the Host home, needs the exact release and a compatible rollback tested first. Rollback switches
  code, never restores or rewrites records.
- **Schedules:** the operator declares them and their Questions after the [independent review](work/README.md#review) and the
  [report](../docs/operations/work-and-clients.md#read-the-report) exist, so that
  unattended Work is judged from its record.
- **Effects:** exact-subject Approval enforced; a lost mutation reply and an unknown
  outcome reconciled without a repeated external change.
