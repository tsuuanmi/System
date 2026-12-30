---
summary: What each file in the Host home is, whether it may be deleted, and what System keeps outside it
covers: [packages/host/src/home.ts]
related: ["[[packages/host/docs/backup]]"]
---
# The Host home

Part of [host](../README.md). The home is `SYSTEM_HOME`, by default `~/.system`. Only its user may open it: the Host closes one that is open to others and refuses one of another user.

```text
~/.system/
├── cordis.patch.yml         settings of the Host
├── reports.yml              settings of the reports command
├── remote-control.txt       directories whose Remote Control servers a script reopens
├── projects/<name>/         notes, Memory, work list and Questions of a Project
├── ui/                      names and set-aside Schedules of the dashboard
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
├── node/v<version>/         the Node of an install by install.sh
├── worker/                  on a worker: its checkout of System
└── mcp/                     on a client: its token, and the header made of it
```

**Delete nothing marked "No".** What is not named here is yours, such as [your own `.git`](../../../docs/operations/keep-the-host-home-in-git.md): the Host leaves it alone. A [backup](backup.md) holds `cordis.patch.yml`, `reports.yml`, `projects/`, `state.sqlite`, `attachments/` and `schedules/`, and nothing else.

| Entry | May it go |
| --- | --- |
| `cordis.patch.yml`, yours; the dashboard writes it [if allowed](../../ui/docs/change-schedules.md) | No: every [setting](settings.md) |
| `reports.yml`, yours | If you do not use [`reports`](../../reports/README.md#settings) |
| `projects/<name>/` | No: [people's notes](#the-files-of-a-project) |
| `ui/names.json`, yours and the dashboard's | If its [labels, emails](../../ui/docs/names.md) and free limit resets may be lost |
| `ui/schedules-aside.yml` | If no [paused or deleted Schedule](../../ui/docs/change-schedules.md) is to return |
| `ui/approvals.*` | Yes: nothing reads them |
| `.credentials.yaml`, yours | No: sign in again |
| `accounts/`, filled by [signing in](../../../docs/operations/sign-in-an-account.md#steps) | No: sign in again, and earlier sessions are lost |
| `state.sqlite`, `-wal`, `-shm` | No: every record |
| `attachments/` | No: texts, logs and evidence. [Cleaning](../../research/docs/cleaning.md) removes what may go |
| `schedules/<name>.json` | Only that of a removed Schedule ([when lost](../../schedule/docs/after-a-restart.md#when-the-state-file-is-lost)) |
| `elsewhere/`, `namespaces/` | No: what still runs could not be found, and a step could run twice |
| `host.sock` | While no Host runs |
| `system-trial-*/`, **with a copy of `.credentials.yaml`** | While no [update](update.md) runs |
| `source/`, `current`, `bin/system` | No: updates, the Host or `system` stop working |
| `releases/<commit>/` | Not the one that `current` names, that the Host runs or that you would go back to |
| `node/v<version>/` | Not the one that `bin/system` and the unit name |
| `worker/` | While no Host uses it: `install.sh` makes it again |
| `mcp/`, **with a token** | Once the Host no longer knows [the device](../../../docs/operations/device-access.md) |

A name that ends in `.new` or `.tmp` is left by a killed write, and may go once no program writes there.

Of one product or system:

- `remote-control.txt`, yours: may go if you do not [reopen Remote Control](../../../docs/operations/reopen-remote-control.md#once-on-each-machine).
- `system-muse-*/`, [with a login](../../website/docs/muse.md#the-private-home): while no turn of Muse runs.
- On macOS `*.lock`: while none of the [commands that lock](run-the-host.md#locks) runs. `logs/`: the files, not the directory. `system-*.plist`: once [installed](../../../docs/operations/install-on-macos.md).

## The files of a Project

The Host writes only when a client asks: `TODO.yml` when it [changes the list](../../api/docs/work-list.md#change-the-list), keeping no copy of the earlier one, and a new Project or topic when it [adds one](../../api/docs/projects-and-topics.md#add-one), first made as `.new-project` in the home or `learning/.<topic>.new`. It reads:

- `memory.md` at admission, for every Worker;
- the Questions in `schedules/<name>/*.yml` at each Firing; the dashboard [writes them](../../ui/docs/change-schedules.md#ask-a-question) too;
- `TODO.yml` and `HANDOFF.md` for [`status`](../../api/docs/status.md);
- `project.yml`, `learning/` and the names in `schedules/` for [`project.list`](../../api/docs/projects-and-topics.md#see-them).

It does not read `operations/<product>.yml`, the limits of a product in use ([its form](../../ui/docs/operations-page.md#the-files-of-a-product)): a program outside the Host writes it, for the dashboard. The [other notes](../../../docs/operations/coordinator-notes.md) it leaves alone.

## Outside the Host home

| Place | What it is |
| --- | --- |
| The [unit](../../../docs/operations/install.md) | Keeps the Host running |
| `<home>-backups/`, `<home>-replaced/` | The [backups](backup.md), and what a [restore](../../../docs/operations/restore-a-backup.md) set aside |
| The [`root`](../../runtime/docs/run-an-attempt.md#the-root) of a Runtime row | The files of each Attempt: outside, so that the whole home can be denied to a Worker |
| The repositories of the workspaces | [Branches of Works](../../git/README.md), and `refs/system/` for the commits that records name |
| Your own logins, token files and client settings, and Tailscale's state | Used where they are, with [links to the skills](update.md#links-to-the-skills) |
| `~/.ssh/system-machine` | Reaches [another machine](../../../docs/operations/add-a-machine.md). **This private key has no passphrase: it is a login** |
| `~/.ssh/authorized_keys` | A line for each [device](../../../docs/operations/connect-with-an-ssh-key.md), bound to one command |
| Another machine | An account `system`, with `~/.system-workers`, `~/.system-checks` and `~/system-worker`: the Node, git and other programs that the commands of Attempts run too, which cannot see the home |
| `/etc/apparmor.d/system-bwrap`, on Ubuntu | [Allows `bwrap`](../../../docs/operations/when-something-fails.md#allow-bubblewrap-its-namespaces-on-ubuntu-2404), and any program through it, to make namespaces |
| `/usr/local/libexec/system/` and `/etc/apparmor.d/system-worker-bwrap`, on an Ubuntu that is a worker | [The bubblewrap of the account](../../../docs/operations/when-something-fails.md#the-bubblewrap-of-a-workers-account) |
