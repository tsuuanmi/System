# Package Index

These directories contain README files only. They describe planned responsibility
boundaries, not installed packages, a committed dependency graph, or an implementation plan
requiring every package to exist. See [Component Boundaries](../docs/architecture/component-boundaries.md)
for the shared design rules.

## Naming proposal

Prefer lower-case kebab-case names for responsibilities. Keep familiar short domain
names when they are precise. Name adapters by their actual interface or execution
backend, not by vendor. Reserve `*-protocol` for a versioned wire protocol; use
`*-api` for a transport-independent application contract.

The folders below keep their existing labels for review. A proposed spelling does
not create another package, a compatibility alias or a migration commitment.

| Current directory | Proposed name | Why |
| --- | --- | --- |
| [`artifacts`](artifacts/README.md) | Keep | The responsibility includes identity, provenance and access, not just storage. |
| [`attempt`](attempt/README.md) | `attempt-execution` | Owns the execution lifecycle, not the Attempt record. |
| [`bootstrap`](bootstrap/README.md) | `repository-readiness` | Checks readiness and drafts setup; does not perform setup implicitly. |
| [`bundle`](bundle/README.md) | `composition` | Wires components together; not a distribution artifact. |
| [`cli`](cli/README.md) | Keep | The terminal entry point, not the Work backend. |
| [`doctor`](doctor/README.md) | `host-diagnostics` | Names the library's purpose; `doctor` can remain the CLI command. |
| [`effects`](effects/README.md) | Keep | Applies authorized external changes; no second policy or verifier. |
| [`git`](git/README.md) | Keep | This adapter is specifically for Git. |
| [`host`](host/README.md) | Keep | Owns Host startup, readiness, drain and shutdown. |
| [`host-protocol`](host-protocol/README.md) | `host-api` | CLI and MCP share a typed application contract, not a transport. Keep `host-protocol` only if it owns a versioned on-wire contract. |
| [`install`](install/README.md) | `installation` | Covers install, upgrade and rollback; does not own releases or Work state. |
| [`mcp`](mcp/README.md) | `mcp-server` | Serves System operations to MCP clients; not a generic MCP client library. |
| [`runtime-cli`](runtime-cli/README.md) | Keep | Names the CLI execution backend without tying it to a provider. |
| [`runtime-web`](runtime-web/README.md) | `runtime-browser` | Names browser execution, not a web server or HTTP API. |
| [`schedule`](schedule/README.md) | `scheduling` | Owns schedule-driven submission behavior, not the definition of one schedule. |
| [`testing`](testing/README.md) | Keep | Owns system-level tests as well as fixtures. |
| [`verifiers`](verifiers/README.md) | Keep | Contains check implementations; a reusable verification contract need not be a separate package. |
| [`work`](work/README.md) | Keep | Names the whole Work domain, not just its controller. |
| [`workflows`](workflows/README.md) | Keep | Names versioned Workflow definitions, not their execution engine. |
