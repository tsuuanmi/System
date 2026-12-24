# Packages

This is the canonical home of the package layout: what each package owns, what it
is built on and which rows it gives the Profile.
[Component Boundaries](../docs/architecture/component-boundaries.md) owns component
ownership, dependency direction, placement rules and the Profile rows with the events
that enable them; this page does not repeat them.

## Packages

| Package | Owns | Rows it gives the Profile |
| --- | --- | --- |
| [`api`](api/README.md) | The client contract: one table of typed operations, their errors and receipts, with no fixed transport. A client's identity claim is not proof of authority. | None; a contract library. |
| [`artifacts`](artifacts/README.md) | Immutable Artifact identity, content and provenance. An ID grants no read or export permission. | `artifacts`, which provides the store. Fixed wiring, not a choice. |
| [`cli`](cli/README.md) | The command-line route to a Host, generated from the table of `api`. | None; a client. |
| [`evolution`](evolution/README.md) | Carrying one finding through its check, change, review and repairs as one run, within the grant of the findings loop. It chooses no finding and merges nothing. | `evolution`, which submits through `work`; off until the operator sets `on: true`. |
| [`gate`](gate/README.md) | Saying whether a pull request into `dev` meets the merge rule. One command that merges nothing, run by a Coordinator and by the merge command of `ui`. | None; a client. |
| [`git`](git/README.md) | Exact Git identity, snapshots and isolated worktrees. A worktree is not a Sandbox and grants no merge or publication authority. | None; a library. |
| [`host`](host/README.md) | Host lifecycle (readiness, serving, shutdown), the composition root, the readiness report, and the install and its update. It keeps no second Work ledger. | None; it loads the Profile. |
| [`mcp`](mcp/README.md) | The MCP route to a Host, generated from the table of `api`, keeping the MCP SDK out of the Host. | None; a client. |
| [`reports`](reports/README.md) | Carrying the results of research Topics into private repositories, one pull request a Topic, and asking a Question that was never asked. One command for a timer. | None; a client. |
| [`research`](research/README.md) | The stored fields of each research result, the mark of what became of it, the findings and insights of each Project, and the choice of raw text that may be removed. The Work and its final text stay the evidence. | `research`, which provides the store of results. It starts no Work. |
| [`runtime`](runtime/README.md) | Attempt execution, cancellation and bounded output, and the CLI Worker adapters, Claude Code and Codex. Work owns Attempt records. | One row per CLI adapter, today `claude-code` and `codex`. It registers a Worker through the port of `work`, not a second registry. |
| [`schedule`](schedule/README.md) | Declared Schedules: next times, ordered Questions, durable requests and one retry of a failed Question. | `schedule`, which submits through `work`. |
| [`ui`](ui/README.md) | The dashboard: one page and the server that reads a Host for it, over its socket or over MCP, which change nothing in System. And a button and a command that merge a pull request the operator approved. | `ui`, which runs the page as a process beside the Host; it starts nothing without its config. |
| [`verification`](verification/README.md) | The Check runner, the deterministic citation Verifier Workers and the program Workers that measure and judge an engineering case. They bind results to the exact subject and criteria; they grant no Approval. | `checks` and `verifiers`, two separate rows. |
| [`website`](website/README.md) | Text Attempts through a website session and its own web protocol, or through the muse-cli command, with no worktree. | `gemini-website`, `chatgpt-website`, `deepseek-website`, `kimi-website` and `muse-website`, one Worker per listed Account; none without. |
| [`work`](work/README.md) | Admission, the Work Controller and the Work Ledger, with explicit internal boundaries. | `work`, which provides the controller. An authority: the row is how Cordis wires a service, and no other implementation can be selected. |

The `sandbox` row of the Profile is DSH's own Sandbox plugin, reused; it is not a
System package.

## Built on

Build less, reuse more ([Philosophy](../docs/requirements/philosophy.md)): each
package is a thin layer over something that already exists and is maintained by
someone else. The last column is the part System writes itself.

