---
type: architecture
status: draft
summary: Logical architecture for durable Work, evidence, authority and recovery, and the stack System reuses.
related: [architecture/component-boundaries, ADR-0001, ADR-0002, ADR-0003, ADR-0004, ADR-0005, ADR-0007, ADR-0008]
decided-by: [ADR-0001, ADR-0009]
---

# System Architecture

Proposed architecture. System owns Work, evidence, authorization and recovery.
Callers coordinate with the operator; execution tools do not own Work or
decide whether it is accepted. System builds on DSH and Cordis for composition
and on the MCP SDK at the caller boundary ([Stack and reuse](#stack-and-reuse));
Work, evidence, authority and recovery remain System's own and independent of
them. The diagrams describe the target. The implemented slice is stated separately.

## Current Development slice

One Linux Host owns the Work ledger. MCP and CLI expose the same caller
operations. The only callable Workflow is `development`: one local Claude Code
Worker or an explicitly configured Codex Worker uses a Git worktree. One Check
judges the exact candidate before creating a local `system/<work>` branch. That
pass is not acceptance. See the [Work package](../../packages/work/README.md)
and the [Development Profile](component-boundaries.md#profile-and-the-development-phase).

The current MCP server speaks stdio to its caller but still calls the Host over
a filesystem Unix socket. The Host also takes a separate Linux abstract-socket
lock before boot. Stdio alone does not qualify the Host on a socket-restricted
environment. A boot report only describes mounted rows; use a disposable home
for probes because boot can reconcile Work. An in-process route is a proposal,
not a fallback; it must retain
the same validated operations, one owner per store, and the required execution
boundaries. An interrupted Attempt is currently recorded as lost, not resumed.

## Target architecture

The [system context](https://c4model.com/diagrams/system-context) shows the
caller, the Work control plane and its replaceable execution capabilities.

```mermaid
flowchart TB
    Caller["Claude Projects / Coordinator<br/>Example caller for goal and coordination"]
    Plan["Research planning (optional)<br/>Proposes a strategy and an experiment plan"]
    Core["System<br/>Work · Artifact · Verifier<br/>Admission, capability matching, provenance, recovery and verification"]

    Caller -.->|"Requests advice"| Plan
    Plan -.->|"Returns a proposal"| Caller
    Caller -->|"Submits authorized Work through MCP"| Core

    subgraph Execution["Execution capabilities"]
      direction TB
      subgraph Assisted["Agent and research tools"]
        direction LR
        Coding["Claude / Codex<br/>Coding and reasoning"]
        Web["Website Workers<br/>Permitted lookup and synthesis"]
      end
      subgraph Local["Local and deterministic tools"]
        direction LR
        Models["Local Models<br/>Inference on an approved machine"]
        Tools["Deterministic Tools<br/>Analysis, checks and data processing"]
      end
    end
    Core -->|"Dispatches bounded attempts and checks"| Execution

    classDef caller fill:#edf2ff,stroke:#627dae,color:#14284a
    classDef optional fill:#fff3db,stroke:#9b6b28,color:#3f2704,stroke-dasharray:5 4
    classDef core fill:#dce8ff,stroke:#365d9e,color:#14284a,stroke-width:2px
    classDef execution fill:#eaf5ef,stroke:#4e7864,color:#183c2a
    class Caller caller
    class Plan optional
    class Core core
    class Coding,Web,Models,Tools execution
```

Claude Projects is an example caller, not a required provider; optional
planning is advisory and never grants authority. A caller device submits or
reads Work, a Machine provides execution resources, and an Account provides
an authorized provider identity. Access to one grants neither of the others.
A separate execution Machine must prove identity, approved data scope, isolation
and reconciliation after disconnect; it must not own another ledger. See the
[Claude evaluation](../research/RES-0011-claude.md) for the reuse boundary.

## Logical components

The component view zooms in on the Host. Solid arrows show interactions;
the boxes are responsibilities, not separate processes. The [placement map](component-boundaries.md#proposed-placement) shows which component may share a package or use a plugin.

```mermaid
flowchart TB
    Caller["Caller"] -->|"Submit and observe"| API
    Operator["Operator channel"] -->|"Confirm exact request"| API
    subgraph Host["System Host"]
        API["Versioned caller operations"] -->|"Authenticated request"| Work["Work controller"]
        Work -->|"Authorize and pin policy"| Policy["Policy and approvals"]
        Work -->|"Record state and receipts"| Ledger["Durable Work ledger"]
        Work -->|"Store and resolve evidence IDs"| Artifacts["Artifact store"]
        Work -->|"Dispatch an Attempt"| Worker["Worker port"]
        Work -->|"Run the Check on the exact change"| Check["Check runner"]
        Work -->|"Evaluate pinned subject"| Verify["Verifier port"]
        Work -->|"Apply or reconcile recorded intent"| Effect["Effect port"]
    end
    Worker --> Runtime["Runtime adapters"]
    Check --> Commands["Repository Check commands"]
    Verify --> Verifiers["Verifier implementations"]
    Effect --> Destinations["Effect adapters"]
```

The controller is the only authority over Work transitions. A repository
**Check** judges the exact integration candidate. In the target, the controller
calls a **Verifier** only where a Workflow asks for one. A **Task** carries
instructions and scope, optionally for an **Item** under an **Intent**.
Admission creates **Work**: one direct Task or a resolved **Workflow**, with
separately tracked **Attempts** for steps. Admission validates scope,
capabilities, dependencies and input references before dispatch. Pin the
resolved Workflow, applicable Item version and approved policy/criteria.
Changing a definition does not rewrite admitted Work.

Workflows may compose Workers, verifiers and effects; they cannot acquire
credentials, install a dependency, grant egress or authorize an effect.
A schedule is a caller under preauthorized rules, not a second planner or
Work ledger. Recovery should preserve the same admitted Work; only the caller selects Items.

## From submission to evidence

This target sequence shows a Workflow with a verification step and an optional
external effect. Some Work only delivers an Artifact.

```mermaid
sequenceDiagram
    participant C as Caller
    participant H as Work controller
    participant W as Worker
    participant V as Verifier
    participant E as Effect adapter
    C->>H: Submit Task with command ID
    Note over H: Check scope and pin inputs, workflow and criteria
    H-->>C: Return durable Work ID
    H->>W: Dispatch recorded Attempt with exact input IDs
    W-->>H: Output Artifact IDs and observations
    H->>V: Check exact subject and pinned criteria
    V-->>H: Verdict and evidence references
    Note over H: Bind and record Verdict
    alt Pass and separate authority for a requested effect
        Note over H: Persist effect intent and operation ID
        H->>E: Apply authorized change
        E-->>H: Observed outcome or unknown
    else No effect, no authority or no pass
        Note over H: Deliver evidence or report the blocker
    end
    C->>H: Reopen the same Work ID
    H-->>C: Result, Artifact, Verdict, blocker and next decision
```

This sequence illustrates a Workflow Verifier, not the Development merge gate.
In the [Development phase](component-boundaries.md#profile-and-the-development-phase),
the single repository Check judges the exact integration candidate. Its Verdict
covers only that Check; the operator decides acceptance beyond it, and a result
without a Verdict stays unverified.

An Artifact is immutable and attributable to its producer and exact inputs;
its ID does not grant access. A Verdict binds the exact subject, criteria,
Check or Verifier version, evidence and relevant execution environment. Missing evidence or a
changed subject invalidates a pass. An approval binds separately to its
subject and scope. A citation match does not prove a claim; completing
Work does not prove its entire Intent.

## Recovery and trust boundaries

These are target properties; the current Development scope is narrower.

- **Reattach, don't resubmit.** Record dispatch before execution and serialize
  Work transitions with their command receipts. Replay observations without
  calling models again or rerunning completed steps. Retry reads, idempotent operations or
  receipt-bound commands; disconnect does not cancel Work.
- **Preserve interrupted state.** Retain observed partial output as
  unaccepted evidence. Do not replace an Attempt until it is settled and
  the retry is still within recorded bounds. Preserve unreadable state and
  block conflicting Work rather than treating the store as empty.
- **Reconcile uncertain effects.** A Work write is not a transaction with
  an external service. Read remote state before retry: record known
  **applied** without repetition; retry proven **absent** only if still
  authorized; hold **unknown**. Workers cannot publish directly to protected
  targets.
- **Separate identity from authority.** The Host checks scope and exact
  subject at each protected operation. Record who authorized it, using
  which policy and whether it was a human confirmation or standing
  delegation. Enforce credentials, data locality and egress outside
  untrusted Workers and candidate code; a worktree is not a sandbox.
- **Development phase.** The [Profile rule](component-boundaries.md#profile-and-the-development-phase)
  limits the approved scope while the DSH Sandbox is disabled. Worker and Check containment defaults are also off. Workspace approval scopes
  admission, not OS-level access; a successful build does not qualify isolation.

## Stack and reuse

System builds on DSH, Cordis and the official MCP SDK, and reuses an existing
tool before writing its own ([ADR-0001](../decisions/ADR-0001-control-plane-boundaries.md)).
The workspace pins [DSH 0.3.0-rc.4](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.3.0-rc.4)
(a pre-release), [`@deepseek-ai/cordis` 4.2.1](https://www.npmjs.com/package/@deepseek-ai/cordis?activeTab=versions)
and the [MCP TypeScript server SDK 2.6.0](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/packages/server/CHANGELOG.md#260);
the catalog in `pnpm-workspace.yaml` is where a version is chosen.
[RES-0010](../research/RES-0010-dsh-0-3-stack-qualification.md) records what was
qualified: they resolve together and boot an empty Host with no local patch. It
does not qualify a Host that carries Work. A clean patch application does not
show that a patch is still needed or that its fix works.

The MCP SDK implements the caller protocol, not the Host's deployment model.
A working stdio session does not prove that sockets, background services or
durable recovery are supported in that environment. See
[execution and portability](../operations/execution-and-portability.md) for
qualification.

| Need | Reused | What System builds or owns at that boundary |
| --- | --- | --- |
| Composition, plugin lifecycle, Profile | Cordis and DSH app boot | The choice of Plugins in the Host's Profile; loading one grants no authority. |
| Durable storage | DSH storage on SQLite | The Work ledger, its transitions and receipts. |
| Starting and supervising processes | DSH subprocess | Attempt records, retries and reattachment. |
| Isolation of execution | DSH local Sandbox (the `sandbox` row) and separate Worker and Check containment when qualified | Require effective isolation for the Worker and candidate Check. |
| Credentials | DSH credentials | Which Account a Worker may use; credentials are never Artifacts. |
| Attachments, atomic writes, output retention, command line | DSH helper packages | Only the wiring. |
| Config schema | schemastery, zod | The schemas of Tasks, Workflows and caller operations. |
| Caller boundary | Official MCP SDK | The caller operations, their receipts and the Approval path. |
| Workers | Claude Code, and Codex since its adapter carried one Work end to end. Antigravity and permitted browser runtimes are candidates that require separate qualification. | Runtime adapters and the choice of Worker for each step. |
| Callers | Claude Code for the first slice; Claude Projects as a target caller | Nothing: a caller coordinates, the Host owns Work. |
| Repository work | git worktrees, GitHub pull requests | Exact capture and local integration after the Check. |
| Timers | systemd | Nothing: a timer starts a caller. |
| Toolchain | Node.js, pnpm, TypeScript | Nothing. |

System itself builds only:

- the Work ledger and controller;
- Artifact identity and provenance;
- the binding of a Verdict to its exact subject;
- Approvals;
- recovery.

See [Component Boundaries](component-boundaries.md) and the [ADRs](../decisions/README.md)
for ownership, accepted decisions, open proposals and qualification evidence.
