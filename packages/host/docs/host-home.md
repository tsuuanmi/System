---
summary: What each file in the Host home is, whether it may be deleted, and what System keeps outside it
covers: [packages/host/src/home.ts]
---
# The Host home

The home is `SYSTEM_HOME`, by default `~/.system`. Only its user may open it: the Host closes one that is open to others and refuses one of another user.

**Delete nothing marked "No".** What is not named here is yours, such as [your own `.git`](../../../docs/operations/keep-the-host-home-in-git.md): the Host leaves it alone. A backup holds [a few of these](backup.md) alone.

| Entry | May it go |
| --- | --- |
| `cordis.patch.yml`, yours; [`schedule.change`](../../api/docs/schedules.md) writes its Schedules | No: every [setting](settings.md) |
| `reports.yml`, yours | If you do not use [`reports`](../../reports/README.md#settings) |
| `projects/<name>/` | No: [people's notes](#the-files-of-a-project) |
<<<<<<< HEAD
| `ui/names.json`, yours and the dashboard's | If its [labels, emails](../../ui/docs/names.md) and free limit resets may be lost |
| `ui/logins.json` | If [new logins](../../ui/docs/store-a-login.md#what-is-kept) may be forgotten |
| `ui/schedules-aside.yml` | Once its Schedules you want are in `cordis.patch.yml`: nothing reads it |
=======
| `ui/names.json`, yours and the dashboard's | If its labels, emails and free limit resets may be lost |
| `ui/schedules-aside.yml` | If no [paused or deleted Schedule](../../ui/docs/change-schedules.md) is to return |
| `ui/logins.json` | If [when new logins](../../ui/docs/store-a-login.md) were stored may be forgotten |
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
| `ui/approvals.*` | Yes: nothing reads them |
| `.credentials.yaml`, yours and the dashboard's | No: sign in again |
| `accounts/`, filled by [signing in](../../../docs/operations/add-an-account.md#steps) | No: sign in again, and earlier sessions are lost |
| `state.sqlite`, `-wal`, `-shm` | No: every record |
| `attachments/` | No: texts, logs and evidence. [Cleaning](../../research/docs/cleaning.md) removes what may go |
| `schedules/<name>.json` | Only that of a removed Schedule |
| `backups/` | Each backup you would not restore |
| `elsewhere/`, `namespaces/` | No: what still runs could not be found, and a step could run twice |
| `host.sock` | While no Host runs |
| `system-trial-*/`, **with a copy of `.credentials.yaml`** | While no update runs |
| `source/`, `current`, `bin/system` | No: updates, the Host or `system` stop working |
| `releases/<commit>/` | Not the one that `current` names, that the Host runs or that you would go back to |
| `node/v<version>/` | Not the one that `bin/system` and the unit name |
| `worker/` | While no Host uses it |
| `mcp/`, **with a token** | Once the Host no longer knows [the device](../../../docs/operations/mcp-over-tailnet.md#take-one-back) |

A name that ends in `.new` or `.tmp` is left by a killed write, and may go once no program writes there.

Of one product or system:

- `remote-control.txt`, yours: if you do not [reopen Remote Control](../../../docs/operations/reopen-remote-control.md#once-on-each-machine).
- `system-muse-*/`, [with a login](../../website/docs/muse.md#the-private-home): while no turn or check runs.
- On macOS `*.lock`: while no Host, check, update, backup or cleaning runs. `logs/`: the files, not the directory. `system-*.plist`: once [installed](../../../docs/operations/install-on-macos.md).

## The files of a Project

The Host writes only when a client asks: `TODO.yml` when it changes the list, keeping no copy of the earlier one, and a new Project or topic when it adds one, first made as `.new-project` in the home or `learning/.<topic>.new`. It reads:

- `memory.md` at admission, for every Worker;
<<<<<<< HEAD
- the Questions in `schedules/<name>/*.yml` at each Firing; [`question.change`](../../api/docs/schedules.md#change-a-question) writes them too;
- `TODO.yml` and `HANDOFF.md` for [`status`](../../api/docs/status.md);
- `project.yml`, `learning/` and the names in `schedules/` for [`project.list`](../../api/docs/projects-and-topics.md#see-them).
=======
- the Questions in `schedules/<name>/*.yml` at each Firing; the dashboard [writes them](../../ui/docs/change-schedules.md#ask-a-question) too;
- `TODO.yml` and `HANDOFF.md` for `status`;
- `project.yml`, `learning/` and the names in `schedules/` for `project.list`.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

It does not read `operations/<product>.yml`, the limits of a product in use ([its form](../../ui/src/operations.ts)): a program outside the Host writes it, for the dashboard. The [other notes](../../../docs/operations/coordinator-notes.md) it leaves alone.

## Outside the Host home

| Place | What it is |
| --- | --- |
| The [unit](../../../docs/operations/install.md) | Keeps the Host running |
| `<home>-replaced/`, `<home>-backups/` | What a [restore](../../../docs/operations/restore-a-backup.md) set aside, and backups of an earlier release |
| The [`root`](../../runtime/docs/settings.md#both-rows) of a Runtime row | The files of each Attempt: outside, so that the whole home can be denied to a Worker |
| The repositories of the workspaces | [Branches of Works](../../git/README.md), and `refs/system/` for the commits that records name |
| Your own logins, token files and client settings, and Tailscale's state | Used where they are, with [links to the skills](../../../docs/operations/connect-a-coordinator.md#the-skills) |
| `~/.ssh/system-machine` | Reaches [another machine](../../../docs/operations/add-a-machine.md). **This private key has no passphrase: it is a login** |
| `~/.ssh/authorized_keys` | A line for each [device](../../../docs/operations/connect-with-an-ssh-key.md), bound to one command |
| Another machine | An account `system`, with `~/.system-workers`, `~/.system-checks` and `~/system-worker`: programs that Attempts run |
| `/etc/apparmor.d/system-bwrap`, on Ubuntu | [Allows `bwrap`](../../../docs/operations/when-something-fails.md#allow-bubblewrap-its-namespaces-on-ubuntu-2404), and any program through it, to make namespaces |
| `/usr/local/libexec/system/` and `/etc/apparmor.d/system-worker-bwrap`, on an Ubuntu worker | [The bubblewrap of the account](../../../docs/operations/when-something-fails.md#the-bubblewrap-of-a-workers-account) |
