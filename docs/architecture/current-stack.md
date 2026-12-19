---
type: architecture
status: active
summary: Map the current caller, Host, execution tools and evidence, and show what System can replace without losing Work.
related: [architecture/system-architecture, architecture/component-boundaries, requirements/vision, requirements/philosophy, RES-0011]
decided-by: [ADR-0001, ADR-0009]
---

# Current Architecture and Reuse

**In this setup, Claude is the interface and coordinator; System is the durable
Work control plane.** The operator can use the Claude app on a workstation,
laptop or phone.
The Claude Projects coordinator discusses the goal, delegates conversations to
threads and brings results back. System does not need its own UI, chat threads
or general-purpose coordinator to accept a bounded Task. A caller can also
submit directly without first asking a coordinator.

This describes the operator's workflow and the implemented Development slice.
A Claude Project thread is not a System Work or an authority grant. A compatible,
configured caller can use System over MCP; this does not imply that a cloud
Project thread can see a machine-local MCP server. The
[Claude evaluation](../research/RES-0011-claude.md) covers the distinct local and
cloud paths and what is still to be tested.

```mermaid
flowchart LR
    Operator["Operator · phone / laptop / workstation"]
    App["Claude app · Projects UI"]
    Coord["Claude coordinator · threads"]
    Caller["Configured MCP caller or CLI"]
    Host["System Host · Work, Artifact, Check"]
    Services["DSH + Cordis · Host services"]
    Worker["Claude Code / Codex CLI Workers"]
    Repo["Approved Git workspace"]
    Operator --> App --> Coord
    Coord -.->|"Delegation via an available caller"| Caller
    Caller -->|"Submit / reopen by Work ID"| Host
    Host -->|"Work, evidence, next decision"| Caller
    Host --> Services
    Host -->|"Bounded Attempt"| Worker
    Worker --> Repo
    Host -->|"Check exact candidate"| Repo
```

## Task, Workflow and Work

A **Task** says what to produce and what would make it done. A **Workflow** says
how System runs it; the caller chooses an existing Workflow rather than sending
a graph of agents. The Host admits a **Work**, pins the Task as an Artifact
alongside the resolved Workflow and any Project Memory, and returns a Work ID.
An **Attempt** is one execution of a step. Reopen by Work ID rather than
resubmitting the Task from a new Claude thread.

| Workflow | Input | Result and evidence |
| --- | --- | --- |
| [`development`](../../packages/work/workflows/development.yml) | Task and approved repository; optional ref resolves to an exact base. | Worker makes one candidate; the repository Check runs on that exact commit. A pass can create a local result branch, not push or merge it. |
| [`brainstorm`](../../packages/work/workflows/brainstorm.yml) | Task and optional approved Project for Memory; repository and ref are refused. | Two proposals are written separately; synthesis reads both. The result and each step's output are Artifacts. Steps need eligible Accounts, not necessarily different Accounts; success has no Check Verdict and does not mean verified acceptance. |

