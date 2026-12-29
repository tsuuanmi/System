# host

Owns the composition root and the Host's lifecycle: the Profile, the launcher that
boots it and serves clients, the readiness report and the Host lock. It holds no
Work ledger; that is the `work` row's.

Built on Cordis and DSH, used as a library of plugins and not as an application:
DSH's boot library (`@deepseek-ai/dsh-app-boot`) starts Cordis and its Loader on
one configuration file, and DSH's own plugins are the store, the attachments, the
credentials and the process supervisor. There is no DSH launcher, profile directory or bundle, and
only the plugins the Profile names are installed.

## What is here

| Path | What it is |
| --- | --- |
| `cordis.yml` | The Profile: the rows a Host mounts and which are enabled. A plain Cordis configuration file, read as it is. |
| `bin/host.ts` | The launcher behind `pnpm host`: `check`, `serve`, `unit`, `update`, `backup` and `scratch`. |
| `src/index.ts` | The readiness report: the state of every row the Loader mounted; and which rows run with their sandbox on. |
| `src/handlers.ts` | The operations of the [client contract](../api/README.md), answered from the mounted services. |
| `src/status.ts` | The answers of [`status`](../api/README.md#the-status), from the rows' services, the notes in the Host home and the git host, and of [`todo.list`](../api/README.md#the-whole-work-list). |
| `src/todo.ts` | Reads the [`TODO.yml`](../../docs/operations/coordinator-notes.md#the-list-of-the-work) of a Project for `status` and `todo.list`, finds what belongs to each item and gives it its state. |
| `src/todo-edit.ts` | Changes that file for [`todo.add` and `todo.change`](../api/README.md#the-operations-of-the-work-list). |
| `src/projects.ts` | The answers of [`project.list`, `project.add` and `topic.add`](../api/README.md#projects-and-topics). |
| `src/machines.ts` | The `machines` row, and what the Host allows, by it and the entries of the `mcp` row, a [machine](#other-machines) at each of its calls. |
| `src/unit.ts` | What `host unit` prints: the systemd user unit, or on macOS the [launchd property list](#under-launchd-on-macos). |
| `src/service.ts` | What `host update` asks of whatever keeps the Host, its main process and a restart: of systemd on Linux, of [launchd](#under-launchd-on-macos) on macOS. |
| `src/lock.ts` | The [locks](#locks) of a home: `Host`, `Host check`, `Host update` and `Host backup`. |
| `src/home.ts` | Opens the [Host home](#the-host-home), closed to other users. |
| `src/awake.ts` | Keeps a [Mac awake](#a-mac-stays-awake) while `serve` runs. |
| `src/release.ts` | The install and `host update`: the release, the switch, the launcher, the links to its skills in the home directory, and whether a root is a release of the home. |
| `src/backup.ts` | [`host backup`](#backup): the checked copy of the store, the attachments and the settings. |
| `src/scratch.ts` | What [`host scratch`](#a-scratch-host) serves on: the temporary home and repository, and the limit on Works. |
| `src/settings.ts` | Reads `cordis.patch.yml` again [while the Host serves](#edits-while-the-host-serves), applies the live rows and says which edits wait for a restart. |
| `tests/` | Most files are named for what they test. `work.test.ts` is the whole path of a Work through a real `host serve`, whose first output on stdout it takes as readiness, whatever it says; it also holds most tests of `host backup`, `host scratch` and the settings applied live. `layers.test.ts` holds the [table of layers](../README.md#layers) and [the choice of the affected tests](../../scripts/tests.ts), with the [tests that `pnpm check` runs by it](../../docs/architecture/component-boundaries.md#tests-of-documents). `fixtures/previous-release` is the [store of the previous release](../../docs/operations/recovery-and-releases.md#remake-the-store-of-the-previous-release). |

## Locks

One Host per home (`Host`), one update per home (`Host update`), and one backup of
a home and into a destination (`Host backup`), which a [cleaning](../research/README.md#what-cleaning-removes)
that removes texts holds too: neither starts beside the other, and a backup refused for a
cleaning also says that a `Host backup` is running. `host check` holds `Host` while it boots,
and `Host check` before and beside it, by which a `serve` that is refused `Host` tells a check from a
Host that serves ([exit 1, not 3](#use)). The kernel holds each and releases it
when the process dies, however it dies; a child of that process does not keep it.

| Platform | The lock |
| --- | --- |
| Linux | An abstract Unix socket named after the lock and the canonical home. No file exists. |
| macOS | An exclusive `flock` on `host.lock`, `host-check.lock`, `host-update.lock` or `host-backup.lock` in the home, or in the destination of a backup; mode 0600. The file stays and blocks nothing. Deleting it by hand while the lock is held defeats the lock: the next process locks a new file. |

## Rows

A row is in the Profile because a System package uses it. A row nothing uses is
removed, except one that is off by decision, which stays disabled
([ADR-0009](../../docs/decisions/ADR-0009-development-phase.md)); a new one arrives with the
package that needs it.

| Row | Plugin | Used for |
| --- | --- | --- |
| `storage`, `storage-sqlite`, `storage-domain` | DSH storage on SQLite | The durable store, one file: `state.sqlite` in the Host home. |
| `attachment-local` | DSH attachments | Content-addressed bytes, for Artifacts. |
| `subprocess` | DSH subprocess | Starting and supervising Worker and Check processes. |
| `sandbox` | DSH local Sandbox | Present and **disabled**: enabling it is one setting. |
| `credentials` | DSH local credentials | The tokens of the Accounts, by name: `.credentials.yaml` in the Host home. |
| `artifacts` | [`@system/artifacts`](../artifacts/README.md) | The Artifact store. |
| `work` | [`@system/work`](../work/README.md) | The Work Controller and its ledger. |
| `research` | [`@system/research`](../research/README.md) | Keeps the fields of each research result and its mark, and the findings and insights of each Project, and removes raw text once the operator allows it. |
| `claude-code` | [`@system/runtime/claude-code`](../runtime/README.md) | The Claude Code Worker. |
| `codex` | [`@system/runtime/codex`](../runtime/README.md) | One Codex Worker for each Account the row lists; none without. |
| `gemini-website`, `chatgpt-website`, `deepseek-website`, `kimi-website`, `muse-website` | [`@system/website/<site>`](../website/README.md) | Text steps through that website, one Worker per listed Account; none without. |
| `checks` | [`@system/verification/checks`](../verification/README.md) | The Check runner. |
| `verifiers` | `@system/verification` | Enabled: registers the [citation](../verification/README.md#citation-workers) and [engineering](../verification/README.md#engineering-workers) Workers. |
| `schedule` | [`@system/schedule`](../schedule/README.md) | Fires the Schedules declared in settings, with `schedules: []` by default. |
| `evolution` | [`@system/evolution`](../evolution/README.md) | Carries a finding that a client started through its check and its change; mounted and off, with `on: false`, by default. |
| `machines` | `@system/host/machines` | Names the [other machines](#other-machines) that may submit Works with an SSH key; none by default. |
| `ui` | [`@system/ui/row`](../ui/README.md#the-row-of-the-host) | Runs the dashboard as a process beside the Host, once the Host serves; none without `allow` and a `port` or `serve`. A change of its config in `cordis.patch.yml` is applied by the running Host. |
| `mcp` | [`@system/mcp/row`](../mcp/README.md#over-http) | Serves the MCP tools to other devices of the tailnet, a process beside the Host; none without `devices`. A change of its config, or `disabled` on it, is applied by the running Host. |

Which rows are enabled in the Development phase, and what enables the rest, is
decided in [Component Boundaries](../../docs/architecture/component-boundaries.md#profile-and-the-development-phase).

## Use

```sh
pnpm host check    # boot, print every row's state as JSON, exit; no Work moves and nothing is published
pnpm host serve    # boot and serve clients until SIGTERM or SIGINT
pnpm host unit    # print the systemd user unit (macOS: launchd property list) that runs serve from this checkout or install
pnpm host update [--to <rev>]    # install origin/main (or <rev>) in the Host home and switch to it
pnpm host backup [--to <directory>] [--keep <n>]    # copy what the Host knows out of its home
pnpm host scratch --accounts <ref>[,<ref>...] [--works <n>]    # serve this code on a temporary home and repository
```

| Exit status | Meaning |
| --- | --- |
| 0 | `check`: ready. `serve` and `scratch`: stopped cleanly after a signal. `unit`, `update` and `backup`: done. |
| 1 | `check`, `serve`, `update`: the [home](#the-host-home) belongs to another user. `check`, `serve`, `scratch`: no process namespace can be made, or on macOS no [launchd job](../runtime/README.md#in-place-of-the-namespace-on-macos) for a command. `check`: a row did not mount, so the Host is not ready; `serve` does not start, and leaves every [Work](../work/README.md#routing) as it is. `serve`: a `host check` holds the home, as stderr says; start it again when that has ended, as the unit does by itself. `serve`, `scratch`: the stop took over 10 seconds. `update`: the update failed and `current` names what it named before, with two exceptions, in which the message says what it names: after a restart that failed, the release the Host ran before, also when `current` named another; and the new release, when only the launcher could not be written. `scratch`: an Account is not in the settings or is of a row that a [scratch Host](#a-scratch-host) refuses, or the Host did not start. `backup`: no copy was made, and every older one stays. An older one that cannot be removed is no failure: [Kept](#backup). |
| 2 | Usage, an empty `--to` included. `unit` on macOS: it was run [as root](#under-launchd-on-macos). |
| 3 | `check` and `serve`: a Host is already running on this home; ask it instead: `pnpm system host status`. `check`: or another `host check` of this home is running. `update`: another update is running on this home. `backup`: another backup of this home, or into this destination, is running, or a [cleaning](#locks) of this home. |

`unit` prints a systemd user unit that runs `host serve`, with the Node it was run
with and the `PATH` of the shell that asked, and boots nothing. Run from a release
of [the install](#the-install) the unit serves whatever `current` names; run from
a checkout it serves that checkout. [Install the Host](../../docs/operations/setup.md#install-the-host)
says how to install it, and [Update and go back](../../docs/operations/setup.md#update-and-go-back)
how `update` is used. On macOS it prints a [property list](#under-launchd-on-macos) instead.

Under this unit systemd starts a Host that failed again 60 seconds after it ended, after
the first failure as after any later one, and never gives up (`StartLimitIntervalSec=0`):
a cause that passes, such as a full disk, needs no person. It does not after exit 2 or 3,
which another start does not cure, nor after a clean stop. A `systemctl restart`, the one
of an update included, does not wait for the 60 seconds. systemd starts a Host that goes on
failing at most 5 times in 5 minutes and 1,440 times a day. A boot to ready on an empty home
took under 2 seconds of processor time (`host check`, 2026-12-25), so a day of such starts is
under 50 minutes of one core; a home with many Works was not measured. A start that ends
not ready changes no Work. A ready one sets the Works going just before it listens, so one that
fails after that cuts off what runs, and a step cut off
[a second time](../work/README.md#slots-ownership-and-restart) fails, so no step is repeated without end.

A row is `mounted`, `disabled` or `not mounted`. The Host is ready when no enabled
row is `not mounted`. A row that the Loader left out because its options are wrong, such as
`disabled: no`, is listed as `not mounted` too, and does not keep the Host from being ready:
[`settings.reason`](#edits-while-the-host-serves) says what is wrong. `check` writes only the report to stdout; pnpm adds its own
banner unless called as `pnpm --silent host check`.

`serve` listens on `host.sock` in the Host home, a path refused over 100 bytes, and prints one line,
`{"listening": "<socket>", "pid": <pid>}`, when it does. Clients reach it through
the [MCP server](../mcp/README.md) or the [command line](../cli/README.md). On a
signal it stops listening and Schedules, cancels every running Attempt, waits for its outcome,
disposes the rows and exits 0. A stop that takes over 10 seconds is cut off with exit 1. After a Host that was killed or cut off so, the controller
[settles running Attempts](../work/README.md#slots-ownership-and-restart) before
recording them lost. A lost or cancelled Attempt reopens its step once: after restart
the same Work goes on with another Worker (the same one for a step of a program, any for a review or repair step inside a `development` Work), or repeats its Check on the same candidate.
A second such interruption of that step fails the Work. A stopping Host records
outcomes and starts nothing. `host.status` reports `slots`, names `unconfirmed` Attempts and lists `schedules`: their next times, last Works with status and retry flag, and reasons. The Host starts Schedules after all rows are ready; it asks for the next time of each, catches up once after downtime and asks a failed Question once more ([operation](../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator)). A Host whose `schedule` row is disabled serves without Schedules.

### A Mac stays awake

On macOS `serve`, and no other command, starts `/usr/bin/caffeinate -i -w <its pid>`,
which is part of macOS and needs no root. The Mac does not go to idle sleep while
the Host lives, so Schedules and Works go on when nobody uses it, and it may sleep
again as soon as the Host has ended, however it ended. The display may sleep. A
sleep that a person asks for and a closed lid are not held off; a Mac that slept
fires a missed Schedule once, as on Linux. When `caffeinate` cannot be started or
ends early, the Host serves all the same and says so once on stderr. On Linux
nothing is started.

### Backup

`host backup [--to <directory>] [--keep <n>]`, which the installed launcher runs
as `system backup`, boots nothing and asks the Host nothing, so it runs whether or
not one serves. It writes nothing to the Host home but, on macOS, its [lock file](#locks); a `--to` inside the home, or
one that contains it, is refused.

| Part | Behaviour |
| --- | --- |
| Destination | `--to`, or the home's path with `-backups` (`~/.system-backups`). One directory a backup, named by its UTC time, such as `2026-12-22T03-00-00.000Z`. Directories are made readable by their owner only (0700). A destination that belongs to another user, or whose mode lets group or others write, is refused, the second with the `chmod` that closes it. A disk that keeps no modes, or refuses a link that the copy needs, ends the run with the advice to name a directory on another. |
| Holds | The entries that [the table of the Host home](#the-host-home) marks, each when the home has it, and `backup.json`, which marks the directory as this command's and records the home's real path and, as `release`, the commit of the code that made it, which a [restore](../../docs/operations/recovery-and-releases.md#back-up-and-restore) needs, or a newer one. The field is absent when git does not tell the commit. |
| Symlinks | The store and those entries may be symlinks, and are followed; the write-ahead log of a linked store is read beside the file the link leads to. No symlink below them is followed. One whose real target is within an entry that copies it is made again as a relative link to the same file of the copy, even when another entry excludes that target. Every other one (to a login, to anything outside, broken or a loop) is left out, and `leftOut` lists it. |
| Never holds | A login: `.credentials.yaml` and `accounts/`, neither through a symlink nor as the same file under another name, by a hard link or by a rename while the backup runs. That covers each file reached through `accounts/`, linked Account directories included, and what is saved under its path or in those directories meanwhile. A file is the same by its inode number and its time of birth; where every path of the logins has 0 or its time of the last change for a time of birth, the file system is not taken to tell that time, and a file with the number of a login is left out as that login. Not recognised is a login whose text was written to another file, a file of a copied entry to which a link among the logins is made only once the files are being copied, one first saved while the backup runs and then moved or linked into a copied entry, one that takes the place of a file in the instant that file is copied, and a file to which a link among the logins leads only once the files are being copied, having led to nothing before, or only between two of the looks for logins, which come before the Schedule state, after it and after the store. Linked login directories are walked once each, so loops end. After a [restore](../../docs/operations/recovery-and-releases.md#back-up-and-restore), sign in to every Account again. |
| Order | The Schedule state first, then `projects/` with the Questions and the settings, then the store, with SQLite's online backup, then the attachments. A Firing between the state and the store is in the store and not in the state, so after a restore the Schedule sends it again under the same key and gets the Work it has. Its request is built again from the copied Question and settings. An edit of either while the backup runs, up to the copy of the store, can make that [a different request](#a-schedule-that-stands-still-after-a-restore). An attachment is written before the record that names it, so the copy holds each file its records name, but those of texts that a cleaning removed. A file that is saved by a rename meanwhile is in the copy as it was before or after. |
| Attachments | An attachment whose bytes equal those of the newest complete backup of this home is a hard link to that copy. Nothing is linked to the live home. A run reads both to compare them. |
| Check | The copy of the store passes SQLite's integrity check, and the file of every Artifact record that no [cleaning](../research/README.md#what-cleaning-removes) marked as removed is in the copy with the recorded size and SHA-256. A failure names the Artifacts. |
| Complete or nothing | The copy is made under `.system-backup-partial-` followed by its UTC timestamp and renamed after the check. A failed run removes it; the next run removes leftovers with exactly that name format. Other names stay. |
| Kept | The newest `--keep` complete backups of this home, 7 by default. One counts when its directory belongs to the user who runs the command and holds a store and the whole `backup.json`, with or without `release`. Older ones are removed only after a new one passed. One that cannot be removed, or a leftover, is named on stderr, and that run still makes its copy; so do later ones, which try again. A backup of another home, and anything else in the destination, stays. |

It prints `{"path", "works", "artifacts", "bytes", "notIncluded", "leftOut"}`:
`bytes` is the size of the files in that backup, shared ones included,
`notIncluded` says what to sign in to after a restore, and `leftOut` lists the
paths left out of the copied entries: excluded logins, unresolved links (including a broken entry itself), and paths that vanish before they are read. An entry absent at the start is not listed. A copy on the same disk as the home does
not survive the loss of that disk: `--to` names another one. The setup guide has
the [daily timer](../../docs/operations/setup.md#back-up-every-day).

#### A Schedule that stands still after a restore

A Firing that is sent again must ask what the store has under its key. It does not when later `projects/` or a later
`cordis.patch.yml` are put back over those of the backup. Nor does it when, between the copies of the Schedule state and
of the store, the Schedule fired and its Question or its entry in the settings was edited, in either order:

- The Firing came first, then the edit, then the copy of what was edited: the backup holds the later text, and the store
  the Work of the earlier one.
- The copy came first, then the edit, then the Firing: the backup holds the earlier text, and the store the Work of the
  later one.

The Schedule then admits no Work at any due time, and its `reason` in `host.status` says
`the key schedule/<name>/<number> already admitted Work <id> for a different request`.
Either way out works:

- Give the Schedule a new `name` in the settings, and its directory of Questions,
  `projects/<project>/schedules/<name>/`, the same one. It starts with its first Question and keys of its own.
- Put the Question and the entry of the Schedule back as that Work was asked, until the next due time has passed: the
  Schedule gets that Work and goes on, and the ones you want can be put in place again. The Task of that Work, named by
  `system work show --work <id>`, holds the text of the Question.

### A scratch Host

`host scratch` serves the code it is run from without touching the installed Host:
to try a change, or to [rehearse a release](../../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine).
It reads the settings of the Host home and boots with these differences:

| Part | On the scratch Host |
| --- | --- |
| Home and store | A new directory under the system temp directory, `system-scratch-*`, with an empty store. |
| Attempts | In a directory of their own beside it, `sysa-*`, for this user alone. The name is short because the [sandbox of Claude Code](../runtime/README.md#temporary-directories) takes no long path: under `/tmp` it fits any user ID. With a longer `TMPDIR` and `sandbox: true`, an Attempt can fail and ask for a shorter `root`: start the command with `TMPDIR=/tmp`. |
| Accounts | Only those named by `--accounts`, with their settings. A Runtime or website with none of them is disabled. An Account of a Runtime row that runs neither `@system/runtime/claude-code` nor `@system/runtime/codex`, whatever the `id` of the row, is refused, and nothing starts. The [`antigravity` row](../runtime/README.md#the-antigravity-root) is such a row: it takes no further paths to hide, and it fails each Attempt when its `root` is below a directory that every user can write, as `/tmp` is. |
| Reads | The installed Host home is added to [`denyRead`](../runtime/README.md#paths-of-your-own-denyread) of each `claude-code` row, and of each `codex` row with `sandbox` on: with it off, the field has no effect there. An `allowWrite` that holds the installed home then fails each Codex Attempt. |
| Logins and tokens | The installed ones, used in place: `accounts` is a link, and the `credentials` row reads the installed `.credentials.yaml`. |
| Workspace | One new git repository, whose Check is `node --test`. It publishes nothing. |
| Schedules, Memory | None. |
| The dashboard and the MCP tools over HTTP | None: the rows `ui` and `mcp` are disabled. |
| [Other machines](#other-machines) | None: it refuses each. |
| Works | At most `--works`; a Work beyond that is refused. No limit without it. |

Its one line of output adds `home`, `repository` and `attempts`, the directory of its
Attempts, to that of `serve`. Ask it with
`SYSTEM_HOME=<home> pnpm --silent system ...`. SIGTERM, SIGINT and SIGHUP stop it; the last comes when its
terminal is closed, and `nohup` does not keep it from that. When it stops, it removes the home,
the repository and the worktrees; the installed logins stay. It tries both directories,
and names each that it cannot remove on stderr, `host scratch: removing <path>: <error>`,
with the exit status unchanged. A SIGKILL leaves them:
[what to delete then](../../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine).

## The Host home

`SYSTEM_HOME`, or `~/.system`. Everything System keeps is there, but for [what stays outside](#outside-the-host-home).
DSH's plugins place their files through `DSH_HOME`, and the launcher always sets that to the Host
home: a `DSH_HOME` already in the environment, or DSH's default `~/.dsh`, may
belong to a DSH installation and is never used.

```text
~/.system/
├── cordis.patch.yml         settings of the Host
├── reports.yml              settings of the reports command
├── remote-control.txt       the directories whose Remote Control servers a script reopens
├── projects/<name>/         notes, Memory, work list, Questions, findings and learning of a Project
├── ui/                      names, approvals and set-aside Schedules of the dashboard
├── .credentials.yaml        tokens and website logins
├── accounts/                a login directory for each Account
├── state.sqlite             the store, with state.sqlite-wal and state.sqlite-shm
├── attachments/             the bytes of the Artifacts
├── schedules/<name>.json    where each Schedule stands
├── elsewhere/               the Attempts on other machines
├── namespaces/              macOS: the running jobs
├── host.sock                where the Host listens
├── *.lock                   macOS: the locks
├── logs/                    macOS: the output of the Host
├── system-*.plist           macOS: property lists to install
├── system-trial-*/          the boot trial of an update
├── system-muse-*/           the home of a turn of Muse
├── source/                  the clone that releases are made from
├── releases/<commit>/       the installed releases
├── current                  a link to the release that a start runs
├── bin/system               the launcher
└── node/v<version>/         the Node of an install by install.sh
```

An entry is there once something wrote it. The table says of each what kind it is: **settings** and **notes** are written
for System and its Coordinators to read, a **login** is a secret, **state** is what running programs keep, and **code** is the
[install](#the-install). Delete nothing marked "No". The last column is what [`system backup`](#backup) copies.

| Entry | What it holds | Who writes it | May it be deleted, and what is lost | In a backup |
| --- | --- | --- | --- | --- |
| `cordis.patch.yml` | Settings: the [patches](#settings-of-the-operator) over the Profile. | The operator; the dashboard with [`schedules: true`](../ui/README.md#change-the-schedules-on-the-page). | No: workspaces, Accounts, Schedules and every other setting. | Yes |
| `reports.yml` | Settings of the [`reports` command](../reports/README.md#settings). | The operator. | Only when that command is not used: its settings. | Yes |
| `remote-control.txt` | Settings of [`scripts/reopen-remote-control.sh`](../../docs/operations/reopen-remote-control.md#once-on-each-machine): the directory of each project whose `claude remote-control` server it moves. The Host does not read it. | The operator. | Only when that script is not used: the list, without which it moves nothing. | No |
| `projects/<name>/` | Notes: [what is kept for a Project](#the-files-of-a-project). | People and sessions; the Host only `TODO.yml`; the dashboard [Questions](../ui/README.md#ask-and-rest-questions-on-the-page). | No: all of these. | Yes |
| `ui/names.json` | Settings: the [labels and emails](../ui/README.md#names-of-accounts) of Accounts. | The [`ui` row](../ui/README.md#the-row-of-the-host) makes it; the operator, and the dashboard a [label](../ui/README.md#save-a-label-on-the-page). | Only when its labels, emails and free limit resets may be lost. The row makes an empty one at its next start. | No |
| `ui/schedules-aside.yml` | Settings: the [paused and deleted Schedules](../ui/README.md#change-the-schedules-on-the-page). | The dashboard. | Yes: they can no longer be taken up again. | No |
| `ui/approvals.json`, `ui/approvals.lock` | State: the [approvals that wait](../ui/README.md#what-the-dialog-does), and the lock of the page that carries them out. | The dashboard with `approve`. | Only while no dashboard runs: the approvals that wait. | No |
| `.credentials.yaml` | Login: the tokens of the Accounts and the [website logins](../website/README.md#website-credential), by name. | The operator. DSH's `credentials` row only rewrites a file in its older layout, at a boot, with `.credentials.yaml.lock` beside it meanwhile. | No: sign in again. A lock that stays while no Host runs may go. | Never |
| `accounts/` | Login: the directory of each [Account](../runtime/README.md#accounts) whose row gives no absolute path, with what its CLI keeps there, sessions included, and a [login file sent to this machine](../../docs/operations/setup.md#send-a-login-to-the-hosts-machine). | The Runtime rows make the directories; the CLIs fill them, at the operator's sign-in and in each Attempt; the operator sends the files. | No: sign in again, and no repair [goes on in an earlier session](../runtime/README.md#going-on-in-a-session). | Never |
| `state.sqlite`, `state.sqlite-wal`, `state.sqlite-shm` | State: the store, with every Work and the records of Artifacts and research; `-wal` holds its latest writes. | The Host, through DSH's `storage-sqlite` row. | No: every record. | Yes, as one file |
| `attachments/` | State: the bytes of the [Artifacts](../artifacts/README.md). | The Host, through DSH's `attachment-local` row. | No: the texts, logs and evidence that the records name. [Cleaning](../research/README.md#what-cleaning-removes) removes what may go. | Yes, without its staging directory `v1/tmp/` |
| `schedules/<name>.json` | State: the [next time, the last Work and the history](../schedule/README.md#time-and-state) of a Schedule. | The Host. | Only that of a Schedule that was removed: its history. For any other, see [when it is lost](../schedule/README.md#when-the-state-file-is-lost). | Yes |
| `elsewhere/` | State: a file for each Attempt that is on [another machine](../runtime/README.md#where-an-attempt-runs). | The Host, until the end of the Attempt is proven. | No: a step could begin again while the first still runs there. | No |
| `namespaces/` | State, macOS only: a [record of each running job](../runtime/README.md#in-place-of-the-namespace-on-macos). | The program that runs a command of an Attempt in a job. | No: a later Host could not find what a killed one left running. | No |
| `host.sock` | State: the socket on which the Host answers its clients. | The Host, at each start. | Only while no Host runs: nothing. | No |
| `host.lock`, `host-check.lock`, `host-update.lock`, `host-backup.lock` | State, macOS only: the [locks](#locks). | `check`, `serve`, `update`, `backup` and a cleaning. | Only while none of these runs: nothing. | No |
| `logs/` | State, macOS only: the output of the [launchd jobs](#under-launchd-on-macos). | launchd; `install.sh` or the operator makes the directory. | The files, not the directory: the earlier output. | No |
| `system-host.plist`, `system-backup.plist` | State, macOS only: a property list before it is [put in its place](../../docs/operations/setup.md#the-host-on-macos). | `install.sh`, or the operator by the setup guide. | Yes, once it is installed: nothing. | No |
| `system-trial-*/` | State: the [trial](#the-install) of an update, with a copy of `.credentials.yaml`. | `host update`, which removes it. | Only while no update runs: nothing. The next update removes what a killed one left. | No |
| `system-muse-*/` | State: the [private home](../website/README.md#the-private-home) of a turn, with a login. | The `muse-website` row, which removes it. | Only while no turn of Muse runs: nothing. | No |
| `source/` | Code: a clone of the repository, which every release is a worktree of. | `host update`, which clones it once and fetches at every run. | No: the releases are no worktrees any more, and an update to the one `current` names is refused. | No |
| `releases/<commit>/` | Code: one release, a detached worktree of `source/` at that commit (the full 40-character id), with its production dependencies installed. | `host update`, which also removes [the older ones](#the-install). | Not the one that `current` names, the Host runs or you would go back to. Any other: `update --to <commit>` installs it again. | No |
| `current` | Code: a relative symlink to `releases/<commit>`, the release a Host start runs. | `host update`. | No: neither the Host nor `system` starts. | No |
| `bin/system` | Code: the [launcher](#the-install). | `host update`. | No: the command `system` is gone until an update writes it again. | No |
| `node/v<version>/` | Code: the official build of nodejs.org that an install made by `install.sh` runs on. | [`install.sh`](../../docs/operations/setup.md#install-with-one-command) alone. | Not the one that `bin/system` and the unit name: the Host does not start. | No |

A write that was killed can leave what it had begun beside the entry it was for: a name that ends in `.new` or `.tmp`,
`.current-<pid>`, `system-host.plist.<six characters>`, `bin/.system-<pid>` or `node/.unpack.*`. It may go once no program
writes there. `install.sh` renames a `source/` that it cannot use to `source.set-aside-<time>`, which may go too.
**What neither the table nor this paragraph names is the operator's**, such as a `.git` of
[its own](../../docs/operations/setup.md#keep-the-host-home-under-version-control): the Host leaves it alone, and a backup does not hold it.

### The files of a Project

`projects/<name>/` is where the people and sessions that work on a
project keep its `memory.md` (facts that stay true), which the Host reads at
admission and gives to every Worker of a Work on that Project, but for the readers of a
[`diff-review`](../work/README.md#diff-review). The
[other notes](../../docs/operations/coordinator-notes.md) a coordinator keeps beside
it, the Host does not read, except what [`status`](../api/README.md#the-status) shows of `HANDOFF.md` and `TODO.yml`. Of
`learning/`, what the answers of research taught, which the dashboard shows ([its files](../ui/README.md#the-files-of-learning)), it reads what
[`project.list`](../api/README.md#projects-and-topics) says of each topic, and nothing of `findings/`, the [findings lists](../../.agents/skills/research/schedules.md#keep-the-findings-list) of the Topics. Questions are `.yml` Task files under `projects/<project>/schedules/<name>/`, read afresh at each Firing. Under
`projects/` the Host itself writes only when a client calls one of four operations. `project.add` makes the directory of a
Project whole as `.new-project` in the home and then moves it to its name; `topic.add` makes a file in `learning/`. Both
write over nothing. `todo.add` and `todo.change` change the `TODO.yml` of a Project: the Host writes a new file beside it,
`TODO.yml.new`, and renames that into place with the same mode, so a write that is cut
off leaves the earlier file whole. It keeps no copy and does not run git in the home.

### Outside the Host home

What the programs and scripts of System keep or need elsewhere, and what its setup steps have the operator make there. A
row names a kind of file; the document it links has each path. The programs to install are in
[Prerequisites](../../docs/operations/setup.md#prerequisites).

| Place | What and why | Owner |
| --- | --- | --- |
| `~/.config/systemd/user/system-host.service`; on macOS `/Library/LaunchDaemons/system-host.plist` | The unit that keeps the Host serving, where systemd or launchd looks for it. `host unit` only prints it; `install.sh` or the operator puts it there. The units of the backup, and on Linux of `reports` and of `merge`, are beside it. On Linux linger is on for the user, so that the Host runs without a login. | [Install the Host](../../docs/operations/setup.md#install-the-host) |
| `/var/root/system-host.plist`, `/var/root/system-backup.plist`, on macOS | The copy of a property list that only root can change, so that what is looked at is what is loaded. The `sudo` commands that load a list make it and move it to its place; it stays when they stop between the two. | [The Host on macOS](../../docs/operations/setup.md#the-host-on-macos), [the daily backup](../../docs/operations/setup.md#on-macos) |
| `~/.local/bin/system` | A link to `bin/system`, so that a shell finds the command. Made by `install.sh` or the operator. | [Install the Host](../../docs/operations/setup.md#install-the-host) |
| `/etc/apparmor.d/system-bwrap`, on Ubuntu 24.04 | An AppArmor profile that lets `/usr/bin/bwrap` make the namespaces in which each Attempt and Check runs, and so any program through it. Written as root by `install.sh`, after the operator's `y`, or by the operator. | [Allow bubblewrap its namespaces](../../docs/operations/setup.md#allow-bubblewrap-its-namespaces-on-ubuntu-2404), with how to undo it |
| `<home>-backups/` | The backups, unless `--to` names another place. One inside the home is refused, so that one wrong deletion does not take both. | [Backup](#backup) |
| `<home>-replaced/` | What the operator's restore set aside. | [Back up and restore](../../docs/operations/recovery-and-releases.md#back-up-and-restore) |
| The `root` of a Runtime row, by default `<tmpdir>/system-attempts`; the `antigravity` row has no default | The worktree and files of each Attempt: outside, so that the Host home can be denied to a Worker whole, and on a short path, which the sandbox of Claude Code needs. | [The root](../runtime/README.md#the-root), [Temporary directories](../runtime/README.md#temporary-directories) |
| The rest of the temporary directory | The checkout of each Check, `system-check-*`, and of each engineering case, `system-case-*`; the directories of a [scratch Host](#a-scratch-host); and short-lived files of single commands. | [What a run does](../verification/README.md#what-a-run-does) |
| The directory that `commandHome` names | The `HOME` that sandboxed commands may write, such as for a package store, in place of the operator's own. The operator makes it. It may also lie [in the Host home](../runtime/README.md#a-commandhome-in-the-host-home). | [The row](../runtime/README.md#the-row) |
| The repositories of the workspaces | The branches of Works, and refs under `refs/system/` that keep the commits which records name: a commit lives in its repository. | [git](../git/README.md), [Settlement](../runtime/README.md#settlement-after-a-restart) |
| The operator's own logins, such as of `gh` | Used where their programs keep them. Where the `claude-code` row lists no Account, its Workers run on the login in `~/.claude`, and the CLI keeps their sessions there too. | [Prerequisites](../../docs/operations/setup.md#prerequisites), [The row](../runtime/README.md#the-row) |
| The caches of corepack and pnpm | The pnpm and the packages that `host update` and `install.sh` install a release with, where those two programs keep them. | [The install](#the-install) |
| `~/.local/share/claude-backup/rc-<time>/`, `~/.local/share/claude-rc.lock` | Copies of the records of the Remote Control servers that `scripts/reopen-remote-control.sh` moves, made before it stops one, and the lock of its run. | [Reopen Remote Control](../../docs/operations/reopen-remote-control.md#run) |
| The settings of the operator's clients, such as `~/.claude/skills/system` | The entry of the MCP server and the links to the skills, by which a session finds System. On another device the links lead to a clone of System there. | [Connect a Coordinator](../../docs/operations/setup.md#connect-a-coordinator), [Register the client](../../docs/operations/mcp-over-tailnet.md#register-the-client) |
| `~/.ssh/system-machine` and its `.pub`, an entry in `~/.ssh/config`, `~/.ssh/<name>.known_hosts` | The key pair, the name and the pinned host key with which the Host reaches another machine for Checks, Attempts and website turns. The private key has no passphrase: it is a login. Made by the operator or a Coordinator. | [Add another machine](../../docs/operations/add-a-machine.md), with how to undo it |
| `~/.ssh/authorized_keys` | A line for each device that reads, submits or approves over SSH, bound to one command; the device has the key. | [Read](../../docs/operations/setup.md#read-from-another-device), [submit](../../docs/operations/setup.md#submit-from-another-device), [approve](../ui/README.md#approve-from-another-device) |
| Tailscale without administrator rights: its programs in `~/.local/bin`, its unit, its socket and its state | The network by which other devices reach the Host. The state holds the machine's key of that network. | [Install without them](../../docs/operations/other-devices.md#install-without-them) |
| Files the operator makes for one use | Such as a token file on another device, a checkout of System for its scripts, a cache for a contained Check, or the directory of a socket for the dashboard. | [Register the client](../../docs/operations/mcp-over-tailnet.md#register-the-client), [Reopen Remote Control](../../docs/operations/reopen-remote-control.md#once-on-each-machine), [a Check's needs](../verification/README.md#what-a-repositorys-check-needs-from-the-operator), [Over a socket](../ui/README.md#over-a-socket) |
| The account `system` on another machine | The user the Host logs in as there, with the public key in its `authorized_keys`, and in its home a checkout of System, whose programs the Host starts over SSH, with the Node and git they need. Made by the operator. | [Add another machine](../../docs/operations/add-a-machine.md#2-make-the-account); for [Checks](../verification/README.md#set-up-a-machine), [Attempts](../runtime/README.md#set-up-a-machine-for-attempts), [website turns](../website/README.md#turns-on-another-machine) |
| `~/.system-workers` on another machine | What the program for Attempts keeps there: no Host home is on that machine. | [The requests](../runtime/README.md#the-requests) |
| `~/.system-checks` on another machine | The same for Checks. | [A Check there](../verification/README.md#a-check-there) |

### Who may open it

The home is its user's alone. `check`, `serve` and `update` make it with mode 0700 when it is not there, set one that is
open to others to 0700 with one line on stderr, and refuse one of another user with exit 1. A home that is a link is judged
by the directory it leads to.

DSH's native modules are loaded from the release itself: the launcher sets `NARB_DISABLE_NATIVE_CACHE=1`, without which
their loader keeps a copy of them in the temporary directory and loads that.

### Settings of the operator

An operator's own settings go in `cordis.patch.yml` in the Host home, a list of
patches over the Profile in DSH's patch format:

```yaml
- id: work                # change a row of the Profile
  config:
    workspaces:
      - path: /home/me/workspaces/System
        check: { name: check, run: 'corepack pnpm install --frozen-lockfile && node --run check' }
- id: claude-code
  config:
    model: sonnet
- insert:                 # add rows
    - id: example
      name: '@example/plugin'
```

A patch's `config` replaces the row's whole config; it is not merged with the
Profile's. The launcher never writes that file. One that is present and cannot be
applied stops the boot.

### Edits while the Host serves

The Host reads the file every half second and applies an edit once two reads in a
row are alike:

| Edit | Applies |
| --- | --- |
| The config of the `schedule` row | Live. Schedule additions, removals and cadence changes; removed state files stay. |
| The config of a Worker row: `claude-code`, `codex` and the website rows | Live. Accounts added or removed, and their capabilities, stand-by, limits, models, time limits and every other field of the row. |
| The config of the `ui` row | Live. The page, and with `serve` its command, are ended and started with the new config. |
| The config of the `mcp` row | Live. The server and its command are ended and started with the new config. What a `submit` entry allows is read at each call, as for the `machines` row. |
| The config of the `machines` row | At the next call of a machine, which reads the file itself. |
| The config of any other row, such as `work` (Slots, Checks, workspaces) | At the next restart. |
| A row added or removed, its plugin, or whether it or a group around it is disabled, for every row | At the next restart, except that `disabled` on the `machines` row itself holds [from the next request](#other-machines), and on the `mcp` row [at once](../mcp/README.md#over-http), although `pendingRestart` names the row. |

`host.status.settings.pendingRestart` names the rows with edits waiting for a restart. It leaves out a
row whose `id` is missing or no text: while the file holds one, `settings.reason` tells of it with the other
faults below.

Each live row is validated by its own rules, then replaced through DSH's
`reconcileProfilePatches` with every other row left as it is. A row that refuses its
edit goes on with the config it has, and the other rows of the same file still apply.
A `schedule`, `machines`, `ui`, `mcp` or Worker row that waits for a restart, such as one the edit
enables, is held to the same rules at once: the restart would fail on a config that
does not fit. So is the `work` row at each edit of its config, which always waits for the
restart. The config of any other row is first read at the restart. A row that is
disabled in the file, itself or by a group around it, is neither checked nor applied,
because a start does not load it. While a Worker row waits for the restart, an Account that two
Worker rows of the file list is told too, with the names of both: a start fails on it. Two things to know of the check:

- For `claude-code` and `codex` it makes the login directory of each Account that the
  row lists, as a start does, also when the edit is taken back before the restart.
- It uses the services that run now. A row that needs one which only the restart brings,
  such as `credentials` enabled in the same edit, can be refused although the restart takes it.

`settings.reason` names each refused row and the fault until the file is fixed, and each
patch that reaches no row, such as one for a row that does not exist. A file
that cannot be read or does not parse changes nothing, and the reason goes once it
can be read, even with its contents unchanged. When it does not parse, the reason gives
the kind, line and column of the error and none of the file's text. Any other reason can
repeat a key or a value of the file, with `<email>` in place of an email, because every
client reads it, the [read-only mode](../mcp/README.md#read-only-mode) included. As at a boot, a credential name that
`.credentials.yaml` does not hold is no refusal: the Account is listed, and is
`signed-out` once it is asked. The `credentials` row follows that file itself, so a
token stored while the Host serves is used by the next Attempt of an Account that
takes steps.

`settings.reason` also tells what the file says and a start passes over without a word.
The rows are judged as all patches of the file leave them, so what a later patch mends is no fault.
Each fault names the row, the line and, where one is at fault, the key, and no value; one whose line is not found, as in a group written without `group: true`, is not told. But for a plain value among the rows of an `insert`, a fault stops no start, and none stops the rest of the edit:

| Fault | What the Host does with it |
| --- | --- |
| An option of the wrong kind, such as a number as `id`, or a `disabled` that is neither a boolean nor a `!!js` expression: YAML reads `no` as a text. | The next start leaves the row out. |
| A row without an `id`. | A start gives it one, by which nothing in the file can name it. |
| A plain value, such as a text, among the rows of an `insert`. | The next start fails on it, whatever a later patch of the file does. |
| A key of a row that the Loader does not define, such as `accounts` beside `config` or `disable`; beside `insert`, any key but `id`. | It has no effect. |
| A patch that gives a row a `config` where an earlier one of the file gave it one. A patch that DSH skips, such as one with another `name` than the row's, gives none. | Only the last one counts. |
| A Schedule whose `project` is no workspace, neither of the file nor of the running `work` row, and had no directory under `projects/` when the file was read. | Each of its Firings is refused when it is due. |

A file that is missing changes nothing at first, and `settings.reason` says so: what it said last
holds, for the `machines` row too. After some ten seconds without it (20 reads in a row) it counts as
removed, and the Host goes on as with a file without patches. Deleting it is thus a way to take every setting back.

A login renewed under the same credential name ends a `signed-out` mark at the next step
routed, without an edit and without a restart. The exception is Claude Code on your own login, whose login the Host does
not read: its mark ends with its rest or at a restart of the Host. The Host goes on believing the other
marks it [learned of the Account](../work/README.md#how-long-an-account-rests), and an
edit of another Account keeps them.

| Mark | Believed | The Account is asked or tried again |
| --- | --- | --- |
| `signed-out` | Until its login changes (not seen for Claude Code on your own login), or its [rest](../work/README.md#how-long-an-account-rests) ends if that is sooner | By the first step routed to it after that. |
| `paused` (the provider blocked another Account) | Until [the pause ends](../work/README.md#when-a-provider-blocks-an-account), also over a restart | By the first step routed to it after that. |
| `resting` (an overloaded answer) | Until its rest ends | By the first step routed to it after that. |
| `over` (out of quota) | 30 minutes, or until its window resets or its rest ends if that is sooner | By the first step routed to it after that. |
| `over`, of a Worker that cannot say its quota (the website rows, and Claude Code on your own login) | Until its window resets, or its rest ends when the service gave no reset | By the first step routed to it after that. |

Meanwhile a step goes to another capable Account, or waits while one is busy or
[back within the hour](../work/README.md#waiting-for-a-worker-to-be-back). With
none left the step fails, and a failed step ends its Work unless a pool can go on
without it. To clear the mark sooner, remove the Account from its row and add it
back, as two edits: save the removal, see that `system worker list` no longer names
the Account, then save it again. Do not do so with the only Account of `claude-code`: while
the row lists none, its steps run on [your own login](../runtime/README.md#the-row). Restart
the Host there. A Host restart clears `signed-out` and `over` too, and
keeps `resting`.

The Host stops the Schedules and waits for their pending admissions before it replaces
the `schedule` row. The Workers of a Worker row are
[replaced in one step](../work/README.md#replacing-workers): a running Attempt goes on.

### Other machines

Two rows say from which other machines sessions may submit Works. With a token, one `submit` entry of the
[`mcp` row](../mcp/README.md#over-http) is enough ([steps](../../docs/operations/mcp-over-tailnet.md)): until the end of
its last day it allows its name what `names` allows. The `machines` row lists the machines that use, for a Host's machine
without Tailscale, an SSH key for [`system mcp --submit <machine>`](../mcp/README.md#submit-mode)
([steps](../../docs/operations/setup.md#submit-from-another-device)). The Host sees the name and not the way it came, so an
SSH key with the name of an entry is let in too. The fields of the `machines` row:

| Field | Default | Meaning |
| --- | --- | --- |
| `names` | `[]` | The names, each of lower-case letters, digits and single hyphens, at most 40 characters. |
| `works` | `3` | The most Works of one machine that have not ended, a whole number of at least 1. `works` of an entry takes its place for that device; for a name that `names` lists too, the smaller of the two holds. |

The Host reads both rows from the settings file at each request that
[names a machine](../api/README.md#a-session-on-another-machine), so an edit holds from
the next request on, also over a connection that is open. It refuses every machine when
the file cannot be read as patches, when the config of either row does not fit, and while the `machines` row
has `disabled: true`; `settings.reason` says what does not fit. The entries of an `mcp` row with
`disabled: true` allow nothing. A config that does not fit
stops a boot, as that of any row does. What the rows do not limit is a request without a
name: whoever reaches the socket is the Host's own user.

From another machine the Host refuses a Workflow with a program step that gets a checkout, a
worker step without `instructions` that reads or changes a repository: it runs commands of the
repository outside every sandbox. Of the bundled Workflows that is `engineering`, for the
[commands of its case](../verification/README.md#engineering-workers); submit it on the Host's own machine.

### The install

The install is `source/`, `releases/`, `current`, `bin/system` and `node/` in the [Host home](#the-host-home), whose table
says what each is. `host update` keeps the first four: they follow `origin/main` as `source/` fetches it (the running
code's origin counts for its first clone), and only `host update` changes them.

- `host unit` run from a release names `current`, so a restart runs whatever `current` names.
- The launcher is a small `sh` script that an update takes from the release `current` names: `system mcp` runs the MCP
  server, `system update`, `system unit` and `system backup` run `host`, and any other command runs the command line, each
  from that release, with `SYSTEM_HOME` set to this home.

`host update [--to <rev>]` does what follows, in order; what to do when it fails is in
[When something fails](../../docs/operations/setup.md#when-something-fails). Beyond these
four it writes to the Host home only the home of its trial and, on macOS, its [lock file](#locks): it never reads or
changes the store, the attachments and `accounts/`, and never writes a unit file: [how an installed one gets a new text](../../docs/operations/setup.md#install-the-host).

| Part | What the update does |
| --- | --- |
| Lock | The update lock, not that of the Host, which serves meanwhile. Boot trials that killed updates left in the home, and those of this user in the temporary directory, where older releases make them, are then removed; one that cannot be is named on stderr, and the update goes on. One whose Host boots is locked and stays. In the temporary directory the update that made one can lock it too, before its Host boots; not every older release does. A [lock](#locks) is not seen from another network namespace on Linux. |
| Fetch | The clone may take 30 minutes and the fetch 5; each says so on stderr before it starts. A clone that fails, or passes its limit, leaves no `source/`. What git started for either is ended with it; when that cannot be confirmed, stderr says so. When the fetch fails or passes its limit, the update goes on, and says so, only for a `--to` that is a full commit id `source/` holds: the way back needs no remote. For any other `<rev>` it exits 1 with the words of git and switches to no release; a `source/` cloned just before stays. `<rev>`, `origin/main` when absent, is a branch of `origin` first, also when a tag has that name, then whatever git reads it as in `source/`. One that names no commit fails. |
| Release | A directory `releases/<commit>` that is there already is used only when it is a worktree of `source/` at that commit with its tracked files unchanged. Otherwise it is replaced, unless `current` names it: a Host may run from it, so the update exits 1 and changes nothing. When `source/` lacks a tree or a file of the commit, the update exits 1 with the words of git and switches to no release. The install from the lockfile runs also in a release that is used again, so running a killed update again finishes it. One killed after it restarted the Host is not taken back by the next run, also when that goes to a newer commit. |
| Trial | `host check` of the release in a home of its own, `system-trial-<six random characters>` in the Host home, with copies of `cordis.patch.yml` and `.credentials.yaml`, removed afterwards, also on SIGINT, SIGTERM or SIGHUP. What a killed trial left in the home is not removed by an [older release](../../docs/operations/setup.md#what-closes-the-way-back). Any exit but 0 fails the update. Of the report the reason quotes only the `id` of each row `not mounted`, because the trial runs on the operator's settings; before them stands the end of what `check` wrote on stderr, which can cut the fault of a row. `host check`, run from that commit with the same settings, shows there the field of each refused row and the repair. |
| Host | A Host that listens and leaves 3 asks in a row for `host.status` unanswered, here or during the wait, fails the update before it switches. With no Host listening when it is first asked, after the trial, the update only switches. |
| Checkout | A Host that runs from a checkout is never restarted, also when the unit runs it: the update switches and says so. That Host moves to the install when the unit that `system unit` prints is installed and restarted. |
| Main process | A Host that is ready on the target is left as it is. Any other is restarted only when its `pid` is the main process of the unit, asked before and after the wait. No `systemctl`, a unit that runs nothing, or a Host that reports no `pid` counts as a Host that is not the unit's: the update switches, and says that whoever started that Host restarts it. When systemd cannot be asked, the update exits 1 before it switches. |
| Wait | Without a time limit, until `works.running` of `host.status` is 0, which counts a Work whose publication try is in flight. A Host that stops listening meanwhile is waited for: the unit starts one that failed again after 60 seconds. Once it answers, the update goes on as before. After 300 s without a Host, as when a person stopped it, the update exits 1 before it switches. |
| Switch | `current` is replaced atomically, by a rename. |
| Restart | The Host is up when it answers ready from the new release and its `pid` is the unit's main process. An error or an unreadable answer is asked again, for 300 s in all, the time the asks take included; a unit without a main process, or a ready answer from another release, fails at once. |
| Going back | When the restart fails or the Host does not come up, `current` names `previous` again and the Host is restarted by the same rule. Without a `previous` release nothing is restarted again. The message names the commits and says whether the Host answers. |
| Launcher | When `bin/system` cannot be written, the update exits 1 with `current` on the new release. |
| Skill links | Only for the Host home `~/.system`; an update of any other changes nothing in the home directory. Once `current` names the target and the launcher is written, `~/.agents/skills`, `~/.claude/skills` where `~/.claude` is there and `~/.gemini/config/skills` where `~/.gemini/config` is there get a missing link to each directory of `packages/mcp/skills` of the release and to each skill that its `development` Workflow [gives to Workers](../work/README.md#what-system-gives-every-worker), and `~/.agents/AGENTS.md` one to `.agents/shared/AGENTS.md`. Each leads through `~/.system/current`. In these directories and in `~/.agents`, a link that leads into `current` and opens nothing there is removed. Anything else stays as it is, and stderr names it when it stands where a link belongs. A directory whose links cannot be kept, or a release whose skills cannot be read, is one line on stderr, and the update goes on. |
| Removal | Every release but the target and `previous`, and only when the Host answered ready from a release before the switch and `previous` is not `null`. When no Host listens, or it is not ready, runs from a checkout or reports no `root`, nothing shows that a release that stays has worked; when `previous` is `null`, the way back is not known and may be any of the others. None is then removed, until an update that finds both. A failed update does not come to it. |
| Last ask | An update that restarted nothing asks for `host.status` once more, and says on stderr when no Host answers: none runs, or it is still starting or does not come up. An error or silence is no answer. The exit status stays 0. |

It prints `{"release": "<commit>", "previous": "<commit>" | null, "restarted": true | false}`
on success; progress and errors go to stderr. `previous` is the release the Host ran, or
the one `current` named when no Host answered from a release or the Host ran the target;
`null` when that is the target too, or when `current` named none, as at a first update.

### Under launchd on macOS

The parts above name the unit of systemd, which keeps the Host on Linux. On macOS `host unit`
and `host update` speak to launchd instead, and differ only as follows. Neither
installs anything or asks for root. How a Mac is reached from another machine, and what has been
tried on one, is in [Add another machine](../../docs/operations/add-a-machine.md).

`host unit` prints a LaunchDaemon for `/Library/LaunchDaemons`, because a
LaunchAgent starts only when the person logs in. Its `Label` is `system-host`,
its `UserName` is who ran the command (run as root, with `sudo` for one, it
prints nothing and exits 2, so run it as the user the Host is for), its `PATH` and `SYSTEM_HOME` are those of
the unit, and it has `RunAtLoad`, `KeepAlive`, `ExitTimeOut` 30 and
`ThrottleInterval` 5. Output goes to `logs/host.out.log` and `logs/host.err.log`
in the Host home; make the `logs` directory before the job is loaded.

launchd loads the job from `/Library/LaunchDaemons/system-host.plist`, owned by
`root:wheel` with mode `0644`.
[`install.sh`](../../docs/operations/setup.md#the-host-on-macos) does this for an install. By
hand, only the last two commands need root; run from a checkout as here, the job serves that checkout, and with
`~/.system/bin/system unit` in place of `pnpm --silent host unit` it serves the install. The block stops at the first
command that fails, and before the two when the property list was not written whole, as on a full disk:

```sh
(
  set -e
  mkdir -p -m 700 ~/.system ~/.system/logs
  pnpm --silent host unit > system-host.plist
  tail -n 1 system-host.plist | grep -qx '</plist>' || { echo 'the property list was not written whole; nothing was installed' >&2; exit 1; }
  sudo install -o root -g wheel -m 0644 system-host.plist /Library/LaunchDaemons/system-host.plist
  sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist
)
```

| Part of `update` | Under launchd |
| --- | --- |
| Main process | `launchctl print system/system-host`, of which only the `pid = <n>` line is read; Apple does not promise that output. When the command fails or prints no such line, the answer is unknown, not "no process", except in the wait for a release that exits at start (below): the update exits 1 before it waits or switches, changes nothing and quotes what `launchctl` said. So an update of a Host that runs from a release needs the job loaded and running. After the switch, an unknown answer is asked again, by a restart and by the wait that follows it. |
| Restart | No root, so no `launchctl` restart: the update sends SIGTERM to the Host, a process of its own user, waits for it to end (SIGKILL after 30 s), and launchd starts it again because of `KeepAlive`. Without a pid there is nothing to signal: the update asks again every 500 ms for 30 s, longer than `ThrottleInterval`, and signals the process it is then given, which may have started before `current` moved. With no pid in that time the restart was not made: the update does not wait for the Host, and goes back or fails. |
| What a failed switch says | When the last answer about either restart is unknown, the message says that the Host could not be confirmed on the new release, not that it did not come up, and quotes what `launchctl` said. Unless the Host was seen up on the earlier release, the update asks `host.status` once more at the end and names the release that answers, or says that the Host does not answer. That can be another release than `current` names: launchd starts the one `current` names when that Host ends. |
| A release that exits at start | launchd starts it again and again, and names no process between its tries, so the update gives up after the 300 s and then goes back. Once a print of that wait has named a pid, a later one that succeeds without a pid line says that the job runs nothing: the message is that the Host did not come up, whichever print came last. A last print that fails, or a wait in which none named a pid, stays unknown. |

launchd cannot except single exit statuses from `KeepAlive`, as the unit does for
2 (usage) and 3 (another Host serves the home). After either, launchd starts the
job again every 5 seconds for as long as it is loaded: `logs/host.err.log` gains
the same usage text, or `host: a Host is already running on ...`, each time, and
`launchctl print system/system-host` shows the job without a lasting `pid`. It
ends when the cause is removed (the other Host is stopped, or the property list
is corrected) or the job is unloaded with `sudo launchctl bootout
system/system-host`. A Host that the job keeps is stopped the same way: after a
plain SIGTERM it is started again.

For a workspace with an explicit pull request destination, the Host publishes a
passed candidate after recording the Work's final result, or, of a `development` Work that
[reviews its change](../work/README.md#review-and-repairs-inside-a-work), before it. `work.publish` retries
that Effect once the Work has ended and `work.show` reads live GitHub state without changing the result.
The Host needs git access and a signed-in `gh`; unavailable `gh` fails publishing,
not startup. See [workspace setup](../../docs/operations/setup.md#add-a-project).
