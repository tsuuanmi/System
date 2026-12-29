# Go back to the release before

"The update" is [step 4 of the release](SKILL.md#4-move-main-update-the-host).

**The new release does not come up.** `system update` has already gone back. Rule out
[a slow start](../../../docs/operations/when-something-fails.md), then do steps 6 to 9 of the update and report the reason it
printed.

- An update interrupted after the switch has not gone back: [do it by hand](../../../docs/operations/update.md), then the same
  steps.
- Only when the older release cannot read the store, so that no Host answers in step 6, begin at step 4 below.

**The new release runs and misbehaves.** Go back by hand, and say so:

1. Do step 3 of the update, with every Schedule set aside, and wait for `works.running` 0. Make no backup: it could remove the
   one made before the update.
2. Take out the settings that [close the way back](../../../docs/operations/what-closes-the-way-back.md).
3. `system update --to <previous commit>`. On `"restarted": true` the older release opened the store: restore nothing and go to
   step 5. On `"restarted": false`, have whoever started the Host restart it on that release, unless it runs it already, and go
   to step 5 once `system host status` is `ready` with that `root`.
4. Only when the older release does not come up because it cannot read the store, do steps 1 to 5, not 6, of
   [Go back with a backup](../../../docs/operations/go-back-with-a-backup.md), with the backup noted in step 4 of the update.
   After any other failure restore nothing: report the reason.
5. Only now steps 6 to 9 of the update, in step 9 the Schedules before the timer: a restore after them would lose what was
   submitted. Before you submit a repair, read what an older release
   [does not give it](../../../docs/operations/what-closes-the-way-back.md).