A follow-up that changes the intended result is a new Task, not a rewrite of
admitted Work. For example, [PR #15](https://github.com/tsuuanmi/System/pull/15)
documents a maintenance Task to raise a dependency when justified and qualify it
with the Check. That is a documented operator practice, not a scheduler or
evidence that System has already performed an upgrade. See
[submission and evidence](../../packages/work/README.md#how-a-work-moves) and the
[brainstorm setup](../operations/setup.md#ask-for-a-brainstorm).

## System packages along the Work path

Claude Projects and its coordinator are outside the package graph: they handle
the conversation, not admission, execution or acceptance. Within System, follow
the Work from its caller to its evidence:

| System package | Reused tool or service | What the package owns |
| --- | --- | --- |
| [`@system/api`](../../packages/api/README.md) | Zod; Node's Unix-socket JSON-RPC transport | One typed operation table, validation of requests and results, errors and receipts. Changing the transport does not define a second contract. |
| [`@system/mcp`](../../packages/mcp/README.md) | Official `@modelcontextprotocol/server` SDK | Exposes the operation table as MCP tools over stdio, then calls the Host's socket. No separate Work store. |
| [`@system/cli`](../../packages/cli/README.md) | Node CLI and the same operation schemas | Parses flags and calls the same Host; it does not depend on the MCP server. |
| [`@system/host`](../../packages/host/README.md) | Cordis, `@deepseek-ai/dsh-app-boot`, Linux sockets; systemd for the optional service | Loads and patches the Profile, wires handlers to mounted services, holds the one-Host lock, and owns readiness, serving, installation and update. |
| [`@system/work`](../../packages/work/README.md) | DSH `storageDomain`, YAML and Zod; System's Artifact and Git contracts | Validates admission against the approved workspace scope, pins the Task, Workflow and any base, routes Attempts to eligible Workers, and records Work transitions and evidence in one ledger. |
| [`@system/artifacts`](../../packages/artifacts/README.md) | DSH `attachments` for bytes, DSH `storageDomain` for metadata | Owns immutable Artifact identity, type and producer occurrences. The same bytes can be read in pages; an ID does not grant access. |
| [`@system/git`](../../packages/git/README.md) | The Git executable | Resolves exact commit/tree identity, makes detached worktrees, captures candidates and creates local result branches. A worktree is not a security boundary. |
| [`@system/runtime`](../../packages/runtime/README.md) | Claude Code and Codex CLIs; DSH `subprocess` for process control; DSH `credentials` for configured Claude tokens | Adapts and runs Attempts, including prompts, cancellation, bounded output and quota observations. Codex uses its own configured CLI login home; it does not read the DSH credentials service. Work owns the Attempt record. |
| [`@system/verification`](../../packages/verification/README.md) | Repository Check command, Git, DSH `subprocess`, coreutils `timeout`; optional bubblewrap | Runs the Check on the exact candidate and returns evidence. The Work Controller decides local integration; the Check is not an Approval or broader outcome acceptance. |

The [package index](../../packages/README.md#layers) owns the dependency rules.
These packages are code boundaries, not separate services: one Host loads the
configured rows, and MCP and CLI stay outside it.

## DSH plugins in the default Host Profile

The Host uses DSH's boot **library**, not the full DSH application:
`@deepseek-ai/dsh-app-boot` loads one [Cordis Profile](../../packages/host/cordis.yml).
Boot and Cordis are dependencies, not rows. The table lists the seven DSH rows
in that Profile, not every transitive npm package. The
[pnpm catalog](../../pnpm-workspace.yaml) pins these DSH packages to
`0.3.0-rc.4`; the [lockfile](../../pnpm-lock.yaml) records resolved versions.

| Profile row | DSH plugin | Default | What consumes it |
| --- | --- | --- | --- |
| `storage` | `@deepseek-ai/dsh-storage` | On | Common storage service used by the SQLite storage stack. |
| `storage-sqlite` | `@deepseek-ai/dsh-storage-sqlite` | On | SQLite backend (`state.sqlite` in the Host home) behind the domain store. |
| `storage-domain` | `@deepseek-ai/dsh-storage-domain` | On | The `storageDomain` API used by `work` for the ledger and `artifacts` for their metadata. The domain service persists records; it does not own their meaning. |
| `attachment-local` | `@deepseek-ai/dsh-attachment-local` | On | The `attachments` API used by `artifacts` for content-addressed bytes in the Host home, separate from metadata. |
| `subprocess` | `@deepseek-ai/dsh-subprocess-local` | On | `runtime` uses it for Claude Code and Codex; `verification` uses it for the Check. Starting or stopping a process is not verification or acceptance. |
| `credentials` | `@deepseek-ai/dsh-credentials-local` | On | `runtime/claude-code` looks up configured token references. This is not a credential store for MCP callers or Codex. Credentials are not Artifacts. |
| `sandbox` | `@deepseek-ai/dsh-sandbox-local` | **Off** | The dedicated DSH Sandbox row is available but not loaded. It is separate from containment settings on Worker and Check rows. |

System registers its own rows separately: `artifacts`, `work`, `claude-code`,
`codex` and `checks` are enabled; `verifiers` is disabled. An enabled `codex`
row contributes no Worker unless an Account is configured. Likewise an
enabled `work` row does not approve a repository, and a mounted row does not
prove that a particular Work is eligible. See the
[Development Profile](component-boundaries.md#profile-and-the-development-phase)
for authorization and containment limits.

**Two kinds of memory.** Claude's Project context is caller-owned. A named
System Project is an approved workspace; its optional operator-maintained
`memory.md` is read at admission and pinned as an Artifact. System supplies
that text as prompt context to the Worker of every Attempt, including an
eligible replacement. Keep it to short, approved project facts suitable for
every eligible provider. Do not put credentials or raw chat history in it;
filesystem containment does not keep deliberately supplied prompt text local.
Later edits do not rewrite the admitted Work. See
[Projects and Memory](../../packages/work/README.md#projects-and-memory).

## Where System is adaptive

| Replace | Keep fixed | Evidence before relying on the change |
| --- | --- | --- |
| The caller or device | The same Work ID, exact evidence and authorized caller scope. | Open the same Work from a fresh caller; see its state, evidence or missing data, without resubmitting or gaining new rights. |
| The Worker, model or Account | The Work, pinned inputs, required capability and acceptance criteria. | On the same bounded task, match the required capability, record the new Attempt and compare the checked result and operator effort. A lost Attempt is not permission to repeat it. |
| A DSH service implementation | Stable System record semantics and service contracts. | Test boot, data compatibility, evidence readback and rollback before switching. A new plugin does not get Work authority. |
| The Host service or transport | The same validated operations, one owner per store and the durable Work record. | Qualify isolation and persistence on the target, then prove restart and rollback without losing or duplicating evidence. A functioning MCP session alone proves neither. |

The Host is Linux-oriented and uses
separate Unix sockets for ownership and caller RPC. A no-socket Host on Dot
Cloud, remote Workers, and resuming interrupted Attempts are not qualified.
The current Host records an interrupted Attempt as lost. These limits are
separate from the fact that caller and runtime contracts are replaceable by design.

See [Component Boundaries](component-boundaries.md) for ownership and the Profile,
[Package index](../../packages/README.md#built-on) for code and dependencies, and
[Purpose](../requirements/purpose.md#success-measures) for the measures that
decide whether a replacement is worth keeping.
