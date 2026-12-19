---
type: architecture
status: draft
summary: Responsibility boundaries carried from v1, without committing the new repository to its package layout.
related: [governance/documentation]
---

# Module boundaries

These are responsibilities to preserve, not packages already implemented or a
decision to reproduce v1's dependencies. The names in the table identify the
[historical package index](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/packages/README.md);
they do not prescribe the new source tree.

## State and evidence

| v1 package | Responsibility to retain | Outside the boundary |
|---|---|---|
| `work` | Compile pinned Workflow data and own the durable Work lifecycle, admission, authority and recovery. | Implementing Workers or producing their evidence. |
| `artifacts` | Store immutable typed results and content, and retain provenance. | Deciding access policy or whether a criterion passed. |
| `verifiers` | Check a pinned subject against explicit criteria and return reproducible evidence. | Mutating the subject, granting approval or publishing. |
| `effects` | Execute an authorized, recorded external change and reconcile uncertain outcomes. | Running the policy or treating an effect receipt as a Verdict. |
| `git` | Isolate repository access and detached worktrees; capture the exact tree or commit. | Authority to publish or select an integration policy. |

## Execution and composition

| v1 package | Responsibility to retain | Outside the boundary |
|---|---|---|
| `attempt` | Share lifecycle, cancellation, isolation, partial result capture and redaction. | Provider identity, quota or routing decisions. |
| `runtime-cli` | Translate supported CLI capabilities, invocation, output and quota into the Worker contract. | Choosing policy, owning Work or handling browser execution. |
| `runtime-web` | Keep browser-specific execution, session state and site adaptation optional. | Core dependency, access outside approved identity or required support everywhere. |
| `workflows` | Keep reusable Workflow and instruction definitions as versioned data pinned at admission. | Workflow compilation, scheduling or rewriting the state of existing Work. |
| `bundle` | Compose replaceable adapters explicitly with configuration and optional capabilities. | Domain logic inside the composition root. |

## Entry points and operations

| v1 package | Responsibility to retain | Outside the boundary |
|---|---|---|
| `host` | Run the process lifecycle and coordinate readiness, shutdown and release handoff. | Defining caller APIs or duplicating the Work controller. |
| `host-protocol` | Define versioned operation exchange and reconnect behavior at the caller boundary. | Host lifecycle or authority derived from a transport claim. |
| `mcp` | Adapt existing caller operations to the standard MCP SDK; keep Tasks projections of Work. | A second task store or authority delegated to client capabilities. |
| `cli` | Provide a thin command entry point and explicit feedback for holds, errors and detach. | Owning policy or a parallel Work API. |
| `schedule` | Apply policy as a deterministic caller with replayable admission and receipts. | A second queue, Work ledger or permission model. |
| `bootstrap` | Inspect readiness and propose configuration without admission or change. | Approving or writing the active policy. |
| `install` | Prepare and switch releases without taking ownership of Work state. | Process orchestration or implicit state rollback. |
| `doctor` | Diagnose readiness and check the integrity of stored references. | Repairing state or granting access. |
| `testing` | Assert boundaries using offline fixtures, plus isolated real Host integration tests. | Packaging live credentials or claiming fake-based tests verify a real provider. |

## Dependency rule

Contracts point inward; adapters depend on contracts, not on each other.
Composition is the place to choose implementations. Split a package only when
ownership, lifecycle, configuration or dependencies justify the boundary.
When source lands, keep its public entry point, tests and source-specific
documentation beside the implementation rather than duplicating them here.
