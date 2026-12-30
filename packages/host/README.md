---
summary: Boots the Profile into one Host per home, serves its clients, and installs, updates and backs up that Host
covers: [packages/host/src/index.ts, packages/host/src/handlers.ts, packages/host/src/todo.ts, packages/host/src/todo-edit.ts, packages/host/src/status.ts, packages/host/bin/host.ts, packages/host/src/lock.ts, packages/host/src/projects.ts, packages/host/src/service.ts, packages/host/cordis.yml]
---
# host

Boots the rows of the Profile into one process, the Host, and answers its clients. It also prints the unit that keeps the Host running, updates the install and backs up the home.

## How it works

1. `bin/host.ts` closes the [Host home](docs/host-home.md) to other users and takes its lock `Host`.
2. It boots [`cordis.yml`](cordis.yml), the Profile, with the operator's [`cordis.patch.yml`](docs/settings.md) over it.
3. The Host is ready when no enabled row is `not mounted`.
4. `host serve` starts the Schedules, the dashboard and the MCP server, then listens on `host.sock`.
5. Each request goes to an operation of the [client contract](../api/README.md), which asks the service of a row.
6. The Host follows the settings file. [Some edits apply at once](docs/settings.md#what-applies-when).
7. On SIGTERM it cancels what runs, records the outcome and exits.

## Contract

- One Host, one update and one backup per home. The kernel frees each lock when its process dies. On Linux a lock holds only in one network namespace.
- A Host that is not ready does not serve and changes no Work.
- The launcher always sets `DSH_HOME` to the Host home, never `~/.dsh`.
- A row that refuses an edit goes on with the config it has. The launcher never writes the settings file.
- An update switches only to a release that booted in a trial, and never touches the store, the attachments or `accounts/`.
- A backup leaves out [the logins it knows](docs/backup.md#what-is-not-in-it) and counts only once its copy was read back.
- Another machine's rights are read at each request.

## Find what you need

| You want to | Read |
| --- | --- |
| Know a file of the home, and whether it may go | [The Host home](docs/host-home.md) |
| Change a setting, or clear the mark of an Account | [Settings](docs/settings.md) |
| Let a session on another machine submit Works | [Other machines](docs/other-machines.md) |
| Keep the Host on macOS | [On macOS](../runtime/docs/confinement-on-macos.md#the-host-under-launchd) |
| Copy what the Host knows, or mend a Schedule after a restore | [Backup](docs/backup.md) |
| Try a commit without touching the installed Host | [A scratch Host](docs/scratch-host.md) |

## Settings

Its own row is [`machines`](docs/other-machines.md).

| Setting | Default | Meaning |
| --- | --- | --- |
| `SYSTEM_HOME` | `~/.system` | The Host home, an environment variable |
