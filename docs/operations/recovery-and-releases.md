---
summary: What to do first when something was interrupted, and the steps of a release or rollback
related: ["[[docs/operations/setup]]", "[[docs/operations/work-and-clients]]", "[[docs/decisions/ADR-0009-development-phase]]"]
---
# Recovery and releases

Use the original Work, Artifact and effect records. Never infer that a request is safe to repeat just because no response arrived. This is the intended operating contract: not every step has been tried.

## Recover safely

| Situation | First action |
| --- | --- |
| Client disconnected | Reconnect and read the same Work: `system work show --work <id>` |
| Host unavailable or stalled | Tell an endpoint failure from slow Work, record the release and environment, and inspect redacted diagnostics before restarting. A Host that crashed is [started again by systemd](setup.md#install-the-host) a minute later, each time |
| Attempt interrupted by a Host stop | Follow the same Work ID; do not submit the Task again while it runs. [What becomes of it](after-a-host-stop.md) |
| External effect outcome unknown | Reconcile with the receiving system and the recorded effect identity before retrying. No duplicate publish, merge or notification |
| A Check gave no Verdict | Read the reason in `system work show --work <id>`. Do not count a skipped or unavailable Check as a pass |

Use a consistent snapshot of Work state, Artifact metadata and bytes, policy and referenced repository state. Restore to an isolated environment first. Read records back, verify referenced content and lineage, and report anything missing. An integrity check is not repair. A release rollback is not a state restore, and an older release needs proven read and write compatibility.

## Back up and restore

`system backup` makes the copy. [Restore a backup](restore-a-backup.md) has the steps, the logins it does not hold, and what to look at before the first start.

## Move the Host to another machine

[Move the Host](move-the-host.md): only one Host may serve the store.

## Release or rollback

In the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase) the one Check is a scoped integration gate, not release qualification or approval. The rehearsal of step 2 is not required for each Development merge; it still supplies necessary evidence when qualifying a release. A result without applicable proof stays unverified.

1. **Pin** the candidate, base and test subject, and inspect the required checks and their exact Verdicts. Keep pull request, integration and post-install evidence distinct. An earlier Verdict is only evidence for its own subject.
2. **Rehearse** the upgrade and rollback on a disposable Host. Verify both fresh startup and resumed Work, Artifact and Verdict readback after the change. Offline fake Workers can prove the control flow; they do not establish real-provider, production transport or production storage readiness.
3. **Obtain the required authorization** before publishing or switching a release. Preserve the previous release and snapshot, avoid starting new work during the handoff, then reconcile pending submissions and effects before resuming. If verification or compatibility fails, stop and report the specific blocker.

| To rehearse | Read |
| --- | --- |
| The commit, with one Work on each Runtime | [Rehearse a release](rehearse-a-release.md) |
| That it reads the Host's own records | [Open a copy of the store](open-a-copy-of-the-store.md) |
| That the release before reads what it writes | [Rehearse the way back](rehearse-the-way-back.md) |
| After the update, that the next one reads this one's records | [Remake the store of the previous release](remake-the-previous-store.md) |

On a machine, `system update` carries out the switch of step 3 for the Host's own code, and waits for the unfinished Works of a Host that the unit runs, going back too ([Update and go back](setup.md#update-and-go-back)). It is not the rehearsal of step 2: it switches code and proves nothing about records written by a newer release.
