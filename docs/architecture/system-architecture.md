---
status: draft
summary: Logical architecture for durable Work, evidence, authority and recovery, and the stack System reuses.
related: ["[[docs/decisions/ADR-0001-control-plane-boundaries]]", "[[docs/decisions/ADR-0009-development-phase]]", "[[docs/architecture/component-boundaries]]", "[[docs/decisions/ADR-0002-pin-work-and-evidence]]", "[[docs/decisions/ADR-0003-host-and-caller]]", "[[docs/decisions/ADR-0004-authorization-and-isolation]]", "[[docs/decisions/ADR-0005-verified-integration-and-release]]", "[[docs/decisions/ADR-0008-mcp-tasks-events-and-operator-approval]]"]
---

# System Architecture

Proposed architecture. System owns Work, evidence, authorization and recovery.
Coordinators coordinate with the operator; execution tools do not own Work or
decide whether it is accepted. System builds on DSH and Cordis for composition
and on the MCP SDK at the client boundary ([Stack and reuse](#stack-and-reuse));
Work, evidence, authority and recovery remain System's own and independent of
them.

These views show the design, not what runs. Of what they show, three things are not there: a Worker
on a local model, the operator's Approval of an exact request and the policy on it, and an Effect other than the draft
pull request and the comments that the Host publishes. The planner is a role that a person or a session can take, no part of System. What is on
today is in [the Development phase](development-phase.md), and what each package does in the
[package index](../../packages/README.md).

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

Claude Projects is an example, not a required provider.
The planner offers advice; it does not admit Work,
approve results or dispatch Workers. The Coordinator can submit directly without it.
System dispatches only when capability, data access, environment and authority
match. Each execution path in the diagram is a candidate, not proof of support.

## Logical components

The component view zooms in on the Host. Solid arrows show interactions;
the boxes are responsibilities, not separate processes. The [placement map](component-boundaries.md#placement) shows which package holds each part.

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
The Host fires declared Schedules ([schedule](../../packages/schedule/README.md)). The Host can keep the lists of findings (the [`research`](../../packages/research/README.md) row) and does nothing with them by itself; what is sorted into them and chosen from them is the Coordinator's own program, outside the Host, which can be turned off, within the grant of [ADR-0003](../decisions/ADR-0003-host-and-caller.md#the-findings-loop). Except in the [fourth way](../decisions/ADR-0003-host-and-caller.md#the-findings-loop) of that grant, a finding that this program or a Coordinator started is carried by the Host to a draft pull request as one run ([`evolution`](../../packages/evolution/README.md)), while the operator has that row on. The Host resumes admitted Work; what else to do next is the Coordinator's.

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
In the [Development phase](development-phase.md),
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
  unaccepted evidence. Do not replace an Attempt until it is settled (but see
  [website turns on another machine](../decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability)) and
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

## Stack and reuse

System builds on DSH, Cordis and the official MCP SDK, and reuses an existing
tool before writing its own ([ADR-0001](../decisions/ADR-0001-control-plane-boundaries.md)).
The [package index](built-on.md) says what each package is built on
and what System adds; the catalog in `pnpm-workspace.yaml` is where a version is chosen.
[RES-0010](../research/RES-0010-dsh-0-3-stack-qualification.md) records what was
qualified, which does not include a Host that carries Work, and
[ADR-0009](../decisions/ADR-0009-development-phase.md) what an environment must prove
before sensitive Work.

See [Component Boundaries](component-boundaries.md) and the [ADRs](../decisions/README.md)
for ownership, accepted decisions, open proposals and qualification evidence.
