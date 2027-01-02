---
summary: What each file in the Host home is, whether it may be deleted, and what System keeps outside it
covers: [packages/host/src/home.ts, packages/host/src/last-use.ts]
---
# The Host home

The home is `SYSTEM_HOME`, by default `~/.system`. Only its user may open it: the Host closes one that is open to others and refuses one of another user.

**Delete nothing marked "No".** What is not named here is yours, such as [your own `.git`](../../../docs/operations/keep-the-host-home-in-git.md). A backup holds [a few of these](backup.md) alone.

Put whatever else you add into the folder of its kind, not beside the folders: a program into `bin/`, say, or a copy to keep into `backups/` under a name of your own. A folder that a client's permissions name by its path moves only together with that permission.

```text
~/.system/
│   settings and notes, which people write
├── cordis.patch.yml, projects/<name>/
│   logins
├── .credentials.yaml, accounts/, mcp/
│   what the Host and its programs keep
├── state.sqlite, -wal, -shm
├── attachments/, schedules/<name>.json
├── elsewhere/, namespaces/, worker/
├── health-check.json, merge-answers.json
├── host.sock, system-trial-*/
│   the dashboard's files
├── ui/
│   └── names.json, logins.json, schedules-aside.yml, approvals.*
│   one install
├── source/             the clone that releases are made from
├── releases/<commit>/  each release, a worktree of source/
├── current             a link to the release that a start runs
├── bin/system          the launcher, which runs current
├── node/v<version>/    the Node of an install by install.sh
│   backups
└── backups/
```

