---
summary: What `host backup` copies and leaves out, why a run fails, and how to mend a Schedule after a restore
covers: [packages/host/src/backup.ts]
related: ["[[packages/host/docs/host-home]]"]
---
# Backup

Part of [host](../README.md).

```sh
system backup [--to <directory>] [--keep <n>]    # from a checkout: pnpm host backup
```

It runs whether or not a Host serves. **A backup inside the home is lost with the home**: for a copy on another disk use `--to`. [Run it daily](../../../docs/operations/back-up.md).

1. **Destination.** `--to`, by default `<home>/backups`. Each backup is a directory there, named by its UTC time. Directories are made with mode 0700.
2. **Copy.** The Schedule state; then `projects/`, `cordis.patch.yml` and `reports.yml`; then the store; then the attachments. In this order the copy holds each file that a record names.
3. **Check.** The store passes an integrity check, and each Artifact's file has its recorded size and hash, unless a [cleaning](../../research/docs/cleaning.md) removed it.
4. **Done.** Only now the copy gets its name. The newest `--keep` complete backups of this home stay, by default 7. Older ones are deleted; anything else in the destination stays.

The output names under `leftOut` the paths left out. A [restore](../../../docs/operations/restore-a-backup.md) needs the `release` in `backup.json` or a newer one.

## What is not in it

- **Logins**: `.credentials.yaml` and `accounts/`, also through a link or under another name.
- Every other entry of [the Host home](host-home.md), such as `backups/`, `ui/`, `elsewhere/` and the releases.
- A note that got the file number of a login deleted while the backup runs. `leftOut` names it, and the next backup has it.
- A link below a copied entry, unless its target is copied too. An entry that is itself a link is followed, but not into `backups/`.

**Some logins are not recognised.** Keep none in a copied entry. These can get into the copy:

- the text of a login written to another file;
- a login that is moved, linked, first saved or put in the place of a file while the backup runs.

## Why it fails

A failed run makes no copy and leaves every older one. The next run removes the `.system-backup-partial-<time>` of a killed one.

- **The destination is refused**: name a directory of your own that no other user may write in, on a disk that keeps modes and links. It must not contain the home, and in the home only `backups/` and the directories below it may be named.
- **The copy does not hold what its records name**: look at the Artifacts that the message names.

## A Schedule that stands still

After a [restore](../../../docs/operations/restore-a-backup.md), **sign in to every Account again**. A Schedule may then admit no Work, with the `reason` in `host.status` that its key `already admitted Work <id> for a different request`. Its Question or its entry in the settings is not the one that this Work was asked with. Do one of these:

- **A new name.** Give the Schedule and its directory `projects/<project>/schedules/<name>/` the same new name. It starts with its first Question.
- **The old text.** Put the Question and the entry back as they were, until the next due time has passed. `system work show --work <id>` names the Task, and `system artifact read --artifact <id>` shows the Question in it. Then you can edit again.
