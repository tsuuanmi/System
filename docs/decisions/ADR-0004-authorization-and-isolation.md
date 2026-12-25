---
id: ADR-0004
type: decision
status: accepted
date: 2026-12-25
summary: "Keep protected operations separate from untrusted Work and candidate code."
related: [operations/execution-and-portability, ADR-0009]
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

The exception is a Check. One on another machine that stays silent past its deadline, gives no clean result or does not pass is run again on the Host's own machine before the first run has settled. The Host takes one result for an Attempt, so a late result is never read. A second run is harmless because a Check is to write nothing outside its own checkout, which only [its containment](../../packages/verification/README.md#what-the-containment-enforces) enforces. Only a pass is taken from another machine, because a difference between the machines can make a Check fail. A pass that only a difference allows stays possible, so a machine gets no Check when the first two numbers of its git version, or the first of its Node version, are not the Host's. The peer is verified by a pinned SSH host key. How it works is in the [verification package](../../packages/verification/README.md#checks-on-other-machines).

A Worker's Attempt has no such exception, because it may write what its Worker decides. An Account of Claude Code can name a machine, and its Attempts for the repositories listed there run on it. The Host writes down the target machine before the first send, and sends again only under the same Attempt ID, so a lost answer cannot start an Attempt twice. An address can come to lead to another machine, so each has an ID of its own, which the Host writes down with the target and names in every request about the Attempt: a machine with another ID refuses it, and that says nothing of the Attempt. From then on only that machine's answer ends the Attempt: lost contact is waited out, and a later Host asks the same machine. Before the first send, a machine that is away or unable means a run on the Host's own machine. The change is taken as one commit on the pinned base or refused, and the Host keeps the only record. The Account's token goes to that machine for each Attempt and is written to no file, so naming a machine is the operator's grant of that login to it. It is sent again only where that machine has just answered; an address that changes in that moment still takes it to another one, whose program drops it. How it works is in the [Runtime package](../../packages/runtime/README.md#an-attempt-on-another-machine).

Qualify each platform and mode separately. A macOS Worker pass is not Linux verification or native Host support. Test the exact transport, isolation, denial, credential containment, safe interruption and cleanup.

### Not built

- A boundary that keeps a Worker or a Coordinator from the operator's own access while the sandbox is off: until then the limits on their authority are rules, and what is kept from a Worker is no boundary ([ADR-0009](ADR-0009-development-phase.md)).
- An executor for Effects other than publishing a Work's candidate or its comment, with an Approval for each.
- Attempts of Codex on another machine, and a choice of machine by load.

## Consequences

In the Development phase ([ADR-0009](ADR-0009-development-phase.md)) the isolation above is not yet proven: the sandbox is a setting, and where it is off Workers and candidate Checks have the operator's own access. The limits on authority hold as rules, which nothing enforces: an ordinary Coordinator or Worker may not grant approval, change its own permissions or publish directly to a protected target. Restrict the scope to approved workspaces that hold nothing sensitive. Before sensitive Work is admitted, turn the sandbox on and prove the isolation on the target environment, with a safe offline rejection fixture.

Explicitly qualified post-install checks are a separate release stage, not permission to run arbitrary candidate code against production.

## Changes

- 2026-12-23: by the operator's decision, isolation is proven before sensitive Work ([ADR-0009](ADR-0009-development-phase.md)), and the Development phase had no sandbox; the line of 2026-12-25 replaces that second part.
- 2026-12-23: a silent Check on another machine may run again before it has settled, and only a pass is taken from there, so that no Work depends on a machine that is only there to help.
- 2026-12-24: the operator accepted this record.
- 2026-12-25: the sandbox is a setting in the Development phase, no longer absent from it, because the Host that carries Works runs with it on ([ADR-0009](ADR-0009-development-phase.md#decision)); the isolation still counts as not proven.
- 2026-12-25: Attempts of Claude Code may run on another machine that the operator names, under the rules this record had set for it, so that the Host's machine does not bound how many Works run.
