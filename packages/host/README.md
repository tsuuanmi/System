---
summary: Boots the Profile into one Host per home, serves its clients, and installs, updates and backs up that Host
covers: [packages/host/src/index.ts, packages/host/src/handlers.ts, packages/host/src/todo.ts, packages/host/src/items.ts, packages/host/src/status.ts]
related: ["[[packages/api/README]]", "[[packages/work/README]]"]
---
# host

Boots the rows of the Profile into one process, the Host, and answers its clients. It also prints the unit that keeps the Host running, updates the install and backs up the home.

## How it works

1. `bin/host.ts` closes the [Host home](docs/host-home.md) to other users and takes its lock `Host`.
2. It boots [`cordis.yml`](docs/rows.md), the Profile, with the operator's [`cordis.patch.yml`](docs/settings.md) over it.
3. The Host is ready when no enabled row is `not mounted`.
4. `host serve` starts the Schedules, the dashboard and the MCP server, then listens on `host.sock`.
5. Each request goes to an operation of the [client contract](../api/README.md), which asks the service of a row.
6. The Host follows the settings file. [Some edits apply at once](docs/settings.md#what-applies-when).
7. On SIGTERM it cancels what runs, records the outcome and exits.

## Contract

- One Host, one update and one backup per home. The kernel frees each lock when its process dies.
- A Host that is not ready does not serve and changes no Work.
- The launcher always sets `DSH_HOME` to the Host home, never `~/.dsh`.
- A row that refuses an edit goes on with the config it has. The launcher never writes the settings file.
- An update switches only to a release that booted in a trial, and never touches the store, the attachments or `accounts/`.
- A backup leaves out [the logins it knows](docs/backup.md#what-is-not-in-it) and counts only once its copy was read back.
- Another machine's rights are read at each request.

## Find what you need

| You want to | Read |
| --- | --- |
| Run a command, or read its exit status | [Run the Host](docs/run-the-host.md) |
| Know a file of the home, and whether it may go | [The Host home](docs/host-home.md) |
| See which rows a Host mounts | [The Profile](docs/rows.md) |
| Change a setting, or clear the mark of an Account | [Settings](docs/settings.md) |
| Let a session on another machine submit Works | [Other machines](docs/other-machines.md) |
| Know what an update does, and why it stopped | [Update the install](docs/update.md) |
| Keep the Host on macOS | [The Host under launchd](docs/launchd.md) |
| Copy what the Host knows, or mend a Schedule after a restore | [Backup](docs/backup.md) |
| Try a commit without touching the installed Host | [A scratch Host](docs/scratch-host.md) |

## Settings

Its own rows are [`machines`](docs/other-machines.md) and `tasks`, which takes no setting.

| Setting | Default | Meaning |
| --- | --- | --- |
| `SYSTEM_HOME` | `~/.system` | The Host home, an environment variable |

## Code

| Path | Holds |
| --- | --- |
| `cordis.yml`, `bin/host.ts` | The Profile, and the launcher with its commands |
| `src/index.ts`, `src/handlers.ts` | The readiness report, and the operations |
| `src/status.ts`, `src/todo.ts` | [`status`](../api/docs/status.md), and the state of an item |
| `src/tasks.ts`, `src/rank.ts` | The row `tasks`: [the work list](../api/docs/work-list.md) in the store, and its order |
| `src/items.ts` | The writes of the list, and [what the Work of a client is for](../work/docs/submit-a-work.md#the-item-or-the-topic) |
| `src/home.ts`, `src/lock.ts` | The home and its locks |
| `src/projects.ts` | [Projects and topics](../api/docs/projects-and-topics.md) |
| `src/settings.ts`, `src/machines.ts` | Edits while the Host serves, and the row `machines` |
| `src/release.ts`, `src/service.ts` | The update, and what it asks of the service manager |
| `src/unit.ts`, `src/awake.ts` | The unit, and keeping awake |
| `src/backup.ts`, `src/scratch.ts` | The backup and the scratch Host |

A source file is held by the test of its name in `tests/`. Otherwise `tests/boot.test.ts` holds the Profile, the home and the unit, `tests/readiness.test.ts` the report, `tests/status.test.ts` the states of the items, `tests/update.test.ts` the update, and `tests/work.test.ts`, which takes minutes, the rest.

## Connected

Called by the [MCP server](../mcp/README.md) and the [command line](../cli/README.md). Built on [DSH and Cordis](../../docs/architecture/dsh-and-cordis.md). Decision: [the Development phase](../../docs/architecture/development-phase.md#what-is-on-and-off). [Install it](../../docs/operations/install.md).
