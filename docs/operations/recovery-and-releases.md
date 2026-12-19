---
type: operations
status: draft
summary: Protect durable state, reconcile interrupted attempts and effects, and verify controlled releases.
decided-by: [ADR-0009]
related: [governance/documentation]
---

# Recovery and releases

Use the original Work, Artifact and effect records. Never infer that a request is
safe to repeat just because no response arrived.

## Recover safely

| Situation | First action |
|---|---|
| Caller disconnected | Reconnect to the same authority and follow the same Work ID from the last observed cursor. |
| Host unavailable or stalled | Distinguish endpoint failure from slow Work, record the release and environment, and inspect redacted diagnostics before restarting. |
| Attempt interrupted | Find durable outputs and determine whether the previous attempt has stopped. Resume under the recorded policy, or report lost output explicitly. |
| External effect outcome unknown | Reconcile with the receiving system and recorded effect identity before retrying. No duplicate publish, merge or notification. |
| Check inconclusive or Gate held | Compare the exact candidate and base, inspect the recorded reason and evidence, and leave approval to the authorized operator. Do not count a skipped or unavailable check as pass. |

Use a consistent snapshot of Work state, Artifact metadata and bytes, policy
and referenced repository state. Restore to an isolated environment first.
Read records back, verify referenced content and lineage, and report anything
missing. An integrity check is not repair. A release rollback is not a state
restore, and an older release needs proven read/write compatibility.

## Release or rollback

In the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase) the one Check is
a scoped integration gate, not release qualification or approval. The upgrade
rehearsal in step 2 is not required for each Development merge; it still supplies
necessary evidence when qualifying a release. A result without applicable proof
stays unverified.

1. Pin the candidate, base and test subject; inspect the required checks and
   their exact Verdicts. Keep pull request, integration and post-install
   evidence distinct. An earlier Verdict is only evidence for its own subject.
2. Rehearse the upgrade and rollback on a disposable Host. Verify both fresh
   startup and resumed Work, Artifact and Verdict readback after the change.
   Offline fake Workers can prove the control flow; they do not establish
   real-provider, production transport or production storage readiness.
3. Obtain required authorization before publishing or switching a release.
   Preserve the previous release and snapshot, avoid starting new work during
   the handoff, then reconcile pending submissions and effects before resuming.
   If verification or compatibility fails, stop and report the specific blocker.

On a machine, `system update` carries out the switch of step 3 for the Host's own
code: it boots the new release on a copy of the operator's settings before the
switch, verifies the Host on it afterwards and goes back to the previous release
when that fails ([Update and go back](setup.md#update-and-go-back)). It is not the
rehearsal of step 2: it switches code and proves nothing about records written by
a newer release.

For caller handoff, see [Use System through a caller](work-and-clients.md).
