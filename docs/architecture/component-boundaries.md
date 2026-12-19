---
type: architecture
status: draft
summary: Distinguish logical components, runtime composition, packages and plugins, and map responsibilities to candidate owners.
related: [architecture/system-architecture, ADR-0001, ADR-0004, ADR-0006, ADR-0008]
---

# Component Boundaries

The [architecture views](system-architecture.md) show how responsibilities interact.
This page maps them to candidate code owners. Neither the diagram nor a README
means that a package, plugin or deployment exists.

## Four different boundaries

| Term | Question it answers | Example |
| --- | --- | --- |
| **Component** | Who owns this responsibility and its contract? | The Work Controller admits Work; the Work Ledger keeps durable transitions and receipts. |
| **Composition** | Which implementations are selected, configured and connected for this running instance? | A Host uses one ledger, an Artifact store, a CLI Worker adapter and a verifier. The **composition root** is the entry point that wires them. |
| **Package** | Where is code built, imported or distributed? | Proposed `work` can contain both the controller and ledger components. A package can also expose a shared contract or CLI entry without being a plugin. |
| **Plugin** | Which implementation connects at a supported extension port and under what lifecycle? | A selected Worker or Verifier implementation may register at its port with declared capabilities, dependencies and lifecycle. It may be built in or packaged separately. |

There is **no one-to-one mapping**. A component can span packages, and a package can
hold components and adapters. A plugin may be required for one composition and absent
from another. Not every adapter is a plugin: fixed wiring to an interface is enough
until independent selection or lifecycle justifies an extension mechanism. Neither
being a plugin nor running in a separate process grants authority or proves isolation.

## Proposed placement

Package names below are candidates. The [package index](../../packages/README.md)
links to the current README references and tracks decisions to keep, combine or defer
them.

| Component or role | Candidate package or placement | Extension and authority |
| --- | --- | --- |
| Caller operation contracts | `api` | Typed requests, results, errors and receipts. Contract library, not a plugin, Host or transport requirement. |
| MCP and terminal entry points | `mcp`; minimal trusted operator path through `api`, general `cli` deferred | Caller adapters; clients cannot grant Approval. Prefer a trusted route that works when MCP is unavailable. |
| Host lifecycle, readiness and diagnostics | `host` | Startup, probes, drain and shutdown. Composition root initially lives here; no second Work controller. |
| Admission, policy and approvals, Work Controller and Work Ledger | `work`, with explicit internal boundaries | One owner for Work transitions. Policy validates effective authority on the exact subject. Do not make these authorities replaceable by a Worker plugin. |
| Artifact Store | `artifacts` | Immutable evidence and provenance. Storage implementations can be wired behind its contract; an ID does not confer read or export permission. |
| Attempt execution and Runtime Adapters | `runtime`: neutral execution port plus a supported CLI adapter | Runtime manages execution and cancellation; Work owns Attempt records and retries. Browser execution is absent initially and may become an explicitly selected `browser` plugin if qualified. |
| Verifier implementations | `verifiers` | A composition selects implementations behind a Verifier port. Results bind exact subjects and criteria; they cannot grant approval or publish. |
| Repository tools | `git` | A library for refs, worktrees and exact capture. No extension loading or publication credentials required. |
| Effect adapters | Deferred `effects`, separately enabled | Optional implementations behind the Effect port. Each execution needs independent approval, exact destination and subject, and reconciliation of uncertain outcomes. |
| Workflow definitions | Versioned configuration, validated and pinned by `work` | Data, not a package requirement or plugin loader. A Workflow requests capabilities; it does not activate or authorize them. |
| Scheduled submission, installation and test fixtures | Deferred `schedule` and `install`; test-only area | A timer calls `api`; installation is a distinct lifecycle operation; fixtures must not enter the production composition. |

## Composition and lifecycle

Start with explicit, static wiring. Do not introduce discovery or a plugin framework
for built-in implementations. A composition selects required and optional
implementations; it validates dependencies and reports availability. Missing required
dependencies block readiness; absent optional capabilities do not stop unrelated Work.

Track separate facts: **installed**, **enabled**, **ready**, **qualified**, and
**authorized for this Task**.
Installation makes code available; configuration selects it; a health check
establishes current readiness. Qualification records what has been proven in the
target environment and use case. Only policy grants the scoped action. Disabled
implementations neither initialize nor advertise a capability. An authorized Account, available quota or successful probe alone is not consent.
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
ledger. A scheduler remains a caller.

Split a package only for a distinct dependency, lifecycle, distribution or trust
boundary. Compare reuse and small adapters on pinned end-to-end tasks. Document
exact capabilities, timeout and cancellation, failure and recovery, authorized
effects and rollback. A mock proves a contract, not the real integration.

See [ADRs](../decisions/README.md) for proposed choices and
[operations](../operations/README.md) for qualification.
