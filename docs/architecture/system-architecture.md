---
type: architecture
status: draft
summary: Logical architecture for durable Work, evidence, authority and recovery, and the stack System reuses.
related: [architecture/component-boundaries, ADR-0001, ADR-0002, ADR-0003, ADR-0004, ADR-0005, ADR-0007, ADR-0008]
decided-by: [ADR-0001, ADR-0009]
---

# System Architecture

Proposed architecture. System owns Work, evidence, authorization and recovery.
Coordinators coordinate with the operator; execution tools do not own Work or
decide whether it is accepted. System builds on DSH and Cordis for composition
and on the MCP SDK at the client boundary ([Stack and reuse](#stack-and-reuse));
Work, evidence, authority and recovery remain System's own and independent of
them. These views do not assert an implementation, deployment topology or
package layout.

## Target architecture

The [system context](https://c4model.com/diagrams/system-context) shows the
Coordinator, the Work control plane and its replaceable execution capabilities.

```mermaid
flowchart TB
    Coordinator["Coordinator<br/>Claude Projects session for intent and coordination"]
    Plan["Research planning (optional)<br/>Proposes a strategy and an experiment plan"]
    Core["System<br/>Work · Artifact · Verifier<br/>Admission, capability matching, provenance, recovery and verification"]

    Coordinator -.->|"Requests advice"| Plan
    Plan -.->|"Returns a proposal"| Coordinator
    Coordinator -->|"Submits authorized Work through MCP"| Core

    subgraph Execution["Execution capabilities"]
      direction TB
      subgraph Assisted["Agent and research tools"]
        direction LR
        Coding["Claude / Codex<br/>Coding and reasoning"]
        Web["Website Workers<br/>Subscription lookup and synthesis"]
      end
      subgraph Local["Local and deterministic tools"]
        direction LR
        Models["Local Models<br/>Inference on an approved machine"]
        Tools["Deterministic Tools<br/>Analysis, checks and data processing"]
      end
    end
    Core -->|"Dispatches bounded attempts and checks"| Execution

    classDef coordinator fill:#edf2ff,stroke:#627dae,color:#14284a
    classDef optional fill:#fff3db,stroke:#9b6b28,color:#3f2704,stroke-dasharray:5 4
    classDef core fill:#dce8ff,stroke:#365d9e,color:#14284a,stroke-width:2px
    classDef execution fill:#eaf5ef,stroke:#4e7864,color:#183c2a
    class Coordinator coordinator
    class Plan optional
    class Core core
    class Coding,Web,Models,Tools execution
```

The Claude Projects Coordinator, the optional planner and the Workers mirror
the coordinator, "Professor" and Workers arrangement Anthropic has described
for multi-agent research; here the Workers may differ in provider, model,
Runtime and Machine. Claude Projects is an example, not a required provider.
The planner offers advice; it does not admit Work,
approve results or dispatch Workers. The Coordinator can submit directly without it.
System dispatches only when capability, data access, environment and authority
match. Each execution path in the diagram is a candidate, not proof of support.

## Logical components

The component view zooms in on the Host. Solid arrows show interactions;
the boxes are responsibilities, not separate processes. The [placement map](component-boundaries.md#proposed-placement) shows which component may share a package or use a plugin.

```mermaid
flowchart TB
    Coordinator["Coordinator"] -->|"Submit and observe"| API
    Operator["Operator channel"] -->|"Confirm exact request"| API
    subgraph Host["System Host"]
        API["Versioned client operations"] -->|"Authenticated request"| Work["Work controller"]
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

The controller is the only authority over Work transitions. Before a merge it
runs the repository's **Check** on the exact change; it calls a **Verifier**
only where a Workflow asks for one. A **Task** is the
pinned request of a Work, in the form its Workflow asks for: a `development`
Task states a goal and Acceptance criteria.
Admission creates **Work**: one direct Task or a resolved **Workflow**, with
separately tracked **Attempts** for steps. Admission validates scope,
capabilities, dependencies and input references before dispatch. Pin the
resolved Workflow and approved policy/criteria.
Changing a definition does not rewrite admitted Work.

Workflows may compose Workers, verifiers and effects; they cannot acquire
credentials, install a dependency, grant egress or authorize an effect.
A Schedule is a Coordinator under preauthorized rules: the Host fires a Topic's ordered Questions for one Project, asks systemd when the declared calendar expression next elapses, catches up once after downtime and asks a failed Question once more. It adds no planner, queue or ledger ([ADR-0003](../decisions/ADR-0003-host-and-caller.md#bounded-schedules-and-reflection)). The Host can keep the lists of findings (the [`research`](../../packages/research/README.md) row) and does nothing with them by itself; what is sorted into them and chosen from them is the Coordinator's own program, outside the Host, which can be turned off, within the grant of [ADR-0003](../decisions/ADR-0003-host-and-caller.md#the-findings-loop). The Host resumes admitted Work; what to do next is the Coordinator's.

## From submission to evidence

This sequence shows a Workflow with a verification step and an optional
external effect. Some Work only delivers an Artifact.

```mermaid
sequenceDiagram
    participant C as Coordinator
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
raw text can be removed by the operator's rule, and its record then stays and says so;
its ID does not grant access. A Verdict binds the exact subject, criteria,
Check or Verifier version, evidence and relevant execution environment. Missing evidence or a
changed subject invalidates a pass. An approval binds separately to its
subject and scope. A citation match does not prove a claim; completing
Work does not prove its entire Intent.

## Recovery and trust boundaries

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
- **Development phase.** Workers and Checks run without a sandbox, with the
  operator's own access, only in approved workspaces that hold nothing sensitive
  ([Profile](component-boundaries.md#profile-and-the-development-phase)). A
  successful build does not qualify isolation, which is proven before sensitive
  Work.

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

The MCP SDK implements the client protocol, not the Host's deployment model.
A working stdio session does not prove that sockets, background services or
durable recovery are supported in that environment. See
[execution and portability](../operations/execution-and-portability.md) for
qualification.

| Need | Reused | What System builds or owns at that boundary |
| --- | --- | --- |
| Composition, plugin lifecycle, Profile | Cordis and DSH app boot | The choice of Plugins in the Host's Profile; loading one grants no authority. |
| Durable storage | DSH storage on SQLite | The Work ledger, its transitions and receipts. |
| Starting and supervising processes | DSH subprocess | Attempt records, retries and reattachment. |
| Isolation of execution | DSH local Sandbox (the `sandbox` row) when qualified; off in the Development phase ([ADR-0009](../decisions/ADR-0009-development-phase.md)) | Prove isolation of the Worker and candidate Check before sensitive Work. |
| Credentials | DSH credentials | Which Account a Worker may use; credentials are never Artifacts. |
| Attachments, atomic writes, output retention, command line | DSH helper packages | Only the wiring. |
| Config schema | schemastery, zod | The schemas of Tasks, Workflows and client operations. |
| Client boundary | Official MCP SDK | The client operations, their receipts and the Approval path. |
| Workers | Claude Code, and Codex since its adapter carried one Work end to end. Website Workers for Gemini, ChatGPT, DeepSeek, Kimi and Muse: the [Profile](../../packages/host/cordis.yml) names a [row](../../packages/website/README.md) for each, with no Worker without a listed Account. Antigravity requires separate qualification; a browser transport comes later ([ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md)). | Runtime adapters and the choice of Worker for each step. |
| Clients | Claude Code for the first slice; Claude Projects as a target client | Nothing: a Coordinator uses a client to coordinate, the Host owns Work. |
| Repository work | git worktrees, GitHub pull requests | Exact capture of a change and its merge after the Check. |
| Schedule calendar expressions | `systemd-analyze calendar` | The Host waits for the next elapse, submits the next Question, catches up once and retries a failed Question once. |
| Toolchain | Node.js, pnpm, TypeScript | Nothing. |

System itself builds only:

- the Work ledger and controller;
- Artifact identity and provenance;
- the binding of a Verdict to its exact subject;
- Approvals;
- recovery.

See [Component Boundaries](component-boundaries.md) and the [ADRs](../decisions/README.md)
for ownership, accepted decisions, open proposals and qualification evidence.
