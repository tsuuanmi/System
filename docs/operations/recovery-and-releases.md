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
| Client disconnected | Reconnect and read the same Work: `system work show --work <id>`. |
| Host unavailable or stalled | Distinguish endpoint failure from slow Work, record the release and environment, and inspect redacted diagnostics before restarting. A Host that crashed is [started again by systemd](setup.md#install-the-host) a minute later, each time. |
| Attempt interrupted by a Host stop | Follow the same Work ID. An Attempt or Check that fails once the Host was told to stop is recorded cancelled, not failed, unless its Account was unavailable or it had reached its time limit with a change. The next Host that serves goes on with the Work; `host check`, or a start that ends not ready, changes nothing of it. That Host confirms a killed Attempt's processes stopped before recording it lost; until then it holds its resources (of [a website turn on another machine](../decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability) it confirms only those on its own). A lost or cancelled Attempt of a change step keeps the files it had written as `change` ([read it](work-and-clients.md#read-a-failed-workers-change)), and its worktree and directory are removed; a text step keeps nothing. The capture has 3 seconds when the Host stops, and 30 after a killed Host, with 30 more for the removal ([why](../../packages/runtime/README.md#settlement-after-a-restart)). When nothing could be kept, the Attempt's reason says why and the step goes on all the same. A lost or cancelled Attempt reopens its step once, using another Worker where one offers the step (but a review or repair step inside a `development` Work may be taken by the same Worker), which starts from the latest change an earlier Attempt of the step kept or else from the Work's base, the same Worker for a [citation step](../../packages/verification/README.md#citation-workers) or a [program step](work-and-clients.md#judge-a-running-system) of an Engineering Work, or repeating the Check on the same candidate. It does not when the Attempt had itself reached its time limit after an earlier one of the step [reached it with a change](../../packages/work/README.md#an-attempt-that-reached-the-time-limit): the step then fails. A second such interruption of that step fails it, and so does the first where no other Worker offers a step that is neither of these nor such a review or repair step, or where the case does not let `faults` run again. A failed step ends the Work failed, unless it is of a pool that goes on without it. While the Work is running, do not submit the Task again; once it ended failed, read its reason, then submit the Task again with another key. |
| External effect outcome unknown | Reconcile with the receiving system and recorded effect identity before retrying. No duplicate publish, merge or notification. |
| A Check gave no Verdict | Read the reason in `system work show --work <id>`. Do not count a skipped or unavailable Check as a pass. |

Use a consistent snapshot of Work state, Artifact metadata and bytes, policy
and referenced repository state. Restore to an isolated environment first.
Read records back, verify referenced content and lineage, and report anything
missing. An integrity check is not repair. A release rollback is not a state
restore, and an older release needs proven read/write compatibility.

## Back up and restore

`system backup` (from a checkout, `pnpm host backup`) makes one directory for one
moment, opened and checked before it gets its name
([what it does](../../packages/host/README.md#backup); [run it every
day](setup.md#back-up-every-day)). A copy on the same disk does not survive the
loss of that disk: `--to <directory>` names another one, a directory of yours in
which nobody else may write.

The copy holds **no login**: neither `.credentials.yaml` nor `accounts/`
([what counts as a login, and what is not
recognised](../../packages/host/README.md#backup)). It does not hold the
repositories either, so a branch the Host never pushed lives only in its
repository.

To restore one:

1. **A Host to restore.** On a new machine, [install the
   Host](setup.md#install-the-host) first, with the repositories of the approved
   workspaces at the paths the settings name. Stop it:
   `systemctl --user stop system-host`. On a Mac `launchctl bootout` can return
   while the Host still ends, so run this block and begin step 2 only after it
   says that the job is gone:

   ```sh
   (
     sudo launchctl bootout system/system-host
     tries=0
     while launchctl print system/system-host >/dev/null 2>&1; do
       tries=$((tries + 1))
       [ "$tries" -le 60 ] || { echo 'system-host is still loaded after a minute: do not begin step 2' >&2; exit 1; }
       sleep 1
     done
     echo 'the job system-host is gone'
   )
   ```

   Stop the backup timer too
   (`systemctl --user stop system-backup.timer`), so that the backups you choose
   from are not pruned meanwhile; on a Mac stop its [job](setup.md#on-macos) with
   `sudo launchctl bootout system/system-backup`, which fails when none is loaded. Do not
   restart a Mac before step 5: its next start loads both jobs again. For a
   restore into another home, stop the Host of the old one too: [only one may serve the store](#move-the-host-to-another-machine).
2. **Move aside and copy.** Never leave an old `state.sqlite-wal` or
   `state.sqlite-shm` beside a restored store. Run this whole block: it sets the
   old files aside in a directory of its own, named by the time, then copies one
   backup into the home. If making the directory or moving any file fails, it
   stops before copying. Put the backup's directory name for `<time>`, inside the
   quotes: when no backup is there, nothing is moved. The block looks in `<Host home>-backups/`
   alone, so first copy a backup made elsewhere with `--to`, or one of another home, whole into
   that directory (`mkdir -p -m 700` it, then `cp -a`). The backup stays whole:

   ```sh
   (
     home=$(CDPATH= cd -- "${SYSTEM_HOME:-$HOME/.system}" && pwd) || { echo "no Host home there; nothing was moved" >&2; exit 1; }
     backup=$home-backups/'<time>'
     [ -f "$backup/backup.json" ] && [ -f "$backup/state.sqlite" ] || { echo "no backup in $backup; nothing was moved" >&2; exit 1; }
     old=$home-replaced/$(date -u +%Y-%m-%dT%H-%M-%SZ)
     cd "$home" && mkdir -p -m 700 "$home-replaced" && mkdir -m 700 "$old" &&
     for f in state.sqlite state.sqlite-wal state.sqlite-shm attachments cordis.patch.yml projects reports.yml schedules; do
       if [ -e "$f" ] || [ -L "$f" ]; then
         mv "$f" "$old"/ || exit 1
       fi
     done &&
     cp -a "$backup"/. "$home"/ &&
     rm "$home/backup.json"
   )
   ```

   A backup without `reports.yml`, such as one an earlier release made, puts none
   back, so the block leaves the home without the one it set aside: to keep those
   settings, copy `reports.yml` from the new directory in `<Host home>-replaced/`
   (`~/.system-replaced/` by default) back into the Host home. If the block is
   interrupted, run it again before the Host is started: what it set aside is then
   in two directories there.

3. **Sign in again**, for every Account the settings list and whose login is not
   in the home any more: each Claude Code token (`claude setup-token`) and each
   website token or cookie into `.credentials.yaml`, and each Codex login into its
   directory under `accounts/` ([Add an Account](setup.md#add-an-account)). On a
   new machine also sign in `gh`, and `claude` when the Host runs on your own
   login.
4. **Before the first start**, know that a Host continues the unfinished Works of
   its store, and that the store does not know what happened after the backup was
   taken. A branch or pull request made since then exists outside: reconcile it
   before anything is repeated. A continued development Work whose own branch was
   made since then ends as `failed` before a Worker starts, or at integration when
   the branch appears later; the branch is not moved. Its reason names the branch
   and the commit it is at. Read the result there, with its pull request if one was
   opened, and use it; or send the Task again with another `--key`, because the same
   key finds the failed Work. A Task sent again under the key of a Work the backup
   does not hold gets that Work's ID, so its branch may be there too, and it ends
   the same way. A backup holds no `elsewhere/`, the files that say which Attempts are
   on [another machine](../../packages/runtime/README.md#where-an-attempt-runs): the Host
   takes such an Attempt for one of its own, and its step can begin again while the first
   still runs there. A restore into the same home leaves the directory as it is; for another
   home, bring it from the old one if you can. Either way, see on that machine that no Attempt
   runs there before you start: the store does not know one that began after the backup.
   To read the records first with no Worker able to run, follow
   [Open a copy of the store](#open-a-copy-of-the-store) on a second copy.
5. **Start and look.** `systemctl --user start system-host`, on a Mac
   `sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist`, then
   `system host status` is `ready` and `system work list` names the Works; until the
   Host listens, which can take a minute or longer, they answer `not connected`: ask
   again. `ready` does not show a missing login: `system worker list` says `signed-out` for its Account
   only once the Host has asked it, as for a step. Then start the timer again (on a Mac that has its list,
   `sudo launchctl bootstrap system /Library/LaunchDaemons/system-backup.plist`). A Schedule whose `reason` there names a key already
   admitted for a different request [stands still until you act](../../packages/host/README.md#a-schedule-that-stands-still-after-a-restore).
   Any other Schedule counts on from the backup, so its next Firings get the Work IDs of those made after the backup. The
   [`reports` command](../../packages/reports/README.md#what-it-writes) and a [Round](work-and-clients.md#follow-research-on-a-round)
   take a result whose Work ID is already there (on a Round, with the same version of `research`) for delivered. Read
   the new answer with `system research show --work <id>`.

## Move the Host to another machine

A move is a [restore](#back-up-and-restore) on the new machine. **Only one Host
may serve the store:** the [Host's lock](../../packages/host/src/lock.ts) holds
within one machine only, so two copies would each continue the Works and fire the
Schedules.

1. **Prepare the new machine**, with the [prerequisites](setup.md#prerequisites),
   the [Host](setup.md#install-the-host) and the old one's time zone, in which a
   Schedule's `at` is read. It must run the old Host's release or a newer one:
   compare `root` in both `system host status` (it ends in `releases/<commit>`);
   `system update --to <commit>` installs the same one.
2. **Stop the timers that submit** on the old Host, such as the
   [reports one](../../packages/reports/README.md#run-it):
   `systemctl --user disable --now system-reports.timer`, then
   `systemctl --user stop system-reports.service` ends a run still going. From
   here on, neither you nor a session submits anything.
3. **Set the Schedules aside:** in `~/.system/cordis.patch.yml`, comment out the
   `schedules` list of the `schedule` row and write `schedules: []`. The comment
   goes into the backup. The Host applies this live: go on once `schedules` in
   `system host status` is empty and no `settings.reason` refuses the edit. A
   [run of a finding](setup.md#carry-findings-through-as-runs) submits by itself
   too: see that none does.
4. **Let the Works end:** wait for `works.running` 0 there, which counts
   publication tries in flight. `system work list` is not enough.
5. **Stop the old Host and its backup timer**
   (`systemctl --user disable --now system-host system-backup.timer`). On a Mac
   stop the Host for good with `sudo launchctl bootout system/system-host`, then
   `sudo rm /Library/LaunchDaemons/system-host.plist`: while that list is there, the
   next start of the Mac [loads the job again](setup.md#the-host-on-macos). Stop the
   [backup job](setup.md#on-macos) there with `sudo launchctl bootout system/system-backup`,
   then `sudo rm /Library/LaunchDaemons/system-backup.plist`. Then take
   the last backup with `system backup` and bring it to `~/.system-backups/` on
   the new machine.
6. **Bring by hand** what [a backup does not hold](../../packages/host/README.md#backup):
   your units and timers, and anything else you put in the home.
   Copy the repositories to the **same paths**: Works and the settings name
   absolute paths. The settings also name Accounts' commands (`command`, such as
   a Muse Account's `muse-cli`) and may open directories to Checks (`readable`,
   `writable`). Have each at its path, or correct it in `cordis.patch.yml` after
   step 7, which restores that file, and before the start.
7. **Restore** with [steps 1 to 3](#back-up-and-restore), signing in to every
   Account again.
8. **Size the new Host:** `slots` and `checks` on the `work` row
   ([config](../../packages/work/README.md#config)) are 1 each by default. Allow
   about 8 threads and 4 GB of memory for each Check of this repository: on a
   16-thread Linux workstation (2026-12-23, commit `32dd0cb`) a whole Check took
   210 s on 4 threads, 130 s on 8, 127 s on 12, and two at once on 12 took 168 s
   each with about 4 GB each.
9. **Start** with [steps 4 and 5](#back-up-and-restore) and set up the
   [backup timer](setup.md#back-up-every-day) and your other timers.
10. **Put the Schedules back**, last: in the new Host's `cordis.patch.yml`,
    replace `schedules: []` with the commented list, uncommented. Two `schedules`
    keys are refused, and a stopped Host would not boot. Check that `schedules` in
    `system host status` names them and no `settings.reason` refuses the edit. A
    Schedule whose time has passed fires once.

To give the move up, stop and disable the new Host and its timers
(`systemctl --user disable --now system-host system-backup.timer`; on a Mac the four
`sudo` commands of step 5, there). On the old
one, replace `schedules: []` with the commented list as in step 10, run
`systemctl --user enable --now` on `system-host`, `system-backup.timer` and each
other timer you disabled, then check the status as there. On a Mac
[write the property list again](setup.md#write-the-property-list-again) in place of
that command for `system-host`, and [write and load the backup job's list](setup.md#on-macos)
in place of it for `system-backup.timer`. Once the new Host
has carried Works, the old store does not know them: going back would lose or
repeat them.

### What has been tried

As of 2026-12-23:

- **Tried**, on a second Linux machine with stand-in Workers: a Host killed while
  busy and started again, a backup and its restore there, with ended Works and
  Artifacts unchanged. Development Works running in the backup failed,
  their branch having been made after it: hence step 4.
- **Not tried:** moving a store in real use between machines, and signing in again on
  the new machine.
- **Not tried: moving to a Mac.** A Host on macOS is a trial, not supported;
  [what has been tried there](add-a-machine.md#what-has-been-tried).

## Release or rollback

In the [Development phase](../architecture/component-boundaries.md#profile-and-the-development-phase) the one Check is
a scoped integration gate, not release qualification or approval. The upgrade
rehearsal in step 2 is not required for each Development merge; it still supplies
necessary evidence when qualifying a release. A result without applicable proof
stays unverified.

1. Pin the candidate, base and test subject; inspect the required checks and
   their exact Verdicts. Keep pull request, integration and post-install
   evidence distinct. An earlier Verdict is only evidence for its own subject.
2. Rehearse the upgrade and rollback on a disposable Host ([how, on a machine](#rehearse-a-release-on-a-machine)). Verify both fresh
   startup and resumed Work, Artifact and Verdict readback after the change.
   Offline fake Workers can prove the control flow; they do not establish
   real-provider, production transport or production storage readiness.
3. Obtain required authorization before publishing or switching a release.
   Preserve the previous release and snapshot, avoid starting new work during
   the handoff, then reconcile pending submissions and effects before resuming.
   If verification or compatibility fails, stop and report the specific blocker.

### Rehearse a release on a machine

A commit is fit to release when a Host booted from it, on its own home, carried
one Work on each enabled Runtime that a scratch Host takes ([evidence map](../../.agents/project.md#evidence-map)).
It [refuses the Accounts of the `antigravity` row](../../packages/host/README.md#a-scratch-host): where that
row is enabled, name its Runtime in the release question as not tested.
Steps, with `<...>` for what differs between machines:

1. **Host from the commit.** Make a worktree of the repository at `<commit>`,
   install its dependencies from the lockfile (`pnpm install --frozen-lockfile`)
   and start a scratch Host in it with one Account of the Runtime to rehearse, one
   that the installed `cordis.patch.yml` lists: the login of a Host without listed
   Accounts cannot be used here.

   ```sh
   pnpm --silent host scratch --accounts <ref> --works <n>
   ```

   It prints the `home`, the `repository` and the directory of its Attempts,
   `attempts`, that it made; ask it with
   `SYSTEM_HOME=<home> pnpm --silent system ...`. The installed Host is not
   touched. What the scratch Host takes from the installed settings, and what it
   leaves out, is in the [host package](../../packages/host/README.md#a-scratch-host).
   `--works` holds the trial to the number of Works the operator agreed to.
2. **An Account that is free.** The logins and tokens are used where they are,
   never copied: a Codex login renews its refresh token inside its directory
   ([Runtime](../../packages/runtime/README.md)), so a copy goes stale and can
   sign the original out. A login carries at most its Account's
   `maxConcurrentAttempts` (default 1) within a Host; Hosts do not know of each
   other. Rehearse either while the installed Host has no Work running, or name
   only Accounts it is not running a Work on at that moment (`system work show`
   names the Workers of its running Works).
3. **One Runtime at a time.** Start one scratch Host for each Runtime, so that
   each Work runs on the Runtime you mean. A Workflow that needs two Workers or
   two Providers gets all of their Accounts at once.
4. **Works.** First note the versions of what the rehearsal uses, among Claude Code, Codex,
   `muse-cli`, Node, git, bubblewrap and systemd, in the project's
   [`HANDOFF.md`](coordinator-notes.md), and there, before step 5 removes the records, the exact model
   of each Worker: `model` of its Attempt in `system work show`, which is absent when Codex chose its own
   ([why](../requirements/stability.md#release-gates)). Give each Work a `--key` that no other Host of the machine
   was given: the same key, or without one the same Task that names no repository, makes the same Work ID on both, and a
   Host that ends what is left of an Attempt ends the processes of your user that carry that Attempt's ID, also the other Host's.
   Then submit, and check what each must show:
   - first, one Task that does not fit its Workflow: it is refused, each path named.
     It uses up none of `--works`, but after the last of them every Task is
     refused for the limit alone;
   - on each Runtime, one `development` Work whose Task can be met: it ends
     `succeeded` with a passing Check and a report that says `met` for each
     criterion;
   - on one Runtime, a Task with a criterion that cannot be met: it ends
     `failed` naming that criterion;
   - one prose Work, if a prose Workflow is enabled: each step runs on a Worker
     that offers it;
   - for the websites, one `research` Work on a Host with one Account of each website that
     offers `research.investigate`, and with an Account for `research.synthesis`. Ask what a web
     page answers. Each website's `report` step ends `succeeded`, and the `citations` step after
     it lists a passage as `found`. Note the date for each website. A Kimi Account
     over its five-hour limit ends `quota`: note it as not tested, not as failed, and
     so any website that wrote no report because no Account of it offers the step. These turns are
     spent from the operator's Accounts: name the Accounts in the release question.

   Two things to look at on each Host with a Claude Code or Codex Account:
   - on Linux, while its `development` Work runs, `systemctl --user list-units 'dsh-subprocess-<pid>-*'`,
     with the `pid` the scratch Host printed, shows at least one scope. None means that
     its processes are held by the weaker process groups;
   - after the Work, `SYSTEM_HOME=<home> pnpm --silent system worker list` shows none of these
     Accounts as `blind`: that one's quota could not be read.

   A [replay](../../.agents/replay/README.md#run-an-entry-and-read-the-result) of an entry of the set cannot run here: `host scratch` approves only the repository it made.

   Such a rehearsal without the websites, four Works whose Tasks take a Worker seconds, takes about
   three minutes.
5. **Afterwards.** Stop the scratch Host with Ctrl-C, by closing its terminal, or with SIGTERM to the `pid` it
   printed: it removes its home, its repository and the directory of its Attempts.
   One it cannot remove it names on stderr. After a SIGKILL, delete the directory
   that holds the `home` it printed, `system-scratch-*`, and the one it printed as
   `attempts`, `sysa-*`, yourself. Look for process
   scopes the run left behind:
   `systemctl --user list-units --all 'dsh-subprocess-*'`.
6. **Update path.** When the update path changed, try the update and the way back
   on a scratch home as well, from the worktree of step 1. Never with `system` or
   `system update`: that launcher fixes its own home, so it would move the installed
   Host whatever `SYSTEM_HOME` says. The scratch home has a launcher of its own:

   ```sh
   (
     set -e
     scratch=$(mktemp -d)
     trap 'rm -rf "$scratch"' EXIT
     SYSTEM_HOME="$scratch" pnpm --silent host update --to <installed commit>
     "$scratch/bin/system" update --to <commit>
     "$scratch/bin/system" update --to <installed commit>
     [ "$(readlink "$scratch/current")" = "$(readlink ~/.system/current)" ]
     echo "updated and went back"
   )
   ```

   It stops at the first step that fails; only a run whose last line is
   `updated and went back` did both. Both commits must be on `origin`. To try your settings
   too, copy `cordis.patch.yml` into `$scratch` in a line after the `trap`. No Host serves that
   home, so the restart of the unit is not tried ([what an update does](setup.md#update-and-go-back)).

### Remake the store of the previous release

`packages/host/tests/fixtures/previous-release` holds a store that a release wrote, which
[tests of the host package](../../packages/host/README.md#what-is-here) open and hold to every kind of record.

**When:** after each `system update` that stays, in the next pull request to `dev`, so
that the test opens the records of the release the next one replaces.

**The whole store**, on Linux, from the repository root:

1. Take the full commit that `root` in `system host status` ends in.
2. Run, with that commit:

   ```sh
   node packages/host/tests/fixtures/previous-release/make.ts <commit>
   ```

   It takes a few minutes and touches no installed Host
   ([what it runs and writes](../../packages/host/tests/fixtures/previous-release/make.ts)).
   The release writes every record itself; none is built by hand. So that it writes each
   kind, the script gives a review inside a Work an important finding and its repair,
   ends with an error when that repair did not run,
   refuses and closes pull requests, submits a Work as another machine, has Checks run on
   a second home of this machine through a stand-in for `ssh`, and lets an Attempt reach
   its time limit.
3. Run both tests: `node --test packages/host/tests/store.test.ts packages/host/tests/work.test.ts`.
   The first is also red without a Work reviewed clean inside itself and one repaired there.
4. Commit all it wrote.

When the reading test is red on a change, the change cannot read the installed release's
records: do not remake the store to turn it green. The one other cause is a change of only the
plan format that the stand-in `packages/runtime/tests/fixtures/fake-claude.mjs` reads, which the
unfinished Work carries in its Task: then let the stand-in read the stored format as well.

**A new kind of record:** when a change adds an event type, an optional field of one, or an
outcome of `published`, the installed release cannot write it.
In the same change, add the name that `store.test.ts` reports to its `newerThanTheStore`.
When a release that writes it is installed, see that `make.ts` has the Work that makes that release
write it, remake the store and take the name out: the test is red until both agree. A kind
that no run of the release can make in reasonable time is written into the copy by `make.ts`,
checked by that release's own `recordSchema`, and named here.

**What the tests do not show:**

- every value of a field: of the reasons a Worker is unavailable only the spent quota and a
  blocked Account are stored, and no research round or Check that timed out is;
- the fields that the installed release does not write: `newerThanTheStore` in `store.test.ts` names each;
- a Schedule's state;
- a store of real size, or one that several releases wrote. That is what
  [a copy of the store](#open-a-copy-of-the-store) is opened for before a release;
- that the previous release can read what this one writes: that is
  [the way back](#rehearse-the-way-back), rehearsed before a release.

### Open a copy of the store

The boot trial of `system update` uses an empty store, so it does not show that the
new release reads the records the Host already has. The Check shows part of it: one test
opens [a small store the previous release wrote](#remake-the-store-of-the-previous-release).
Open a copy of the Host's own records, on a home where nothing can run:

1. Make an empty directory that only you can read and copy the store into it while the
   Host serves, with SQLite's own backup (Node 24). The last line it prints is the
   directory, `<copy-home>` below:

   ```sh
   copy=$(mktemp -d) &&
   node -e 'const { DatabaseSync, backup } = require("node:sqlite"); const [from, to] = process.argv.slice(1); const store = new DatabaseSync(from, { readOnly: true }); backup(store, to).then(() => store.close())' ~/.system/state.sqlite "$copy/state.sqlite" &&
   echo "$copy"
   ```

2. Write `cordis.patch.yml` in `<copy-home>` with `disabled: true` for the row of
   every Runtime, every website, `checks` and `verifiers`. Copy neither the operator's settings nor the credentials.
   **A Host continues the unfinished Works of its store**, so with Workers on the copy
   the same Work would run twice. It also publishes as soon as it serves, without any Worker,
   a succeeded Work that has something to publish and no recorded try. So take
   the copy only while `system host status` shows `works.running` 0, which counts
   publication tries in flight, and let nothing be submitted, by you, a
   [run of a finding](setup.md#carry-findings-through-as-runs) or a Schedule, until the copy is made: each entry under `schedules` there shows no
   `reason` and a `nextAt` that is still ahead when the copy is done.
3. From a worktree at the commit, `SYSTEM_HOME=<copy-home> pnpm host serve`. Then, from
   the same worktree in another shell (the installed `system` would ask the installed Host):

   ```sh
   SYSTEM_HOME=<copy-home> pnpm --silent system host status            # `ready`, with the Works of the installed Host counted
   SYSTEM_HOME=<copy-home> pnpm --silent system work list
   SYSTEM_HOME=<copy-home> pnpm --silent system work show --work <id>
   ```

4. Stop that Host by its process ID and remove `<copy-home>`.

This reads the records. It does not read the attachments, and it does not show that
the release before can read what the new one writes: the next section does.

### Rehearse the way back

Have the candidate write a store and the release before it open that store, before the
candidate is named as the release. Neither touches the installed Host.

1. From a worktree at the candidate, with its dependencies installed:

   ```sh
   store=$(mktemp -d) &&
   node packages/host/tests/fixtures/previous-release/make.ts <full candidate commit> "$store" &&
   echo "$store"
   ```

   It takes a few minutes. The store has ended Works, among them ones reviewed and
   repaired inside themselves, one unfinished, and one whose Host was killed under an
   Attempt that had written a file.
2. Write `cordis.patch.yml` in `<store>`, the directory it printed, as in step 2 of
   [a copy of the store](#open-a-copy-of-the-store), and beside it a `gh` that fails: `work show`
   would ask GitHub for the store's invented pull requests, with your login.

   ```sh
   mkdir <store>/bin && printf '#!/bin/sh\nexit 1\n' > <store>/bin/gh && chmod +x <store>/bin/gh
   ```

3. From a worktree at the release before (the commit that `root` in the installed
   `system host status` ends in), with its dependencies installed, run
   `PATH="<store>/bin:$PATH" SYSTEM_HOME=<store> pnpm host serve`, and from there in another shell:

   ```sh
   SYSTEM_HOME=<store> pnpm --silent system host status            # `ready`, with every Work of the store counted
   SYSTEM_HOME=<store> pnpm --silent system work list
   SYSTEM_HOME=<store> pnpm --silent system work show --work <id>  # for each
   ```

4. Stop that Host by its process ID and remove `<store>`.

It passes when that Host serves and shows each Work; a pull request shows as `unknown`. When
`host serve` exits 1 with `does not match its schema`, the path and the keys under it name what
the older release cannot read: once the new release has written such a record, only a
[backup](setup.md#go-back-with-a-backup) leads back. Tell the operator before the update.

**What it does not show:** a kind of record that `make.ts` does not make, among them those that
`newerThanTheStore` in `packages/host/tests/store.test.ts` names
([what closes the way back](setup.md#what-closes-the-way-back)); every record of research,
evolution, quota readings and removed Artifacts, of which the store has none; settings; Works that go on
under the older release, since no Worker runs; and the update after going back.

On a machine, `system update` carries out the switch of step 3 of [Release or rollback](#release-or-rollback)
for the Host's own code, and waits for the unfinished Works of a Host that the unit runs, going back too ([Update and go back](setup.md#update-and-go-back)). It is not the
rehearsal of step 2 there: it switches code and proves nothing about records written by a newer release.

For Coordinator handoff, see [Use System through a client](work-and-clients.md).