| Package | Built on | What System adds |
| --- | --- | --- |
| `api` | [zod](https://zod.dev) for schemas, validation and JSON Schema; JSON-RPC 2.0 over a Unix socket of `node:net` | The operation table and its error codes |
| `artifacts` | DSH attachments for content-addressed bytes and the DSH storage domain for records, both on SQLite; SHA-256 of `node:crypto` | The identity of an Artifact and its occurrences |
| `cli` | The operation table of `api`; zod's JSON Schema for flags and help | A flag reader. No command-line framework |
| `evolution` | Cordis lifecycle; the DSH storage domain for the runs; the Work service and its Workflows; the merge rule of `gate`; `git` and the `gh` command; zod | The order of the steps, the limits of the findings loop and when a run stops. No engine for Workflows of Workflows |
| `gate` | The operations of `api`; `git` and its `merge-tree`; the `gh` reader of `reports`; `yaml`; zod | What of the merge rule is read from the change, the reviews and the checks |
| `git` | The `git` executable | A safe way to call it, and five operations |
| `host` | [Cordis](https://www.npmjs.com/package/@deepseek-ai/cordis) for plugin lifecycle and services; DSH's boot library `dsh-app-boot` for the Profile file, the Loader and patches; DSH's plugins for storage, attachments, subprocesses, credentials and the Sandbox | The Profile, the launcher, the readiness report, the locks and the install with its update |
| `mcp` | The official MCP SDK, [`@modelcontextprotocol/server`](https://github.com/modelcontextprotocol/typescript-sdk), for the protocol and the stdio transport; the operation table of `api` | A loop that registers one tool per operation |
| `reports` | The operations of `api`; the `gh` command for the GitHub REST API; `yaml`; zod | The settings, the marked part of a file and the rules of a Topic's branch |
| `research` | The DSH storage domain; `artifacts` for the removal of bytes; `work` for the records and the state of pull requests; zod | The reader of a final text, the marks, the findings and insights, and the rules of cleaning. No timer and no planner |
| `runtime` | The Claude Code CLI: the agent, its own sandbox and permission rules, its structured result; the DSH subprocess service for process groups, signals and bounded output; the DSH credentials service for the token of each Account; `git` | The lifecycle of one Attempt and the settings of one run |
| `schedule` | Cordis lifecycle; the Work service; `yaml`; on Linux only, `systemd-analyze calendar` for the next elapse, which the row computes itself on macOS | Schedule settings, state and Firing rules, including one retry. No planner, queue, ledger or unit generator |
| `ui` | The operations of `api`; the calendar of `schedule` and its check of an entry; the Task check and Workflow files of `work`; [`yaml`](https://github.com/eemeli/yaml), for the edits of the settings file; `node:http`; the official MCP SDK, [`@modelcontextprotocol/client`](https://github.com/modelcontextprotocol/typescript-sdk), for a Host behind a command; for the merge command, the `gh` and `git` commands and the `gate`, run as processes; `/proc/net/tcp` of Linux for the user of a connection | The view made of the answers, the page, who it answers and the row that runs it beside the Host; what must hold before a merge. No framework, bundler or build step |
| `verification` | [bubblewrap](https://github.com/containers/bubblewrap) for containment, on macOS `sandbox-exec`; `timeout` of coreutils for the limit; the DSH subprocess service; `git`; `undici`, Node `net.BlockList` and `html-to-text` for citations; `yaml` and zod for a case | The containment policy, the record of a run, quotation Verdicts and the Verdict on each limit of a case |
| `website` | [AGX's MIT HTTP protocol](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0) for Gemini and [chat2api's MIT proof-of-work](https://github.com/lanqian528/chat2api/tree/a63a90cec90dea3fea3e272d22f8c5799de14e30) for ChatGPT, ported to TypeScript; DeepSeek's and Kimi's web protocols read from their own traffic; the [muse-cli](https://github.com/nikships/muse-cli) command (MIT) for Muse, run as a process; Node's `fetch`; the DSH credentials service; zod | Text-only website Workers and their Account configuration; [source, revision, license and limits](website/README.md#protocol-and-qualification) |
| `work` | DSH storage domains for durable records and quota readings; zod for the record's schema; the `yaml` parser, which DSH's boot library also reads the Profile with, for Workflow files; `artifacts` and `git` | Admission, the event record with its fold, and the controller |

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
| 3. The composition root | `host` | `work`, `api`, `git`, `artifacts`; it names the rows of layer 2 and the `ui` row in the Profile and imports none of their code |
| Clients, outside the Host | `mcp`, `cli`, `reports` | `api`; they reach a Host through its socket |
| A client that also edits the Schedules | `ui` | `api`; of the Schedules their calendar, `schedule/calendar`, and the check of an entry, `schedule/declaration`; of `work` only what checks a Task, `work/task` and `work/workflows`; it reaches a Host through its socket, or through `mcp` run as a command |
| A client that reads a change | `gate` | `api`, `git` and the GitHub reader, `reports/github` |

The `ui` package is a client also where the Profile names its row: the row runs the page as a
process of its own and loads no code of the `work` service. When the settings file changes, the Host asks the
row to check its new config, through the row's module as the Profile names it.

The table covers the code in `src` and `bin`, not tests and their helpers. A
type-only import (`import type`, `export type ... from`) is allowed from any package,
because it loads nothing at run time. A relative import that leaves its package
counts as an import of the package it reaches.

So a new Worker adapter or Check runner changes layer 2 alone, and a new client
route needs nothing but `api`. [`host/tests/layers.test.ts`](host/tests/layers.test.ts)
reads this table and the imports, and fails the Check on an import outside the table
or a package missing from it.

## Contracts

Each package states its contract as types and, where data crosses a process or is
stored, as a schema that is checked at run time.

| Package | Contract | Stated in |
| --- | --- | --- |
| `api` | The operations a client may ask, their parameters, results and error codes | `operations` in `api/src/index.ts`: a zod schema per operation, checked on the way in and on the way out |
| `artifacts` | `ctx.artifacts` (`Artifacts`): `putText`, `get`, `list`, `readText`, `remove`, `removed` | `artifacts/src/index.ts`; the stored record is a zod schema |
| `research` | `ctx.research` (`ResearchService`) for the Host; the stored results, marks, findings and insights; the row's config | `research/src/index.ts`, as zod schemas, and the [README](research/README.md#settings) |
| `work` | `ctx.work` (`WorkService`) for the Host; `Worker` and `Checker` for the rows that carry out a step; the stored Work record | `work/src/ports.ts`; the events of a record are zod schemas in `work/src/record.ts`; the row's config is a zod schema; `textStepContent` (the lines of a text step's prompt, shared by the `runtime` and `website` prompts) is in `work/src/step-text.ts`, exported as `@system/work/step-text`; the dashboard checks a Task with `work/src/task.ts` and `work/src/workflows.ts`, exported as `@system/work/task` and `@system/work/workflows` |
| `runtime` | The `claude-code` and `codex` rows and their config; it implements `Worker` | `ClaudeCodeConfig`, `CodexConfig` and the [README](runtime/README.md#the-row) |
| `evolution` | `ctx.evolution` (`EvolutionService`) for the Host; the stored run; the row's config | `evolution/src/index.ts` and `runSchema` in `evolution/src/run.ts`, as zod schemas, and the [README](evolution/README.md) |
| `verification` | The `checks` row and its config implement `Checker`; `verifiers` has no config and registers the citation and engineering `Worker`s | `ChecksConfig` and the [README](verification/README.md#checks-config) |
| `website` | The five website rows and their config; it implements `Worker` | `GeminiConfig`, `ChatgptConfig`, `DeepseekConfig`, `KimiConfig`, `MuseConfig` and the [README](website/README.md#the-rows) |
| `host` | The Profile, the launcher's commands and exit statuses, the readiness report, the install in the Host home | `host/cordis.yml` and the [README](host/README.md#use) |
| `git` | Its functions | `git/src/index.ts` |
| `gate` | The command's answers, its exit statuses and the lines it prints | The [README](gate/README.md#run-it) |
| `mcp`, `cli` | None of their own: both are generated from the table of `api` | |
| `ui` | The command, who it answers, `GET /view.json` and the `ui` row's config; the line `approve` reads and the line it answers | The [README](ui/README.md#run-it) and [its last section](ui/README.md#merge-what-the-operator-approved) |
| `reports` | `reports.yml` in the Host home, the Topic a Question's file name gives, the markers | The [README](reports/README.md#settings); the settings are a zod schema |

## The end-to-end test

[`host/tests/work.test.ts`](host/tests/work.test.ts) carries a Work through
everything that is real: a `host serve` process in a temporary home, the MCP
server and the command line as clients, the Work Controller on DSH storage, the
Worker adapter, the Check runner, and git. The executables
it replaces by stand-ins are `claude` and `codex`, selected by the row's `command`
setting, which do what a line in the Task tells them, and, first on `PATH`, `gh`
and, for the Schedule cadence, `systemd-analyze`. It needs no account and no network, so
it runs in CI on every pull request: when it passes, the path from a client to a
checked candidate works, across two Accounts when the first is out of quota. The same adapter code runs the real CLI; that run is
[`runtime/tests/real-cli.test.ts`](runtime/tests/real-cli.test.ts), on request.

## Naming and new packages

Each package is one lowercase word, named for the responsibility it owns, not a
provider, platform, wire transport or command spelling. A dedicated adapter may
use its standard name, as `mcp` does. Adapters with the same build and lifecycle
are folders inside a package. A second package needs a real ownership,
dependency, distribution or trust boundary; a plugin is chosen through a supported
port, not inferred from a package name. A new package states what it is built on in
the table above.

## Before a deferred part is added

- **Website Workers:** `gemini-website`, `chatgpt-website`, `deepseek-website`,
  `kimi-website` and `muse-website` are built, each with no Worker until an
  Account is listed, with session isolation and readback tested under
  [ADR-0006](../docs/decisions/ADR-0006-replaceable-worker-runtimes.md); a browser
  transport is [optional, not planned](website/README.md#direct-protocol-and-browser-automation). [RES-0013](../docs/research/RES-0013-website-workers.md)
  gives the `website` package's qualification: a TypeScript port of AGX's MIT
  protocol code, no Python at run time, retaining source, revision and license.
  A scheduled probe of the real site is still required before unattended use.
  The [modes of each row](website/README.md#the-rows) are in the package's README.
  A separate package needs a dependency, distribution or trust boundary.
- **A distributable release:** today an install is a worktree of the repository in
  the Host home, which [`host update`](host/README.md#the-install) installs,
  switches to and switches back from. A release distributed any other way needs
  the exact release and a compatible rollback tested first. Rollback switches
  code, never restores or rewrites records.
- **Schedules:** [`schedule`](schedule/README.md) is a Profile row. The Host fires
  the Topic's ordered Questions at declared times, catches up once after downtime
  and asks a failed Question once more. Its request is durable before admission;
  a refused admission leaves the position and a running Work skips a Firing.
  On Linux only, systemd supplies the next calendar elapse. The operator declares the Schedules
  and Questions after the [independent review](work/README.md#review) and the
  [report](../docs/operations/work-and-clients.md#read-the-report) exist, so that
  unattended Work is judged from its record. No planner, queue or ledger is added.
- **Effects:** exact-subject Approval enforced; a lost mutation reply and an unknown
  outcome reconciled without a repeated external change.
