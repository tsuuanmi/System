---
summary: What a component, a composition, a package and a plugin are, which package holds which responsibility, and who may grant an Approval
related: ["[[docs/architecture/system-architecture]]", "[[docs/architecture/development-phase]]", "[[docs/architecture/authority]]", "[[packages/README]]"]
---
# Component boundaries

## Four different boundaries

| Term | Question it answers |
| --- | --- |
| **Component** | Who owns this responsibility and its contract? |
| **Composition** | Which implementations are connected in this running Host? The composition root wires them |
| **Package** | Where is code built, imported or distributed? |
| **Plugin** | Which implementation connects at a port, and with what lifecycle? |

They do not map one to one. Being a plugin, or a process of its own, grants no authority and proves no isolation.

## Placement

What a package owns in full is in the [package index](../../packages/README.md).

| Responsibility | Package | What it may not do |
| --- | --- | --- |
| The operations of a client | `api` | It is a contract, no Host |
| The ways to a Host | `mcp`, `cli`, both made from the table of `api` | Grant or record an Approval |
| Admission, the Work controller and its ledger | `work` | Be replaced by a Worker plugin |
| Immutable evidence and where it came from | `artifacts` | Take an ID for a permission |
| Starting, readiness, stop, install and update | `host`, the composition root | Keep a second controller |
| Carrying out an Attempt | `runtime` for command-line Workers, `website` for website sessions | Own the record of an Attempt |
| The Check, quotations, the limits of a case | `verification` | Grant an Approval or publish |
| Refs, worktrees and exact capture | `git` | Load extensions or need publication credentials |
| Declared Schedules | `schedule` | Plan, queue or keep a ledger |
| Results, findings and insights of research | `research` | Stand for the evidence, which the Works stay |
| A finding carried to a draft pull request | `evolution` | Choose a finding or merge |
| The dashboard, and the button that merges | `ui` | Ask System for a change; it writes only Schedules, their Questions and labels of Accounts |
| Whether a pull request meets the merge rule | `gate` | Write or merge |
| Merging what the gate allows | `merge` | Decide |
| Research results in private repositories | `reports` | Write to a public repository, or merge |
| Other outside effects | None yet | Act without an Approval for the exact destination and subject |

A Workflow is data: a versioned file in `packages/work/workflows`. It asks for capabilities and turns none on: it gets no credential, installs nothing, opens no network and authorizes no effect.

Isolation is held in three places: the sandbox of a Worker's commands is that of its command line, set in `runtime`; the containment of the Check is built by `verification`; the framework's own `sandbox` row is off. A worktree is no sandbox.

## Who may grant an Approval

Only the Operator. A Coordinator, a Worker, a Schedule and a client can at most carry an Approval to where it is used.

| What is approved | How the Operator approves | Who acts on it |
| --- | --- | --- |
| A merge into `dev`, or a batch of them | An answer to a Coordinator, or a standing rule, [recorded](../operations/work-and-clients.md#record-an-operators-answer) | The Coordinator or, under a standing rule, the [merge program](../../packages/merge/README.md) |
| A merge of exactly the head shown | The [button on the dashboard](../../packages/ui/docs/approve-a-merge.md) | The [command](../../packages/ui/docs/merge-command.md) it calls |
| A release, or a step on the installed Host | An answer to a Coordinator | The Coordinator, or the Operator |

In the [Development phase](development-phase.md) these are rules, not barriers: a process with the Operator's access on the Host's machine could run the command itself ([who can reach the dashboard](../../packages/ui/docs/who-can-reach-it.md)).

## Composition

The Profile lists the rows, and the framework loads those that are enabled. A missing required part blocks readiness; a missing optional one does not stop other Work. Six facts are kept apart: a part can be installed, enabled, ready, able, proven in this environment, and authorized for this Task. None follows from another.

A capability that is missing is reported at admission, or the Work is held with evidence when it goes away later. No implementation is swapped in silently. Drain the running Attempts before you remove one.

## Dependency direction

Contracts import no client SDK, provider or storage. Adapters depend on contracts, never on each other's inside. Only the composition root knows the implementations. The [layers](../../packages/README.md#layers) are held by a test.

Split a package only for a dependency, lifecycle, distribution or trust boundary of its own. A stand-in proves a contract, not the real integration.
