---
summary: What each file in the Host home is, who writes it, whether it may be deleted, and what System keeps outside it
covers: [packages/host/src/home.ts]
related: ["[[packages/host/docs/backup]]", "[[packages/host/docs/update]]", "[[packages/host/docs/project-files]]", "[[docs/operations/setup]]"]
---
# The Host home

Part of [host](../README.md). Code: `src/home.ts`. The home is `SYSTEM_HOME`, or `~/.system`. Everything System keeps is there, but for [what stays outside](#outside-the-host-home).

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

An entry is there once something wrote it. **Delete nothing marked "No".** What is not named here is yours, such as a `.git` of [your own](../../../docs/operations/setup.md#keep-the-host-home-under-version-control): the Host leaves it alone and a backup does not hold it.

## Settings, notes and logins

| Entry | Written by | May it go, and what is lost | In a backup |
| --- | --- | --- | --- |
| `cordis.patch.yml` | You; the dashboard with [`schedules: true`](../../ui/README.md#change-the-schedules-on-the-page) | No: every [setting](settings.md) | Yes |
| `reports.yml` | You | Only if you do not use [`reports`](../../reports/README.md#settings) | Yes |
| `remote-control.txt` | You | Only if you do not use [its script](../../../docs/operations/reopen-remote-control.md#once-on-each-machine), which moves nothing without it | No |
| `projects/<name>/` | People and sessions; the Host only [`TODO.yml`](project-files.md); the dashboard [Questions](../../ui/README.md#ask-and-rest-questions-on-the-page) | No | Yes |
| `ui/names.json` | The [`ui` row](../../ui/README.md#the-row-of-the-host) makes it; you; the dashboard [a label](../../ui/README.md#save-a-label-on-the-page) | Only if its [labels, emails](../../ui/README.md#names-of-accounts) and free limit resets may be lost. The next start makes an empty one | No |
| `ui/schedules-aside.yml` | The dashboard | Yes: [paused and deleted Schedules](../../ui/README.md#change-the-schedules-on-the-page) cannot be taken up again | No |
| `.credentials.yaml` | You. DSH rewrites an older layout at a boot, with `.credentials.yaml.lock` beside it | No: sign in again. A lock that stays while no Host runs may go | Never |
| `accounts/` | The Runtime rows make the [directories](../../runtime/README.md#accounts), the CLIs fill them, you [send logins](../../../docs/operations/setup.md#send-a-login-to-the-hosts-machine) | No: sign in again, and no repair [goes on in an earlier session](../../runtime/README.md#going-on-in-a-session) | Never |

`accounts/` holds the Accounts whose row gives no absolute path.

## State

| Entry | Written by | May it go, and what is lost | In a backup |
| --- | --- | --- | --- |
| `state.sqlite`, `-wal`, `-shm` | The Host. `-wal` holds the latest writes | No: every record | Yes, as one file |
| `attachments/` | The Host | No: the texts, logs and evidence of the [Artifacts](../../artifacts/README.md). [Cleaning](../../research/README.md#what-cleaning-removes) removes what may go | Yes, without `v1/tmp/` |
| `schedules/<name>.json` | The Host: [next time, last Work, history](../../schedule/README.md#time-and-state) | Only that of a removed Schedule. Any other: [when it is lost](../../schedule/README.md#when-the-state-file-is-lost) | Yes |
| `elsewhere/` | The Host, until the end of an [Attempt elsewhere](../../runtime/README.md#where-an-attempt-runs) is proven | No: a step could begin again while the first still runs | No |
| `namespaces/` | The program that runs a command of an Attempt in a [job](../../runtime/README.md#in-place-of-the-namespace-on-macos) | No: a later Host could not find what a killed one left running | No |
| `ui/approvals.json`, `ui/approvals.lock` | The dashboard with `approve` | Only while no dashboard runs: the [approvals that wait](../../ui/README.md#what-the-dialog-does) | No |
| `host.sock` | The Host, at each start | Only while no Host runs: nothing | No |
| `host.lock`, `host-check.lock`, `host-update.lock`, `host-backup.lock` | The [commands that lock](run-the-host.md#locks) | Only while none of them runs: nothing | No |
| `logs/` | launchd. `install.sh` or you make the directory | The files, not the directory | No |
| `system-host.plist`, `system-backup.plist` | `install.sh`, or [you](../../../docs/operations/setup.md#the-host-on-macos) | Once installed: nothing | No |
| `system-trial-*/` | [`host update`](update.md), with a copy of `.credentials.yaml` | Only while no update runs: nothing. The next one removes it | No |
| `system-muse-*/` | The `muse-website` row, [with a login](../../website/README.md#the-private-home) | Only while no turn of Muse runs: nothing | No |

## Code

| Entry | Written by | May it go, and what is lost |
| --- | --- | --- |
| `source/` | `host update` | No: the releases are worktrees of it, and an update to the one `current` names is refused |
| `releases/<commit>/` | `host update` | Not the one that `current` names, that the Host runs or that you would go back to. `update --to <commit>` installs any other again |
| `current` | `host update` | No: neither the Host nor `system` starts |
| `bin/system` | `host update` | No: the command is gone until the next update |
| `node/v<version>/` | [`install.sh`](../../../docs/operations/setup.md#install-with-one-command) | Not the one that `bin/system` and the unit name: the Host does not start |

None is in a backup.

A write that was killed can leave a name that ends in `.new` or `.tmp`, `.current-<pid>`, `system-host.plist.<six characters>`, `bin/.system-<pid>` or `node/.unpack.*`. It may go once no program writes there. So may `source.set-aside-<time>`, a clone that `install.sh` could not use.

## Who may open it

Its user alone. `check`, `serve` and `update` make it with mode 0700, close one that is open to others, with one line on stderr, and refuse one of another user. A home that is a link is judged by the directory it leads to.

The launcher sets `DSH_HOME` to it: one from the environment may belong to a DSH installation. It also sets `NARB_DISABLE_NATIVE_CACHE=1`, so that DSH's native modules load from the release and not from a copy in the temporary directory.

## Outside the Host home

The linked document has each path. The programs to install are in [Prerequisites](../../../docs/operations/setup.md#prerequisites).

| Place | What it is |
| --- | --- |
| `~/.config/systemd/user/system-host.service`, or `/Library/LaunchDaemons/system-host.plist` | The [unit](../../../docs/operations/setup.md#install-the-host), put there by `install.sh` or you. Those of the backup, `reports` and `merge` are beside it. On Linux linger is on, so the Host runs without a login |
| `/var/root/system-*.plist` on macOS | The [copy that only root can change](../../../docs/operations/setup.md#the-host-on-macos), so that what you look at is what is loaded. It stays when the commands stop halfway |
| `~/.local/bin/system` | A link to `bin/system` |
| `/etc/apparmor.d/system-bwrap` on Ubuntu 24.04 | [Lets `/usr/bin/bwrap`](../../../docs/operations/setup.md#allow-bubblewrap-its-namespaces-on-ubuntu-2404), and so any program through it, make namespaces |
| `<home>-backups/`, `<home>-replaced/` | The [backups](backup.md), and what a [restore](../../../docs/operations/recovery-and-releases.md#back-up-and-restore) set aside |
| The [`root`](../../runtime/README.md#the-root) of a Runtime row, by default `<tmpdir>/system-attempts`; none for `antigravity` | The files of each Attempt. Outside, so that the home can be denied to a Worker whole, and on a [short path](../../runtime/README.md#temporary-directories) |
| The temporary directory | `system-check-*` and `system-case-*` of a [Check or case](../../verification/README.md), a [scratch Host](scratch-host.md), short-lived files |
| The directory of [`commandHome`](../../runtime/README.md#the-row) | The `HOME` that sandboxed commands may write. You make it |
| The repositories of the workspaces | The [branches of Works](../../git/README.md), and refs under `refs/system/` that keep the commits which [records name](../../runtime/README.md#settlement-after-a-restart) |
| Your own logins, such as of `gh` | Used where they are. Without an Account in `claude-code`, `~/.claude` too, sessions included |
| The caches of corepack and pnpm | What an [update](update.md) and `install.sh` install with |
| `~/.local/share/claude-backup/rc-<time>/`, `~/.local/share/claude-rc.lock` | Records and lock of [Reopen Remote Control](../../../docs/operations/reopen-remote-control.md#run) |
| `~/.claude/skills/system` and other client settings | The [MCP entry](../../../docs/operations/setup.md#connect-a-coordinator) and the [links to the skills](update.md#links-to-the-skills). [On another device](../../../docs/operations/mcp-over-tailnet.md#register-the-client) they lead to a clone there |
| `~/.ssh/system-machine`, its `.pub`, `~/.ssh/config`, `~/.ssh/<name>.known_hosts` | How the Host reaches [another machine](../../../docs/operations/add-a-machine.md). **The private key has no passphrase: it is a login** |
| `~/.ssh/authorized_keys` | A line for each device that [reads](../../../docs/operations/setup.md#read-from-another-device), [submits](../../../docs/operations/setup.md#submit-from-another-device) or [approves](../../ui/README.md#approve-from-another-device), bound to one command |
| Tailscale [without administrator rights](../../../docs/operations/other-devices.md#install-without-them) | Its programs in `~/.local/bin`, unit, socket and state, which holds the machine's key |
| Files you make for one use | A [token file](../../../docs/operations/mcp-over-tailnet.md#register-the-client), a checkout for scripts, a cache for a contained Check, the directory of a [socket](../../ui/README.md#over-a-socket) |
| On another machine: the account `system` | [Made by you](../../../docs/operations/add-a-machine.md#2-make-the-account), with the public key and a checkout of System. `~/.system-workers` and `~/.system-checks` hold [Attempts](../../runtime/README.md#the-requests) and [Checks](../../verification/README.md) there |
