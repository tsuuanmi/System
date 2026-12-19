# Packages

These are package references, not a workspace manifest or an implementation claim.
Read [Component Boundaries](../docs/architecture/component-boundaries.md) for ownership and
dependency direction and the [component-to-package mapping](../docs/architecture/component-boundaries.md#proposed-placement). Each README separates intended use, design, acceptance evidence and
deferred work. Add source maps and runnable commands only after the corresponding source exists.

## Naming and package boundaries

Prefer a single lowercase word for each package. Name it for the responsibility it
owns, not a provider, platform, transport implementation or command spelling. Use
folders inside a package for adapters that have the same build and lifecycle.
A second package needs a real ownership, dependency, distribution or trust boundary. A composition can wire multiple components inside one package; a plugin is chosen through a supported port, not inferred from a package name.

**Recommendation:** Start with eight candidates: `api`, `artifacts`, `git`, `host`,
`mcp`, `runtime`, `verifiers` and `work`. Use `git` only for flows that require repository
evidence. Keep tests out of the published runtime. Treat this as a proposal, not a
requirement to create eight packages before the first useful Work.

| Current reference | Proposal | Why |
| --- | --- | --- |
| [`work`](work/README.md) | **Keep `work`** | Own the admission and recovery contract and the authoritative Work and Attempt records. |
| [`artifacts`](artifacts/README.md) | **Keep `artifacts`** | Keep immutable content, typed identity and provenance separate from Work and access policy. |
| [`verifiers`](verifiers/README.md) | **Keep `verifiers`** | Allow check implementations to be tested and replaced without changing authority or Work state. |
| [`host`](host/README.md) | **Keep `host`** | Own process lifecycle and the composition entry, not Task selection or duplicate state. |
| [`host-protocol`](host-protocol/README.md) | **Rename to `api`** | Name the shared caller contract, not a particular wire format. Keep client stubs and transport wiring internal until independently needed. |
| [`mcp`](mcp/README.md) | **Keep `mcp`** | The short name identifies the MCP server adapter and keeps the SDK out of the Host core. |
| [`git`](git/README.md) | **Keep `git`** | Preserve exact snapshot capture and worktree isolation from publication authority. |
| [`attempt`](attempt/README.md) + [`runtime-cli`](runtime-cli/README.md) | **Merge into `runtime`** | Share bounded process execution, cancellation and output capture. Keep the execution port provider-neutral; Work owns state and retry decisions. |
| [`bundle`](bundle/README.md) | **Merge into `host`** | Composition starts as an internal entry module; split it only if independently deployed entry points actually need it. |
| [`workflows`](workflows/README.md) | **Drop the separate package initially** | Keep versioned definitions as configuration distributed with the Host. Work resolves and pins them; neither definitions nor packaging own execution. |
| [`bootstrap`](bootstrap/README.md) + [`doctor`](doctor/README.md) | **Merge readiness and diagnostics into `host`** | Reuse the reporting surface without confusing repository readiness, live health and config approval. No automatic repair or config writes. |
| [`testing`](testing/README.md) | **Drop the separate package initially** | Keep real tests and fixtures in a test-only tree when implementation starts. Split shared test support only when reused. |
| [`runtime-web`](runtime-web/README.md) | **Omit initially; optional `browser` later** | No browser dependencies, login or background activity in the initial build. Only add a permitted capability gap, default off, after isolated and authorized qualification. |
| [`cli`](cli/README.md) | **Defer general CLI parity** | MCP is the primary caller integration. Keep a minimal trusted operator route for approval and recovery when MCP is unavailable. |
| [`install`](install/README.md) | **Defer `install`** | Start with a reproducible run. Add independent install, upgrade and compatible rollback when there is a distributable release. |
| [`schedule`](schedule/README.md) | **Defer `schedule`; off if introduced** | Reuse an approved timer as a caller. Do not add a second scheduler or Work store; prove duplicate-safe admission first. |
| [`effects`](effects/README.md) | **Defer external writes; off if introduced** | Keep the effect port separate from Git and callers. Enable an adapter only for exact-subject approval and proven retry/reconciliation behavior. |

## Acceptance before changing the layout

- **One durable Work:** Repeat a submission after a lost reply and restart. Reopen the
  same Work and Artifact, with one admission and no duplicate dispatch. An uncertain
  earlier Attempt must stay held through a second restart.
- **Independent evidence and authority:** Reject a wrong-subject Verdict and an
  unprivileged approval. A checked Git tree does not grant write credentials.
- **Configuration and compatibility:** Pin Workflow and policy at admission. A change
  affects only new Work, and named configurations still resolve after packaging changes.
  Do not remove aliases or adapters until reference checks and supported recovery pass.
- **Optional features:** Test provider support, session isolation and authorized
  readback before loading a browser adapter. Test the exact release and compatible
  rollback before enabling installation automation. Test a lost mutation reply and
  unknown outcome before enabling effects.

No directory is renamed or removed by this proposal. Keep these references until the
target layout is approved.
