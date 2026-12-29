---
summary: What to do first when something was interrupted, what a Host stop does to a running Work, and the steps of a release
related: ["[[docs/operations/after-a-failure]]", "[[packages/runtime/docs/after-a-restart]]", "[[docs/architecture/development-phase]]"]
---
# Recovery and releases

## Recover safely

Never infer that a request is safe to repeat just because no response arrived.

| Situation | First action |
| --- | --- |
| Client disconnected | Reconnect and read the same Work: `system work show --work <id>` |
| Host unavailable or stalled | [Read its log](when-something-fails.md) before restarting |
| Host stopped or killed | Follow the same Work, [as below](#after-a-host-stop) |
| Outcome of an outside effect unknown | Look at the receiving system and the recorded effect before retrying. |
| A Check gave no Verdict | Read the reason in `system work show`. A skipped or unavailable Check is not a pass |
| Store lost or damaged | [Restore a backup](restore-a-backup.md), first to an isolated environment: read records back, open the Artifacts they name, and report what is missing. An integrity check repairs nothing |

## After a Host stop

**While the Work is running, do not submit the Task again.** The next Host that serves goes on with it. The Attempt is `cancelled`, or after a killed Host `lost`, once its processes have stopped. A change step keeps the files it had written as `change` ([read it](after-a-failure.md#read-a-kept-change)), or its reason says why not. A text step keeps nothing.

The step then opens again **once**:

- a change or a text for another Worker that offers it, a change from the latest kept one or else from the Work's base;
- a review or repair inside a `development` Work for any Worker;
- a [citation step](../../packages/verification/docs/citations.md) or a [program step of an Engineering Work](judge-a-running-system.md) for the same one;
- a Check on the same candidate.

It fails at the second such stop, when no Worker can take it, when an engineering case does not let its `faults` run again, or when it reached [its time limit](../../packages/work/docs/run-an-attempt.md#the-time-limit) twice. That ends the Work `failed`, unless the step is of a pool that goes on without it. **Then** read its reason, and submit the Task again with another key.

## Release or rollback

The [Check](../architecture/development-phase.md) gates a merge; it does not qualify a release.

1. **Pin** the candidate, and read the Verdicts of its required checks. A Verdict is evidence only for its own subject.
2. **Rehearse**, off the installed Host: [one Work on each Runtime](rehearse-a-release.md), [that it reads the Host's records](open-a-copy-of-the-store.md), and [that the release before reads what it writes](open-a-copy-of-the-store.md#rehearse-the-way-back).
3. **Obtain the operator's authorization** before publishing or switching. Keep the previous release and a backup, start no new Work during the switch, and reconcile pending submissions and effects before resuming. If verification or compatibility fails, stop and report what blocks.

[`system update`](update.md) makes the switch, going back too. It moves code, and neither proves nor restores records. After an update that stays, [remake the store of the previous release](remake-the-previous-store.md).
