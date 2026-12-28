---
summary: What `host backup` copies and leaves out, where it puts the copy, and why a run fails
covers: [packages/host/src/backup.ts]
related: ["[[packages/host/docs/after-a-restore]]", "[[packages/host/docs/host-home]]", "[[docs/operations/recovery-and-releases]]"]
---
# Backup

Part of [host](../README.md). Code: `src/backup.ts`.

```sh
system backup [--to <directory>] [--keep <n>]    # from a checkout: pnpm host backup
```

It runs whether or not a Host serves, and asks it nothing. **A copy on the disk of the home does not survive the loss of that disk**: name another one with `--to`. The setup guide has the [daily timer](../../../docs/operations/setup.md#back-up-every-day).

1. **Destination.** `--to`, or `<home>-backups`. Each backup is a directory of it, named by its UTC time, that only its owner can read.
2. **Logins.** It finds every login, to leave it out, and looks again after the Schedule state and after the store.
3. **Copy.** The Schedule state; then `projects/`, `cordis.patch.yml` and `reports.yml`; then the store, with SQLite's online backup; then the attachments. In this order each file that a record names is in the copy, and a Firing meanwhile finds its Work again, unless its Question or settings [were edited meanwhile](after-a-restore.md).
4. **Check.** The store passes SQLite's integrity check. The file of every Artifact that no [cleaning](../../research/README.md#what-cleaning-removes) removed has its recorded size and SHA-256.
5. **Done.** Only now the copy gets its name. The newest `--keep` backups of this home stay, 7 by default.

## What it prints

`{"path", "works", "artifacts", "bytes", "notIncluded", "leftOut"}`. `bytes` counts shared files too. `notIncluded` says what to sign in to after a restore. `leftOut` names the paths left out of the copied entries: logins, links that are not kept, and files that vanished. An entry that was never there is not named.

`backup.json` in the backup names the home and, as `release`, the commit of the code that made it. A [restore](../../../docs/operations/recovery-and-releases.md#back-up-and-restore) needs that release or a newer one. The field is absent when git does not tell the commit.

## What is not in it

- **A login**: `.credentials.yaml` and `accounts/`, also through a link, under another name, or renamed while the backup runs.
- What [the Host home](host-home.md) marks "No".
- A link below a copied entry, unless its target is copied too: then it is made again as a relative link. An entry that is itself a link is followed, the store included.

**Some logins are not recognised.** Keep none in a copied entry:

- one whose text was written to another file;
- one that takes the place of a file at the instant that file is copied;
- one first saved while the backup runs and then moved or linked into a copied entry;
- a file that a link among the logins first leads to while the files are being copied, or only between two of the looks.

A login is known by its inode number and time of birth. On a file system that does not tell that time, a file with the number of a login is left out.

## Why it fails

A failed run makes no copy and leaves every older one. The next run removes what a killed one left, `.system-backup-partial-<time>`.

| You see | What to do |
| --- | --- |
| The destination is inside the home, or contains it | Name a directory beside it: one wrong deletion must not take both |
| It belongs to another user, or others may write in it | Make your own, or run the `chmod` of the message |
| The disk keeps no modes or links | Name a directory on another disk |
| The copy does not hold what its records name | The message names the Artifacts |
| `could not remove` on stderr | No failure: the copy was made, and later runs try again |

## What stays

- Only a complete backup of this home counts for `--keep`: a directory of the user who runs the command, with a store and a whole `backup.json`. Anything else in the destination stays, a backup of another home included.
- An older one goes only after a new one passed.
- An attachment that equals that of the newest backup is a hard link to it, never to the live home.
