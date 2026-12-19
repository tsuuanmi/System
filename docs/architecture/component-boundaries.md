---
type: architecture
status: draft
summary: Logical ownership and dependency boundaries for the Host and its adapters.
related: [architecture/system-architecture, ADR-0001, ADR-0004, ADR-0006, ADR-0008]
---

# Component Boundaries

These are proposed responsibilities, not package names or a deployment plan.
The [architecture views](system-architecture.md) show how the parts interact.

| Boundary | Owns | Does not own |
|---|---|---|
| Caller operations | Typed requests, response schemas and reconnect through one application contract | Work state, or authority inferred from a transport or UI prompt |
| Host lifecycle | Startup checks, readiness, drain and shutdown | Task selection, or a second Work controller |
| Work controller | Validation, admission, pinned Workflow execution, state transitions and recovery | Provider calls, check implementation, or publication credentials |
| Policy and approvals | Versioned policy, effective scope and decisions bound to exact subjects | Runtime identities or self-approval by callers and Workers |
| Work ledger | Durable transitions and command receipts | Evidence bytes, chat state or a second scheduler queue |
| Artifact store | Immutable typed content, provenance and input references | Setting export policy or deciding what passes |
| Attempt execution | Isolation, cancellation, partial output capture and redaction | Provider-specific authentication or acceptance |
| Runtime adapters | Authorized Account use, capability mapping, invocation, output and resource observations | Work identity, broadening scope or publishing directly |
| Verifier implementations | Checks against the exact subject and criteria; reproducible evidence | Modifying the accepted subject or authorizing an effect |
| Effect adapters | Recorded, authorized external changes and reconciliation | Issuing approval or interpreting a receipt as a Verdict |
| Workflow definitions | Versioned reusable steps and instructions | Enabling capabilities, selecting Items or mutating admitted Work |
| Composition | Explicitly wires configured implementations to stable ports | Domain decisions or a second registry per runtime |
| Repository tools | Isolated repository access and exact capture of tree or commit | Authority to merge or publish |

## Dependency direction

Keep domain contracts independent of client SDKs, providers, storage
backends and process layout. Adapters depend on contracts, not on each other.
The composition root selects implementations. Entry points map CLI and
official MCP SDK operations to the same caller contract; optional MCP Tasks
are views of Work, never another task store. A scheduler stays on the caller
side and does not receive privileged execution access.

Split a module only for a distinct responsibility, lifecycle, trust or
dependency boundary. Reuse an existing implementation when it preserves
the contract. Before replacing an adapter, compare it with the best existing
route on pinned end-to-end tasks. Test its isolation, supported capabilities,
timeout and cancellation, stale evidence, reconnect, uncertain effects and
rollback. A mock can prove a contract, not the real integration.

When source exists, keep its API and tests close to the implementation.
Use [ADRs](../decisions/README.md) to record consequential choices and
[operations](../operations/README.md) for runnable procedures.
