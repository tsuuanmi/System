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

Remote machines are execution boundaries, not schedulers or ledgers. Verify peer identity, check capabilities before admission, and transfer only pinned inputs and bounded outputs. Grant repository data read-only per scope and step; do not inherit arbitrary paths, environment or profiles. A disconnected executor's result remains unknown until reconciled. No redispatch or released capacity until it has settled, with one exception.

A Check on another machine that stays silent past its deadline, gives no clean result, or does not pass, is run again on the Host's own machine before the first run has settled. The reason holds for Checks only: a Check writes nothing outside its own checkout, and the Host takes one result for an Attempt, so a second run is harmless and a late result is never read. The place on the other machine stays taken until the Check there is stopped or its own limit has passed. After a restart the Host asks each machine once to stop the Check, and goes on when that call ends without an answer: the next Attempt has another ID. Only a pass is taken from another machine: a command that failed or timed out there is run on the Host's own machine, and that result is the Verdict, because a difference between the machines can make a Check fail; a real failure costs a second run, a false one costs a Work. A pass that only a difference allows stays possible, so a machine whose git or Node is of another version gets no Check. The peer is verified by a pinned SSH host key; how it works is in the [verification package](../../packages/verification/README.md#checks-on-other-machines).

Qualify each platform and mode separately. A macOS Worker pass is not Linux verification or native Host support. Test the exact transport, isolation, denial, credential containment, safe interruption and cleanup.

## Consequences

In the Development phase ([ADR-0009](ADR-0009-development-phase.md)) the isolation above is deferred, authority is not: Workers and candidate Checks run without a sandbox, with the operator's own access, and an ordinary Coordinator or Worker still cannot grant approval, change its own permissions or publish directly to a protected target. Restrict the scope to approved workspaces that hold nothing sensitive. Before sensitive Work is admitted, turn the sandbox on and prove the isolation on the target environment, with a safe offline rejection fixture.

Explicitly qualified post-install checks are a separate release stage, not permission to run arbitrary candidate code against production.

## Changes

- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
- 2026-12-23: aligned the Consequences with ADR-0009, by the operator's decision: no sandbox in the Development phase, isolation proven before sensitive Work.
- 2026-12-23: a silent Check on another machine may be run again before it has settled, for Checks only, because a Check writes only in its own checkout and one result is taken for an Attempt; waiting would make a Work depend on a machine that is only there to help. Only a pass is taken from there, so that a difference between the machines fails no Work.
