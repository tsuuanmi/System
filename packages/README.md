# Packages

This is the canonical home of the package layout. Only [`host`](host/README.md)
exists, and only in part: the rest are targets, not an implementation claim. Each
package gets its README together with its code; the next ones come with the
end-to-end slice in [PLAN](../PLAN.md).
[Component Boundaries](../docs/architecture/component-boundaries.md) owns component
ownership, dependency direction, placement rules and the Profile rows with the events
that enable them; this page does not repeat them.

## Target packages

| Package | Owns | Plugin entries it contributes to the Profile |
| --- | --- | --- |
| `api` | The shared caller contract: typed operations, errors and receipts, with no fixed transport. A caller's identity claim is not proof of authority. | None; a contract library. |
| `artifacts` | Immutable Artifact identity, content and provenance. An ID grants no read or export permission. | None. |
| `git` | Exact Git identity, snapshots and isolated worktrees. A worktree is not a Sandbox and grants no merge or publication authority. | None; a library. |
| `host` | Host lifecycle (readiness, drain, shutdown), the composition root, readiness reports and redacted diagnostics. It keeps no second Work ledger. | None; it loads the Profile. |
| `mcp` | The MCP server adapter over `api`, keeping the MCP SDK out of the Host core. | None; fixed SDK wiring. |
| `runtime` | Attempt execution, cancellation and bounded output, and the CLI Worker adapters, Claude Code first. Work owns Attempt records and retries. | One Profile plugin entry per CLI adapter. It registers configured Workers through the shared contract, not a second registry. |
| `verifiers` | The Check runner and the Verifier implementations. They bind results to the exact subject and criteria; they grant no Approval. | `checks` and `verifiers`, two separate entries. |
| `work` | Admission, policy, Approvals, the Work Controller and the Work Ledger, with explicit internal boundaries. | None; an authority, not a replaceable plugin. |

The `sandbox` row of the Profile is DSH's own Sandbox plugin, reused; it is not a
System package.

## Where the separate v1 responsibilities go

| v1 package | Here | Why |
| --- | --- | --- |
| host-protocol | Renamed `api` | Name the caller contract, not a wire format. Client stubs and transport wiring stay internal until independently needed. |
| attempt, runtime-cli | Merged into `runtime` | They share bounded process execution, cancellation and output capture behind one provider-neutral port. |
| bundle | Merged into `host` | Composition starts as an internal entry module; split it only if independently deployed entry points need it. |
| bootstrap, doctor | Merged into `host` | One reporting surface, without confusing repository readiness, live health and config approval. No automatic repair or config writes. |
| workflows | Dropped as a package | The bundled Workflows (`develop`, `research`, `engineering`) are versioned configuration distributed with the Host; `work` resolves and pins them. |
| testing | Dropped as a package | Tests and fixtures live in a test-only tree next to the code; they never enter the production composition. |
| runtime-web | Deferred | Browser Workers and Accounts are omitted from the initial slice. Revisit them only after the qualification below; no browser dependencies, login or background activity before then. |
| cli | Deferred | MCP is the primary caller route. Keep a minimal trusted operator route for approval and recovery when MCP is unavailable. |
| install | Deferred | Start with a reproducible run; add install, upgrade and rollback when there is a distributable release. |
| schedule | Deferred | A timer is a caller of `api`, not a second scheduler or Work store. |
| effects | Deferred | External writes need their own exact-subject Approval and reconciliation of uncertain outcomes. |

## Naming and new packages

Each package is one lowercase word, named for the responsibility it owns, not a
provider, platform, wire transport or command spelling. A dedicated adapter may
use its standard name, as `mcp` does. Adapters with the same build and lifecycle
are folders inside a package. A second package needs a real ownership,
dependency, distribution or trust boundary; a plugin is chosen through a supported
port, not inferred from a package name.

## Before a deferred part is added

- **Browser Workers:** a permitted, measured capability gap; provider support,
  session isolation and authorized readback tested; selectable and off by default.
  Add a standalone `browser` package only if its dependencies, distribution or
  trust boundary require it.
- **Install automation:** a distributable release; the exact release and a
  compatible rollback tested. Rollback switches code, never restores or rewrites records.
- **Schedules:** duplicate-safe admission shown for a lost reply; the schedule
  position advances only after a matching Work receipt.
- **Effects:** exact-subject Approval enforced; a lost mutation reply and an unknown
  outcome reconciled without a repeated external change.
