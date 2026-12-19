# Packages

This is the canonical home of the package layout: what each package owns, what it
is built on and which rows it gives the Profile.
[Component Boundaries](../docs/architecture/component-boundaries.md) owns component
ownership, dependency direction, placement rules and the Profile rows with the events
that enable them; this page does not repeat them.

## Packages

| Package | Owns | Rows it gives the Profile |
| --- | --- | --- |
| [`api`](api/README.md) | The caller contract: one table of typed operations, their errors and receipts, with no fixed transport. A caller's identity claim is not proof of authority. | None; a contract library. |
| [`artifacts`](artifacts/README.md) | Immutable Artifact identity, content and provenance. An ID grants no read or export permission. | `artifacts`, which provides the store. Fixed wiring, not a choice. |
| [`cli`](cli/README.md) | The command-line route to a Host, generated from the table of `api`. | None; a caller. |
| [`git`](git/README.md) | Exact Git identity, snapshots and isolated worktrees. A worktree is not a Sandbox and grants no merge or publication authority. | None; a library. |
| [`host`](host/README.md) | Host lifecycle (readiness, serving, shutdown), the composition root and the readiness report. It keeps no second Work ledger. | None; it loads the Profile. |
| [`mcp`](mcp/README.md) | The MCP route to a Host, generated from the table of `api`, keeping the MCP SDK out of the Host. | None; a caller. |
| [`runtime`](runtime/README.md) | Attempt execution, cancellation and bounded output, and the CLI Worker adapters, Claude Code first. Work owns Attempt records. | One row per CLI adapter, today `claude-code`. It registers a Worker through the port of `work`, not a second registry. |
| [`verifiers`](verifiers/README.md) | The Check runner and the Verifier implementations. They bind results to the exact subject and criteria; they grant no Approval. | `checks` and `verifiers`, two separate rows. |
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
| `git` | The `git` executable | A safe way to call it, and five operations |
| `host` | [Cordis](https://www.npmjs.com/package/@deepseek-ai/cordis) for plugin lifecycle and services; DSH's boot library `dsh-app-boot` for the Profile file, the Loader and patches; DSH's plugins for storage, attachments, subprocesses and the Sandbox | The Profile, the launcher, the readiness report and the Host lock |
| `mcp` | The official MCP SDK, [`@modelcontextprotocol/server`](https://github.com/modelcontextprotocol/typescript-sdk), for the protocol and the stdio transport; the operation table of `api` | A loop that registers one tool per operation |
| `runtime` | The Claude Code CLI: the agent, its own sandbox and permission rules, its structured result; the DSH subprocess service for process groups, signals and bounded output; `git` | The lifecycle of one Attempt and the settings of one run |
| `verifiers` | [bubblewrap](https://github.com/containers/bubblewrap) for containment; `timeout` of coreutils for the limit; the DSH subprocess service; `git` | The containment policy and the record of a run |
| `work` | The DSH storage domain for durable records; zod for the record's schema; `artifacts` and `git` | Admission, the event record with its fold, and the controller |

The toolchain is reused the same way: Node runs the TypeScript sources, so there is
no build step and no bundler; `node:test` is the test runner; pnpm's catalog holds
each stack version once. DSH is a library of plugins here, not an application
([RES-0010](../docs/research/RES-0010-dsh-0-3-stack-qualification.md)).

## Naming and new packages

Each package is one lowercase word, named for the responsibility it owns, not a
provider, platform, wire transport or command spelling. A dedicated adapter may
use its standard name, as `mcp` does. Adapters with the same build and lifecycle
are folders inside a package. A second package needs a real ownership,
dependency, distribution or trust boundary; a plugin is chosen through a supported
port, not inferred from a package name. A new package states what it is built on in
the table above.

## Before a deferred part is added

- **Browser Workers:** a permitted, measured capability gap; provider support,
  session isolation and authorized readback tested; selectable and off by default.
  Add a standalone `browser` package only if its dependencies, distribution or
  trust boundary require it.
- **Install automation:** a distributable release; the exact release and a
  compatible rollback tested. Rollback switches code, never restores or rewrites records.
- **Schedules:** duplicate-safe admission shown for a lost reply; the schedule
  position advances only after a matching Work receipt. A timer is a caller of
  `api`, not a second scheduler or Work store.
- **Effects:** exact-subject Approval enforced; a lost mutation reply and an unknown
  outcome reconciled without a repeated external change.
