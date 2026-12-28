---
summary: Boots the Profile into one Host per home, serves its clients, and installs, updates and backs up that Host
covers: [packages/host/src/index.ts, packages/host/src/handlers.ts]
related: ["[[packages/api/README]]", "[[packages/work/README]]", "[[docs/decisions/ADR-0009-development-phase]]"]
---
# host

Boots the rows of the Profile into one process, the Host, and answers its clients. It also prints the unit that keeps the Host, updates the install and backs up the home. It holds no Work ledger: that is the row `work`.

## How it works

1. `bin/host.ts` closes the [Host home](docs/host-home.md) to other users and takes the lock `Host` of that home.
2. It boots [`cordis.yml`](docs/rows.md), the Profile, with the operator's patches from [`cordis.patch.yml`](docs/settings.md) over it.
3. The Host is ready when no enabled row is `not mounted`. `host check` prints that report and ends.
4. `host serve` starts the Schedules, the dashboard and the MCP server, then listens on `host.sock`.
5. Each request goes to the operation of the [client contract](../api/README.md) in `src/handlers.ts`, which asks the service of a row.
6. The settings file is read again every half second. [Some edits apply at once](docs/settings.md#what-applies-when).
7. On SIGTERM the Host cancels what runs, records its outcome and exits.

## Contract

- One Host, one update and one backup per home. The kernel holds each lock and frees it when the process dies.
- A Host that is not ready does not serve, and leaves every Work as it is.
- Never `~/.dsh`: the launcher always sets `DSH_HOME` to the Host home. The home is closed to other users.
- A row that refuses an edit goes on with the config it has, and the launcher never writes the settings file.
- An update switches only to a release that booted in a trial. It never touches the store, the attachments or `accounts/`.
- A backup holds no login, writes nothing to the home but a lock file on macOS, and counts only once its copy was read back.
- What another machine may do is decided at each of its requests.

## Find what you need

| You want to | Read |
| --- | --- |
| Run a command, or read its exit status | [Run the Host](docs/run-the-host.md) |
| Know what a file in `~/.system` is, whether it may go, and what lies elsewhere | [The Host home](docs/host-home.md) |
| Know what the Host reads and writes of a Project's notes | [The files of a Project](docs/project-files.md) |
| See which rows a Host mounts | [The Profile](docs/rows.md) |
| Change a setting, or read `settings.reason` | [Settings](docs/settings.md) |
| Know when an Account is tried again | [Marks of an Account](docs/account-marks.md) |
| Let a session on another machine submit Works | [Other machines](docs/other-machines.md) |
| Know what an update does, and why it stopped | [Update the install](docs/update.md) |
| Keep the Host on a Mac | [The Host under launchd](docs/launchd.md) |
| Copy what the Host knows | [Backup](docs/backup.md) |
| Mend a Schedule that stands still after a restore | [After a restore](docs/after-a-restore.md) |
| Try a commit without touching the installed Host | [A scratch Host](docs/scratch-host.md) |

## Settings

The settings of every row stand in `cordis.patch.yml`: [Settings](docs/settings.md). This package has one row of its own, [`machines`](docs/other-machines.md).

| Setting | Default | Meaning |
| --- | --- | --- |
| `SYSTEM_HOME` | `~/.system` | The Host home, an environment variable |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `cordis.yml` | The Profile | `tests/boot.test.ts`, `tests/worker-rows.test.ts` |
| `bin/host.ts` | The launcher and its commands | `tests/boot.test.ts`, `tests/work.test.ts` |
| `src/index.ts` | The readiness report, and which rows run with their sandbox on | `tests/readiness.test.ts` |
| `src/handlers.ts` | The operations of the client contract | `tests/work.test.ts` |
| `src/status.ts` | The answers of [`status`](../api/README.md#the-status) and [`todo.list`](../api/README.md#the-whole-work-list) | `tests/status.test.ts` |
| `src/todo.ts`, `src/todo-edit.ts` | The work list of a Project: read, and changed | `tests/status.test.ts`, `tests/work.test.ts` |
| `src/home.ts`, `src/lock.ts` | The home and its locks | `tests/boot.test.ts`, `tests/lock.test.ts` |
| `src/settings.ts` | Edits while the Host serves | `tests/settings.test.ts`, `tests/work.test.ts` |
| `src/machines.ts` | The row `machines`, and what a machine may do | `tests/machines.test.ts` |
| `src/release.ts`, `src/service.ts` | The update, and what it asks of systemd or launchd | `tests/update.test.ts`, `tests/service.test.ts` |
| `src/unit.ts`, `src/awake.ts` | The unit, and a Mac kept awake | `tests/boot.test.ts`, `tests/awake.test.ts` |
| `src/backup.ts`, `src/scratch.ts` | The backup and the scratch Host | `tests/work.test.ts` |

Other tests here: `tests/ui.test.ts` and `tests/mcp.test.ts` run those rows in a real Host. `tests/layers.test.ts` holds the [table of layers](../README.md#layers) and [the choice of the affected tests](../../docs/architecture/component-boundaries.md#tests-of-documents). `tests/docs.test.ts`, `tests/install.test.ts` and `tests/remote-control.test.ts` hold three scripts. `tests/store.test.ts` holds the [store of the previous release](../../docs/operations/recovery-and-releases.md#remake-the-store-of-the-previous-release) in `tests/fixtures/previous-release`.

Test one file: `node --test packages/host/tests/lock.test.ts`. `tests/work.test.ts` takes minutes: it carries whole Works through a real `host serve`.

## Connected

Called by the [MCP server](../mcp/README.md) and the [command line](../cli/README.md), over `host.sock`. Built on Cordis and DSH as a library of plugins, not as an application: [DSH and Cordis](../../docs/architecture/dsh-and-cordis.md). Which rows are on: [ADR-0009](../../docs/decisions/ADR-0009-development-phase.md) and [Component Boundaries](../../docs/architecture/component-boundaries.md#profile-and-the-development-phase). Installing it: the [setup guide](../../docs/operations/setup.md#install-the-host).
