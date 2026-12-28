---
status: draft
summary: What a component, a composition, a package and a plugin are, which package holds which responsibility, and who may grant an Approval
related: ["[[docs/architecture/system-architecture]]", "[[docs/architecture/development-phase]]", "[[packages/README]]", "[[docs/decisions/ADR-0001-control-plane-boundaries]]", "[[docs/decisions/ADR-0004-authorization-and-isolation]]", "[[docs/decisions/ADR-0006-replaceable-worker-runtimes]]", "[[docs/decisions/ADR-0008-mcp-tasks-events-and-operator-approval]]"]
---
# Component boundaries

The [architecture views](system-architecture.md) show how responsibilities work together. This page
says which package holds each. What a package owns in full is in the [package index](../../packages/README.md).

## Four different boundaries

| Term | Question it answers | Example |
| --- | --- | --- |
| **Component** | Who owns this responsibility and its contract? | The Work Controller admits Work; the Work Ledger keeps its transitions |
| **Composition** | Which implementations are chosen and connected in this running instance? | A Host with one ledger, an Artifact store and a CLI Worker adapter. The **composition root** wires them |
| **Package** | Where is code built, imported or distributed? | `work` holds the controller and the ledger |
| **Plugin** | Which implementation connects at a port, and under what lifecycle? | A Worker, named by a row of the [Profile](development-phase.md) |

They do not map one to one. A component can span packages, and a package can hold components and
adapters. Not every adapter is a plugin: fixed wiring to an interface is enough until a choice or a
lifecycle of its own is needed. Neither being a plugin nor running as a process of its own grants
authority or proves isolation.

## Placement

| Responsibility | Package | What it may not do |
| --- | --- | --- |
| The operations of a client: requests, results, errors | `api` | It is a contract, no Host |
| The ways to a Host | `mcp`, `cli`, both made from the table of `api` | Grant or record an Approval |
| Admission, policy, the Work Controller and the Work Ledger | `work` | Be replaced by a Worker plugin |
| Immutable evidence and where it came from | `artifacts` | Take an ID for a permission to read or export |
| Starting, readiness, stop, the install and its update | `host`, the composition root | Keep a second controller |
| Carrying out an Attempt | `runtime` for the CLI Workers, `website` for website sessions | Own the record of an Attempt, which is `work`'s |
| The Check, quotations, the limits of a case | `verification` | Grant an Approval or publish |
| Refs, worktrees and exact capture | `git` | Load extensions or need publication credentials |
| Declared Schedules | `schedule` | Plan, queue or keep a ledger |
| Results, findings and insights of research | `research` | Stand for the evidence, which the Works stay |
| A finding carried to a draft pull request | `evolution` | Choose a finding or merge |
| The dashboard, and the button that merges | `ui` | Ask System for a change; it edits only the Schedules and their Questions |
| Whether a pull request meets the merge rule | `gate` | Write or merge |
| Merging what the gate allows | `merge` | Decide |
| Research results in private repositories | `reports` | Write to a public repository, or merge |
| Effects outside, such as a publication | Not there: a later `effects`, turned on by itself | Act without an Approval for the exact subject |

A **Workflow** is data: a versioned YAML file in `packages/work/workflows`, checked before `work`
pins it. It asks for capabilities and turns none on.

**Isolation** is held in three places. The sandbox of a Worker's commands is that of its CLI, by the
setting `sandbox` of its row in `runtime`. The containment of the Check is built by `verification`.
The row `sandbox`, DSH's own plugin, is in the Profile but off. A worktree is no sandbox.

## Who may grant an Approval

Only the Operator grants an Approval. A Coordinator, a Worker, a Schedule and a client
grant none for the Operator; a client can at most carry the Operator's to where it is used.

| What is approved | How the Operator approves | Who acts on it |
| --- | --- | --- |
| A merge into `dev`, or a batch of them | An answer to a Coordinator, or a standing rule given beforehand, [recorded](../operations/work-and-clients.md#record-an-operators-answer) | The Coordinator or, under a standing rule, the [merge program](../../packages/merge/README.md) |
| A merge into `dev` of exactly the head shown | The [button on the dashboard](../../packages/ui/README.md#approve-a-merge-on-the-page) | The [command](../../packages/ui/README.md#merge-what-the-operator-approved) it calls |
| A release, or a step on the installed Host | An answer to a Coordinator | The Coordinator, or the Operator |

Nothing enforces this in the [Development phase](development-phase.md): the
command does not know who runs it, and a process with the Operator's access on the Host's
machine could run it, or `gh`. That only the Operator's own Tailscale login can approve on
the dashboard is held by the dashboard's server, over its socket
([what can still reach it](../../packages/ui/README.md#what-can-still-reach-it)).

## Composition and lifecycle

The DSH Profile declares the intended composition; DSH on Cordis loads and
wires enabled rows. System adds no plugin framework or discovery beyond the
Profile. The wired, ready composition can differ from what was requested.
A composition selects required and optional
implementations; it validates dependencies and reports availability. Missing required
dependencies block readiness; absent optional capabilities do not stop unrelated Work.

Track separate facts: **installed**, **enabled**, **ready**, **qualified**, and
**authorized for this Task**.
Installation makes code available; configuration selects it; a health check
establishes current readiness. Qualification records what has been proven in the
target environment and use case. Only policy grants the scoped action. Disabled
implementations neither initialize nor advertise a capability: that is what a
disabled row in the Profile means. An authorized Account, available quota or successful probe alone is not consent.
A missing required capability is reported before admission, or held with evidence if
it becomes unavailable after admission. Do not silently substitute an implementation.

A Workflow is per-Work configuration. The Host pins its resolved definition and
approved policy at admission. A composition change may affect later availability,
but cannot rewrite the pinned acceptance criteria or replay an uncertain effect.
Drain and reconcile in-flight Attempts before removing or switching their implementation.

## Dependency direction

Domain contracts do not import client SDKs, providers, storage implementations
or process layout. Adapters depend on contracts, not on each other's private
implementation. The composition root is the place that knows which concrete
implementations to use. An MCP task projection is a view of Work, not another
ledger. A Schedule remains a Coordinator under the operator's declared rules.

Split a package only for a distinct dependency, lifecycle, distribution or trust
boundary. Compare reuse and small adapters on pinned end-to-end tasks. Document
exact capabilities, timeout and cancellation, failure and recovery, authorized
effects and rollback. A mock proves a contract, not the real integration.

See [ADRs](../decisions/README.md) for accepted decisions and proposals, and
[operations](../operations/README.md) for qualification.
