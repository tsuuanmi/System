---
id: ADR-0004
type: decision
status: proposed
summary: "Keep protected operations separate from untrusted Work and candidate code."
related: [operations/execution-and-portability, RES-0004]
---

# Enforce operator authority at the execution boundary

## Context

v1 moved from procedural guardrails toward enforceable authorization and isolation. Its exact terminal and client confirmation mechanisms changed over time.

## Proposed decision

An ordinary caller and Worker cannot grant approval, change their own permissions or publish directly to a protected target. A worktree, UI prompt, identity claim or terminal presence is not enforcement. Use an actual credential, process or service boundary.

Treat executable candidate code as untrusted, including checks it may change. Default-deny access to the Host store, operator homes, credentials and privileged services; grant only the required workspace, tools, data and permitted network access. An environment that cannot enforce required isolation is unavailable, not an unconfined fallback.

The authorized effect executor persists intent before calling a remote service. Reconcile whether the effect was applied, absent or unknown before retrying. Preserve authorized partial output as unaccepted evidence on interruption where possible.

### Placement and portability

Remote machines are execution boundaries, not schedulers or ledgers. Verify peer identity, check capabilities before admission, and transfer only pinned inputs and bounded outputs. Grant repository data read-only per scope and step; do not inherit arbitrary paths, environment or profiles. A disconnected executor's result remains unknown until reconciled. No redispatch or released capacity until it has settled.

Qualify each platform and mode separately. A macOS Worker pass is not Linux verification or native Host support. Test the exact transport, isolation, denial, credential containment, safe interruption and cleanup. v1's Apple-silicon route was proposed, not qualified.

## Consequences

Build a safe offline rejection fixture before admitting real Workers. Explicitly qualified post-install checks are a separate release stage, not permission to run arbitrary candidate code against production.

## v1 sources

- [v1 ADR-0004](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0004-mvp-0-operating-decisions.md)
- [v1 ADR-0011](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0011-human-caller-needs-a-terminal.md)
- [v1 ADR-0016](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0016-the-gate-is-enforced-by-reachability.md)
- [v1 ADR-0023](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0023-the-sandbox-is-dshs-sandbox-local-with-a-local-patch.md)

- [ADR-0030 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0030-a-worker-reads-the-operators-data-paths.md)
- [ADR-0032 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0032-the-sandbox-hides-every-home.md)
- [ADR-0040 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0040-a-step-may-run-on-another-machine-over-ssh.md)
- [ADR-0047 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0047-a-machine-may-be-a-mac.md)