| Entry | May it go |
| --- | --- |
| `cordis.patch.yml`, yours; [`schedule.change`](../../api/docs/schedules.md) writes its Schedules | No: every [setting](settings.md) |
| `projects/<name>/` | No: [people's notes](#the-files-of-a-project) |
| `ui/names.json`, yours | If its labels, emails and free limit resets may be lost |
| `ui/logins.json` | If [when new logins](../../ui/docs/store-a-login.md) were stored may be forgotten, and for Muse whose they are |
| `ui/schedules-aside.yml` | Once its Schedules you want are in `cordis.patch.yml`: nothing reads it |
| `ui/approvals.*` | Yes: nothing reads them |
| `.credentials.yaml`, yours and the dashboard's | No: sign in again |
| `accounts/`, filled by [signing in](../../../docs/operations/add-an-account.md#steps) | No: sign in again, and earlier sessions are lost |
| `state.sqlite`, `-wal`, `-shm` | No: every record, the work lists with their changes, and [the last use of each operation](#the-last-use-of-each-operation) |
| `attachments/` | No: texts, logs and evidence. [Cleaning](../../research/docs/cleaning.md) removes what may go |
| `schedules/<name>.json` | Only that of a removed Schedule |
| `backups/` | Each backup you would not restore |
| `elsewhere/`, `namespaces/` | No: what still runs could not be found, and a step could run twice |
| `health-check.json`, written by a health check outside the Host at the end of each run | Yes: until the next run, [`status`](../../../docs/operations/answer-how-system-is-doing.md#read-status) does not say when it last ran |
| `merge-answers.json`, written by the [merge program](../../merge/docs/what-a-run-does.md#what-it-leaves-for-status) at the end of a run | Yes: until the next run, `status` does not say why an open pull request is not merged |
| `host.sock` | While no Host runs |
| `system-trial-*/`, **with a copy of `.credentials.yaml`** | While no update runs |
| `source/`, `current`, `bin/system` | No: updates, the Host or `system` stop working |
| `releases/<commit>/` | Not the one that `current` names, that the Host runs or that you would go back to |
| `node/v<version>/` | Not the one that `bin/system` and the unit name |
| `worker/` | While no Host uses it |
| `mcp/`, **with a token** | Once the Host no longer knows [the device](../../../docs/operations/mcp-over-tailnet.md#take-one-back) |

A name that ends in `.new` or `.tmp` is left by a killed write, and may go once no program writes there.

Of one product or system:

- `system-muse-*/`, [with a login](../../website/docs/muse.md#the-private-home): while no turn or check runs.
- On macOS `*.lock`: while no Host, check, update, backup or cleaning runs. `logs/`: the files, not the directory. `system-*.plist`: once [installed](../../../docs/operations/install-on-macos.md).

## The files of a Project

The Host writes when a client asks: what the operator said on research, a new Project or topic when it adds one, first made as `.new-project` in the home or `learning/.<topic>.new`, and [a line in `coordinator.md` or `handoff.md`](../../../docs/operations/coordinator-notes.md#read-and-add-through-system), appended, or where that is not enough, as for [a changed passage](../../../docs/operations/coordinator-notes.md#change-or-remove-a-passage), in a whole file first made as `.<note>.md.new`. Unasked it writes only for a Project whose `research/flow.yml` says `by: host`: `research/state/`, `research/events.jsonl` and the outlines in `research/topics/`, for the [rounds of its Topics](../../research/docs/rounds.md) and the [first outlines](../../research/docs/outlines.md) of a direction, `research/directions/` for these and for [what the operator said](../../research/docs/directions.md#when-the-host-carries-a-word-out), and `learning/<topic>.yml`, `research/outcomes.yml` and `research/held.yml`, for [their reports](../../research/docs/report.md). It reads:

- `memory.md` at admission, for [the Workers that get it](../../../docs/operations/add-a-project.md#give-it-its-memory);
- the Questions in `schedules/<name>/*.yml` at each Firing; [`question.change`](../../api/docs/schedules.md#change-a-question) writes them too;
- `handoff.md`, `coordinator.md` and `memory.md` for `notes.show`;
- `project.yml`, `learning/` and the names in `schedules/` for `project.list`;
- `research/` and `learning/` for a session that asks for the [directions of research](../../research/docs/directions.md), and for these rounds.

It does not read `operations/<product>.yml`, which the dashboard shows ([its form](../../ui/src/operations.ts)), nor a `TODO.yml`: the work list is in the store.

The dashboard shows `research/` too ([its form](../../research/src/learning.ts)). There the dashboard, with its setting `feedback`, and the Host, for `research.say`, leave [a file for each thing the operator said](../../ui/docs/answer-research.md#the-file-of-a-press) in `inbox/`, which waits for [the Host or a program outside it](../../research/docs/directions.md#when-the-host-carries-a-word-out): delete none that waits.

## The last use of each operation

The store tells which operations nobody uses. Its table `u_system_operations_last_use` has one record for each operation that was answered over `host.sock`: the operation's name and the UTC day of its last answer. It holds no content of a call: no parameter, result, Project, machine or caller. A call that is refused or fails leaves no record.

The Host writes the record after the first answer of the day, so at most once a day for each operation, and a stop writes what is still queued. When a write fails, the answer goes out all the same, and the Host says it on stderr and tries that operation again on another day or after its next start. When the records cannot be opened, it says so once and keeps none until its next start.

## Outside the Host home

| Place | What it is |
| --- | --- |
| The [unit](../../../docs/operations/install.md) | Keeps the Host running |
| `<home>-replaced/`, `<home>-backups/` | What a [restore](../../../docs/operations/restore-a-backup.md) set aside, and backups of an earlier release |
| The [`root`](../../runtime/docs/settings.md#both-rows) of a Runtime row | The files of each Attempt: outside, so that the whole home can be denied to a Worker |
| The repositories of the workspaces | [Branches of Works](../../git/README.md), and `refs/system/` for the commits that records name |
| `~/.ssh/system-machine` | Reaches [another machine](../../../docs/operations/add-a-machine.md). **This private key has no passphrase: it is a login** |
| Another machine | An account `system`, with `~/.system-workers`, `~/.system-checks` and `~/system-worker`: programs that Attempts run |
| `/etc/apparmor.d/system-*` and `/usr/local/libexec/system/`, on Ubuntu | [What lets `bwrap` make namespaces](../../../docs/operations/when-something-fails.md#allow-bubblewrap-its-namespaces-on-ubuntu-2404) |
