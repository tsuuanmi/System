---
id: ADR-0004
type: decision
status: proposed
date: 2026-12-20
summary: "Keep protected operations separate from untrusted Work and candidate code."
related: [operations/execution-and-portability, ADR-0009, RES-0004]
---

# Enforce operator authority at the execution boundary

## Context

Work may execute code supplied by a candidate without trusting it with the operator's credentials, approval authority or publication rights.

## Decision

An ordinary Coordinator and Worker cannot grant approval, change their own permissions or publish directly to a protected target. A worktree, UI prompt, identity claim or terminal presence is not enforcement. Use an actual credential, process or service boundary.

Treat executable candidate code as untrusted, including checks it may change. Default-deny access to the Host store, operator homes, credentials and privileged services; grant only the required workspace, tools, data and permitted network access. An environment that cannot enforce required isolation is unavailable, not an unconfined fallback.

The authorized effect executor persists intent before calling a remote service. Reconcile whether the effect was applied, absent or unknown before retrying. Preserve authorized partial output as unaccepted evidence on interruption where possible.

### Placement and portability

Remote machines are execution boundaries, not schedulers or ledgers. Verify peer identity, check capabilities before admission, and transfer only pinned inputs and bounded outputs. Grant repository data read-only per scope and step; do not inherit arbitrary paths, environment or profiles. A disconnected executor's result remains unknown until reconciled. No redispatch or released capacity until it has settled.

Qualify each platform and mode separately. A macOS Worker pass is not Linux verification or native Host support. Test the exact transport, isolation, denial, credential containment, safe interruption and cleanup.

## Consequences

In the Development phase ([ADR-0009](ADR-0009-development-phase.md)) the isolation above is deferred, authority is not: Workers and candidate Checks run without a sandbox, with the operator's own access, and an ordinary Coordinator or Worker still cannot grant approval, change its own permissions or publish directly to a protected target. Restrict the scope to approved workspaces that hold nothing sensitive. Before sensitive Work is admitted, turn the sandbox on and prove the isolation on the target environment, with a safe offline rejection fixture.

Explicitly qualified post-install checks are a separate release stage, not permission to run arbitrary candidate code against production.

## Changes

- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
- 2026-12-23: aligned the Consequences with ADR-0009, by the operator's decision: no sandbox in the Development phase, isolation proven before sensitive Work.
