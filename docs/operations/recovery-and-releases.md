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

**While the Work is running, do not submit the Task again.** The next Host that serves goes on with it, and the stopped step [opens again once](../../packages/work/docs/after-a-restart.md#the-step-that-was-stopped). A change step keeps what could be captured of its files as `change` ([read it](after-a-failure.md#read-a-kept-change)). There may be none: read the Attempt's reason. A text step keeps nothing. When the Work ends `failed`, read its reason, and submit the Task again with another key.

## Release or rollback

The [steps](../../.agents/skills/release/SKILL.md). The [Check](../architecture/development-phase.md) gates a merge; it does not qualify a release, so [rehearse it](rehearse-a-release.md) off the installed Host. **Obtain the operator's authorization before publishing or switching.** Keep the previous release and a backup, start no new Work during the switch, and reconcile pending submissions and effects before resuming. [`system update`](update.md) moves code, and neither proves nor restores records.
