# host

Owns the composition root and the Host's lifecycle: the Profile, the launcher that
boots it and serves clients, the readiness report and the Host lock. It holds no
Work ledger; that is the `work` row's.

Built on Cordis and DSH, used as a library of plugins and not as an application:
DSH's boot library (`@deepseek-ai/dsh-app-boot`) starts Cordis and its Loader on
one configuration file, and DSH's own plugins are the store, the attachments and
the process supervisor. There is no DSH launcher, profile directory or bundle, and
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
| `src/machines.ts` | The `machines` row, and what the Host allows a [machine](#other-machines) at each of its calls. |
| `src/unit.ts` | What `host unit` prints: the systemd user unit, or on macOS the [launchd property list](#under-launchd-on-macos). |
| `src/service.ts` | What `host update` asks of whatever keeps the Host, its main process and a restart: of systemd on Linux, of [launchd](#under-launchd-on-macos) on macOS. |
| `src/lock.ts` | The [locks](#locks) of a home: `Host`, `Host update` and `Host backup`. |
| `src/home.ts` | Opens the [Host home](#the-host-home), closed to other users. |
| `src/awake.ts` | Keeps a [Mac awake](#a-mac-stays-awake) while `serve` runs. |
| `src/release.ts` | The install and `host update`: the release, the switch, the launcher, and whether a root is a release of the home. |
| `src/backup.ts` | [`host backup`](#backup): the checked copy of the store, the attachments and the settings. |
| `src/scratch.ts` | What [`host scratch`](#a-scratch-host) serves on: the temporary home and repository, and the limit on Works. |
| `tests/` | `awake.test.ts` runs `serve` as if on macOS, with a stand-in for `caffeinate`; `update.test.ts` runs `host update` against a scratch origin of fake releases (`fixtures/`); `boot.test.ts` boots a real Host in a temporary home; `lock.test.ts` holds a lock against a second process; `service.test.ts` drives launchd's side of an update through stand-in commands and a clock; `readiness.test.ts` covers the report alone; `status.test.ts` the bounds of `status`, what it must not hide, and what an edit of a work list leaves as it was; `layers.test.ts` holds the imports of every package to the [table of layers](../README.md#layers); `work.test.ts` is the whole path of a Work through a real `host serve` (it takes the first output as readiness, whatever it says), `host backup` on its home, and a Host on the [store of the previous release](../../docs/operations/recovery-and-releases.md#remake-the-store-of-the-previous-release), and `store.test.ts` holds that store to every kind of record. |

## Locks

One Host per home (`Host`), one update per home (`Host update`), and one backup of
a home and into a destination (`Host backup`), which a [cleaning](../research/README.md#what-cleaning-removes)
that removes texts holds too: neither starts beside the other, and a backup refused for a
cleaning also says that a `Host backup` is running. The kernel holds each and releases it
when the process dies, however it dies; a child of that process does not keep it.

| Platform | The lock |
| --- | --- |
| Linux | An abstract Unix socket named after the lock and the canonical home. No file exists. |
| macOS | An exclusive `flock` on `host.lock`, `host-update.lock` or `host-backup.lock` in the home, or in the destination of a backup; mode 0600. The file stays and blocks nothing. Deleting it by hand while the lock is held defeats the lock: the next process locks a new file. |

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
| `evolution` | [`@system/evolution`](../evolution/README.md) | Carries a finding that a client started through its check, change, review and repairs; mounted and off, with `on: false`, by default. |
| `machines` | `@system/host/machines` | Names the [other machines](#other-machines) that may submit Works; none by default. |
| `ui` | [`@system/ui/row`](../ui/README.md#the-row-of-the-host) | Runs the dashboard as a process beside the Host, once the Host serves; none without `allow` and a `port` or `serve`. A change of its config in `cordis.patch.yml` is applied by the running Host. |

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
| 0 | `check`: ready. `serve` and `scratch`: stopped cleanly after a signal. `update` and `backup`: done. |
| 1 | `check`, `serve`, `update`: the [home](#the-host-home) belongs to another user. `check`: a row did not mount, so the Host is not ready; `serve` does not start, and leaves every [Work](../work/README.md#routing) as it is. `update`: the update failed and `current` names what it named before, except when only the launcher could not be written: the message then names the new release. `scratch`: an Account is not in the settings, or the Host did not start. `backup`: no copy was made, and every older one stays. An older one that cannot be removed is no failure: [Kept](#backup). |
| 2 | Usage, an empty `--to` included. `unit` on macOS: it was run [as root](#under-launchd-on-macos). |
| 3 | `serve`: a Host is already running on this home; ask it instead: `pnpm system host status`. `update`: another update is running on this home. `backup`: another backup of this home, or into this destination, is running, or a [cleaning](#locks) of this home. |

`unit` prints a systemd user unit that runs `host serve`, with the Node it was run
with and the `PATH` of the shell that asked, and boots nothing. Run from a release
of [the install](#the-install) the unit serves whatever `current` names; run from
a checkout it serves that checkout. [Install the Host](../../docs/operations/setup.md#install-the-host)
says how to install it, and [Update and go back](../../docs/operations/setup.md#update-and-go-back)
how `update` is used. On macOS it prints a [property list](#under-launchd-on-macos) instead.

A row is `mounted`, `disabled` or `not mounted`. The Host is ready when no enabled
row is `not mounted`. `check` writes only the report to stdout; pnpm adds its own
banner unless called as `pnpm --silent host check`.

`serve` listens on `host.sock` in the Host home and prints one line,
`{"listening": "<socket>", "pid": <pid>}`, when it does. Clients reach it through
the [MCP server](../mcp/README.md) or the [command line](../cli/README.md). On a
signal it stops listening and Schedules, cancels every running Attempt, waits for its outcome,
disposes the rows and exits 0. After a killed Host, the controller
[settles running Attempts](../work/README.md#slots-ownership-and-restart) before
recording them lost. A lost or cancelled Attempt reopens its step once: after restart
the same Work goes on with another Worker, or repeats its Check on the same candidate.
A second such interruption of that step fails the Work. A stopping Host records
outcomes and starts nothing. `host.status` reports `slots`, names `unconfirmed` Attempts and lists `schedules`: their next times, last Works with status and retry flag, and reasons. The Host starts Schedules after all rows are ready; it asks systemd for the next calendar elapse, catches up once after downtime and asks a failed Question once more ([operation](../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator)). A Host whose `schedule` row is disabled serves without Schedules.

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
| Holds | `state.sqlite`, `attachments/` (without its staging directory), `cordis.patch.yml`, `projects/`, [`reports.yml`](../reports/README.md#settings) and the Schedule state in `schedules/`, each when the home has it, and `backup.json`, which marks the directory as this command's and records the home's real path. |
| Symlinks | The store and those entries may be symlinks, and are followed; the write-ahead log of a linked store is read beside the file the link leads to. No symlink below them is followed. One whose real target is within an entry that copies it is made again as a relative link to the same file of the copy, even when another entry excludes that target. Every other one (to a login, to anything outside, broken or a loop) is left out, and `leftOut` lists it. |
| Never holds | A login: `.credentials.yaml` and `accounts/`, neither through a symlink nor as the same file under another name, by a hard link or by a rename while the backup runs. That covers each file reached through `accounts/`, linked Account directories included, and what is saved under its path or in those directories meanwhile. A file is the same by its inode number and its time of birth; where every path of the logins has 0 or its time of the last change for a time of birth, the file system is not taken to tell that time, and a file with the number of a login is left out as that login. Not recognised is a login whose text was written to another file, a file of a copied entry to which a link among the logins is made only once the files are being copied, one first saved while the backup runs and then moved or linked into a copied entry, one that takes the place of a file in the instant that file is copied, and a file to which a link among the logins leads only once the files are being copied, having led to nothing before, or only between the two looks for logins, before and after the store is copied. Linked login directories are walked once each, so loops end. After a [restore](../../docs/operations/recovery-and-releases.md#back-up-and-restore), sign in to every Account again. |
| Order | The store first, with SQLite's online backup, then the files. An attachment is written before the record that names it, so the copy holds each file its records name, but those of texts that a cleaning removed. A file that is saved by a rename meanwhile is in the copy as it was before or after. |
| Attachments | An attachment whose bytes equal those of the newest complete backup of this home is a hard link to that copy. Nothing is linked to the live home. A run reads both to compare them. |
| Check | The copy of the store passes SQLite's integrity check, and the file of every Artifact record that no [cleaning](../research/README.md#what-cleaning-removes) marked as removed is in the copy with the recorded size and SHA-256. A failure names the Artifacts. |
| Complete or nothing | The copy is made under `.system-backup-partial-` followed by its UTC timestamp and renamed after the check. A failed run removes it; the next run removes leftovers with exactly that name format. Other names stay. |
| Kept | The newest `--keep` complete backups of this home, 7 by default. One counts when its directory belongs to the user who runs the command and holds a store and the whole `backup.json`. Older ones are removed only after a new one passed. One that cannot be removed, or a leftover, is named on stderr, and that run still makes its copy; so do later ones, which try again. A backup of another home, and anything else in the destination, stays. |

It prints `{"path", "works", "artifacts", "bytes", "notIncluded", "leftOut"}`:
`bytes` is the size of the files in that backup, shared ones included,
`notIncluded` says what to sign in to after a restore, and `leftOut` lists the
paths left out of the copied entries: excluded logins, unresolved links (including a broken entry itself), and paths that vanish before they are read. An entry absent at the start is not listed. A copy on the same disk as the home does
not survive the loss of that disk: `--to` names another one. The setup guide has
the [daily timer](../../docs/operations/setup.md#back-up-every-day).

### A scratch Host

`host scratch` serves the code it is run from without touching the installed Host:
to try a change, or to [rehearse a release](../../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine).
It reads the settings of the Host home and boots with these differences:

| Part | On the scratch Host |
| --- | --- |
| Home and store | A new directory under the system temp directory, `system-scratch-*`, with an empty store. |
| Attempts | In a directory of their own beside it, `sysa-*`, for this user alone. The name is short because the [sandbox of Claude Code](../runtime/README.md#temporary-directories) takes no long path: under `/tmp` it fits any user ID. With a longer `TMPDIR` and `sandbox: true`, an Attempt can fail and ask for a shorter `root`: start the command with `TMPDIR=/tmp`. |
| Accounts | Only those named by `--accounts`, with their settings. A Runtime or website with none of them is disabled. |
| Reads | The installed Host home is added to [`denyRead`](../runtime/README.md#paths-of-your-own-denyread) of `claude-code`, and of `codex` with `sandbox` on: with it off, the field has no effect there. An `allowWrite` that holds the installed home then fails each Codex Attempt. |
| Logins and tokens | The installed ones, used in place: `accounts` is a link, and the `credentials` row reads the installed `.credentials.yaml`. |
| Workspace | One new git repository, whose Check is `node --test`. It publishes nothing. |
| Schedules, Memory | None. |
| The dashboard | None: the row `ui` is disabled. |
| [Other machines](#other-machines) | None: it refuses each. |
| Works | At most `--works`; a Work beyond that is refused. No limit without it. |

Its one line of output adds `home`, `repository` and `attempts`, the directory of its
Attempts, to that of `serve`. Ask it with
`SYSTEM_HOME=<home> pnpm --silent system ...`. When it stops, it removes the home,
the repository and the worktrees; the installed logins stay. It tries both directories,
and names each that it cannot remove on stderr, `host scratch: removing <path>: <error>`,
with the exit status unchanged. A SIGKILL leaves them:
[what to delete then](../../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine).

## The Host home

`SYSTEM_HOME`, or `~/.system`. Everything System stores is there. DSH's plugins
place their files through `DSH_HOME`, and the launcher always sets that to the Host
home: a `DSH_HOME` already in the environment, or DSH's default `~/.dsh`, may
belong to a DSH installation and is never used. A Host writes `state.sqlite`, the
attachments, `host.sock`, Schedule state under `schedules/` and a directory for each Account under `accounts/`; on macOS
also a [record of each running job](../runtime/README.md#in-place-of-the-namespace-on-macos) under `namespaces/`. It
reads `.credentials.yaml`, which the operator writes, and leaves anything else in
the home alone. `projects/<name>/` is where the people and sessions that work on a
project keep its `memory.md` (facts that stay true), which the Host reads at
admission and gives to every Worker of a Work on that Project. The
[other notes](../../docs/operations/coordinator-notes.md) a coordinator keeps beside
it, the Host does not read, except what [`status`](../api/README.md#the-status) shows of `HANDOFF.md` and `TODO.yml`. Questions are `.yml` Task files under `projects/<project>/schedules/<name>/`, read afresh at each Firing. Under
`projects/` a Host writes one file, the `TODO.yml` of a Project, and only when a
Coordinator calls `todo.add` or `todo.change`: it writes a new file beside it,
`TODO.yml.new`, and renames that into place with the same mode, so a write that is cut
off leaves the earlier file whole. It keeps no copy and does not run git in the home.

The home is its user's alone. `check`, `serve` and `update` make it with mode 0700 when it is not there, set one that is
open to others to 0700 with one line on stderr, and refuse one of another user with exit 1. A home that is a link is judged
by the directory it leads to.

DSH's native modules are loaded from the release itself: the launcher sets `NARB_DISABLE_NATIVE_CACHE=1`, without which
their loader keeps a copy of them in the temporary directory and loads that.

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
| The config of the `machines` row | At the next call of a machine, which reads the file itself. |
| The config of any other row, such as `work` (Slots, Checks, workspaces) | At the next restart. |
| A row added or removed, its plugin, or whether it or a group around it is disabled, for every row | At the next restart. |

`host.status.settings.pendingRestart` names the rows with edits waiting for a restart.

Each live row is validated by its own rules, then replaced through DSH's
`reconcileProfilePatches` with every other row left as it is. A row that refuses its
edit goes on with the config it has, and the other rows of the same file still apply.
A `schedule`, `machines`, `ui` or Worker row that waits for a restart, such as one the edit
enables, is held to the same rules at once: the restart would fail on a config that
does not fit. The config of any other row is first read at the restart. A row that is
disabled in the file, itself or by a group around it, is neither checked nor applied,
because a start does not load it. Two things to know of the check:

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

A login renewed under the same credential name ends a `signed-out` mark at the next step
routed, without an edit and without a restart. The exception is Claude Code on your own login, whose login the Host does
not read: its mark ends with its rest or at a restart of the Host. The Host goes on believing the other
marks it [learned of the Account](../work/README.md#how-long-an-account-rests), and an
edit of another Account keeps them.

| Mark | Believed | The Account is asked or tried again |
| --- | --- | --- |
| `signed-out` | Until its login changes (not seen for Claude Code on your own login), or its [rest](../work/README.md#how-long-an-account-rests) ends if that is sooner | By the first step routed to it after that. |
| `resting` (an overloaded answer) | Until its rest ends | By the first step routed to it after that. |
| `over` (out of quota) | 30 minutes, or until its window resets or its rest ends if that is sooner | By the first step routed to it after that. |
| `over`, of a Worker that cannot say its quota (the website rows, and Claude Code on your own login) | Until its window resets, or its rest ends when the service gave no reset | By the first step routed to it after that. |

Meanwhile a step goes to another capable Account, or waits while one is busy or
[back within the hour](../work/README.md#waiting-for-a-worker-to-be-back). With
none left the step fails, and a failed step ends its Work unless a pool can go on
without it. To clear the mark sooner, remove the Account from its row and add it
back, as two edits: save the removal, see that `system worker list` no longer names
the Account, then save it again. A Host restart clears `signed-out` and `over` too, and
keeps `resting`.

The Host stops the Schedules and waits for their pending admissions before it replaces
the `schedule` row. The Workers of a Worker row are
[replaced in one step](../work/README.md#replacing-workers): a running Attempt goes on.

### Other machines

The `machines` row lists the machines whose sessions may submit Works through
[`system mcp --submit <machine>`](../mcp/README.md#submit-mode)
([steps](../../docs/operations/setup.md#submit-from-another-device)):

| Field | Default | Meaning |
| --- | --- | --- |
| `names` | `[]` | The names, each of lower-case letters, digits and single hyphens, at most 40 characters. |
| `works` | `3` | The most Works of one machine that have not ended, a whole number of at least 1. |

The Host reads the row from the settings file at each request that
[names a machine](../api/README.md#a-session-on-another-machine), so an edit holds from
the next request on, also over a connection that is open. It refuses every machine when
the file cannot be read as patches, when the row's config does not fit, and while the row
has `disabled: true`; `settings.reason` says what is wrong. A config that does not fit
stops a boot, as that of any row does. What the row does not limit is a request without a
name: whoever reaches the socket is the Host's own user.

### The install

The install is these paths in the Host home. `host update` keeps the first four:
they follow `origin/main` of the repository the running code is in, and only
`host update` changes them. `node/` is written by
[`install.sh`](../../docs/operations/setup.md#install-with-one-command) alone.

| Path | What it is |
| --- | --- |
| `source/` | A clone of that repository, cloned at the first update and fetched at every one. |
| `releases/<commit>/` | One release: a detached worktree of `source/` at that commit (the full 40-character id), with its production dependencies installed. |
| `current` | A relative symlink to `releases/<commit>`: the release a Host start runs. `host unit` run from a release names `current`, so a restart runs whatever `current` names. |
| `bin/system` | The launcher, a small `sh` script that an update takes from the release `current` names: `system mcp` runs the MCP server, `system update`, `system unit` and `system backup` run `host`, and any other command runs the command line, each from that release, with `SYSTEM_HOME` set to this home. |
| `node/v<version>/` | The Node an install made by `install.sh` runs on: the official build of nodejs.org. |

`host update [--to <rev>]` does these in order, and writes to the Host home nothing
else but, on macOS, its [lock file](#locks) (the store, the attachments and `accounts/` are never read or changed):

1. Takes the update lock; a second update exits 3. It does not take the Host lock: the Host serves during an update. Then it removes the directories of boot trials (step 5) that killed updates of this user left in the temporary directory, whichever home they were for. One in use is locked and stays (a trial by a release that does not lock it is locked only once its Host boots, and on Linux a [lock](#locks) is not seen from another network namespace); one that cannot be removed is named on stderr, and the update goes on.
2. Clones `source/` from the `origin` of the running code when it is missing, then runs `git fetch --prune origin` in it.
3. Resolves the target, `--to <rev>` or `origin/main`, to a commit. A rev is looked up among the branches of `origin` first, so `main` is the `main` just fetched, also when a tag has that name; one that names no branch there is what git reads it as in `source/`: a commit id, a tag, `origin/dev`. A rev that names no commit fails.
4. Uses `releases/<commit>` only when it is a worktree of `source/` whose `HEAD` is the commit and whose tracked files are unchanged (installed dependencies are not tracked). Any other directory there is removed, its worktree registration included, and added again; but when `current` names it, the update exits 1 before it installs anything, with a reason that names the release, and touches neither the directory nor `current`, because a Host may run from it. When `releases/<commit>` is missing, it removes a worktree registration left for that path without its directory, then adds the release; it then always runs `corepack pnpm install --frozen-lockfile --prod` in it, so an update that was killed is finished by running it again. A failed install fails the update.
5. Runs a boot trial: the release's own `host check` on a temporary `SYSTEM_HOME` that holds copies of `cordis.patch.yml` and `.credentials.yaml`, removed afterwards. SIGINT, SIGTERM or SIGHUP during the trial kills the boot, removes the directory, and then ends the update as that signal does; `current` is untouched. The trial never opens the real home. Anything but exit 0 fails the update; when `check` printed a readiness report on standard output, the reason names the `id` of each row that is `not mounted` (and nothing else of what it printed there, because the trial runs on a copy of the operator's settings). Before them stands only the end of what `check` wrote on stderr, which can cut the fault of a row; `host check`, run from that commit with the same settings, shows on stderr the field of each refused row and the repair.
6. Asks the Host of this home for `host.status`. A Host that listens and does not answer in time is asked again, here and at every ask of the wait below; after 3 unanswered asks in a row the update exits 1 before it switches, restarts or removes anything, saying that a Host of the home listens and does not answer and that the update can be run again once it answers or is stopped. With no Host listening, it switches. With a Host that runs from a checkout (its `root` is not under `releases/`), it switches and says so: that Host moves to the install when the unit that `system unit` prints is installed and restarted. With a Host that runs from a release, it asks the unit for its main process (`systemctl --user show system-host --property MainPID --value`) and compares it with the `pid` the Host reported. When they are equal, it waits, with no time limit, until no Work is running (`works.running` of `host.status` counts a Work whose publication try is in flight, though its status is `succeeded`), and then switches and restarts; a Host that already runs the target is left as it is. When systemd cannot be asked (`systemctl` ran and failed, for instance "Failed to connect to bus" in a shell without `XDG_RUNTIME_DIR`, or printed anything but a number), the update exits 1 before it waits or switches, changes and restarts nothing, quotes what `systemctl` said, and says to run it from a login session of the user or with `XDG_RUNTIME_DIR` set; a machine with no `systemctl`, or a unit that runs nothing (`0`), counts as a unit that does not run the Host. The same check is made again after the wait for the Works. When they differ, or the Host reports no `root` or `pid` (it predates them), the unit is not what runs the Host of this home: the update switches, restarts nothing, says on stderr that the Host is not the unit `system-host` and is restarted by whoever started it, and reports `restarted: false`.
7. Switches `current` atomically, under a temporary name and a rename.
8. Runs `systemctl --user restart system-host` and, every 500 ms, asks the unit for its main process and `host.status`. The Host is up when it is ready on the new release and its `pid` is the unit's main process. An answer from systemd that cannot be read is neither, and neither is an error or an unreadable reply from `host.status`: it asks again. It failed to come up as soon as the unit has no main process, or its main process answers ready from another root, or after 60 s, the time the asks take included.
9. When the restart fails or the Host does not come up in time, points `current` back at the release the Host ran (the one it named before when no Host answered from a release), restarts again, with the same rule, and exits 1 with a message that names both commits and whether the Host answers on the previous one (an error is no answer). When the Host ran the target already and `current` named it, `current` stays on it, nothing is restarted again, and the message says whether the Host answers.
10. Writes `bin/system`. When it cannot, the update exits 1 with `current` left on the new release, says so and removes nothing. Then it removes every release other than the one `current` names now and `previous`, the release the Host ran before the update (the one `current` named when no Host answered from a release). `previous` is never the target: when the Host runs the target, it is the release `current` named if that is another one, else `null`. A failed update removes nothing.

It prints `{"release": "<commit>", "previous": "<commit>" | null, "restarted": true | false}`
on success; progress and errors go to stderr. The update never writes a unit file.

### Under launchd on macOS

The steps above name systemd, which keeps the Host on Linux. On macOS `host unit`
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
`root:wheel` with mode `0644`. Only the last two commands need root:

```sh
mkdir -p -m 700 ~/.system ~/.system/logs
pnpm --silent host unit > system-host.plist
sudo install -o root -g wheel -m 0644 system-host.plist /Library/LaunchDaemons/system-host.plist
sudo launchctl bootstrap system /Library/LaunchDaemons/system-host.plist
```

| Step of `update` | Under launchd |
| --- | --- |
| Main process | `launchctl print system/system-host`, of which only the `pid = <n>` line is read; Apple does not promise that output. When the command fails or prints no such line, the answer is unknown, not "no process", except in the wait for a release that exits at start (below): the update exits 1 before it waits or switches, changes nothing and quotes what `launchctl` said. So an update of a Host that runs from a release needs the job loaded and running. After the switch, an unknown answer is asked again, by a restart and by the wait that follows it. |
| Restart | No root, so no `launchctl` restart: the update sends SIGTERM to the Host, a process of its own user, waits for it to end (SIGKILL after 30 s), and launchd starts it again because of `KeepAlive`. Without a pid there is nothing to signal: the update asks again every 500 ms for 30 s, longer than `ThrottleInterval`, and signals the process it is then given, which may have started before `current` moved. With no pid in that time the restart was not made: the update does not wait for the Host, and goes back or fails. |
| What a failed switch says | When the last answer about either restart is unknown, the message says that the Host could not be confirmed on the new release, not that it did not come up, and quotes what `launchctl` said. Unless the Host was seen up on the earlier release, the update asks `host.status` once more at the end and names the release that answers, or says that the Host does not answer. That can be another release than `current` names: launchd starts the one `current` names when that Host ends. |
| A release that exits at start | launchd starts it again and again, and names no process between its tries, so the update gives up after the 60 s and then goes back. Once a print of that wait has named a pid, a later one that succeeds without a pid line says that the job runs nothing: the message is that the Host did not come up, whichever print came last. A last print that fails, or a wait in which none named a pid, stays unknown. |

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
passed candidate after recording the Work's final result. `work.publish` retries
that Effect and `work.show` reads live GitHub state without changing the result.
The Host needs git access and a signed-in `gh`; unavailable `gh` fails publishing,
not startup. See [workspace setup](../../docs/operations/setup.md#add-a-project).
