---
summary: Why a Schedule admits no Work after a restore, and the two ways out
covers: [packages/host/src/backup.ts]
related: ["[[packages/host/docs/backup]]", "[[packages/schedule/README]]", "[[docs/operations/recovery-and-releases]]"]
---
# After a restore

Part of [host](../README.md). [Back up and restore](../../../docs/operations/recovery-and-releases.md#back-up-and-restore) has the steps of a restore. **Afterwards sign in to every Account again**: a backup holds no login.

## A Schedule that stands still

It admits no Work at any due time, and its `reason` in `host.status` says `the key schedule/<name>/<number> already admitted Work <id> for a different request`.

A Firing between the copy of the Schedule state and that of the store is sent again after a restore. It gets the Work it has, if it asks the same as before. It asks something else when:

- later `projects/` or a later `cordis.patch.yml` were put back over those of the backup, or
- the Question or the entry of the Schedule was edited between those two copies, in either order with the Firing.

Either way out works:

- **A new name.** Give the Schedule a new `name` in the settings, and its directory `projects/<project>/schedules/<name>/` the same one. It starts with its first Question and new keys.
- **The old text.** Put the Question and the entry back as that Work was asked, until the next due time has passed. The Schedule gets that Work and goes on, and you can edit again. `system work show --work <id>` names the Task of that Work, which holds the text of the Question.
