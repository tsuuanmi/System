# host

Owns the composition root and the Host's lifecycle: the Profile, the launcher that
boots it and serves callers, the readiness report and the Host lock. It holds no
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
| `bin/host.ts` | The launcher behind `pnpm host`: `check`, `serve` and `unit`. |
| `src/index.ts` | The readiness report: the state of every row the Loader mounted. |
| `src/handlers.ts` | The operations of the [caller contract](../api/README.md), answered from the mounted services. |
| `src/unit.ts` | The systemd user unit that `host unit` prints. |
| `src/lock.ts` | The Host lock: one Host per home, held by the kernel and released when the process dies. Linux only. |
| `tests/` | `boot.test.ts` boots a real Host in a temporary home; `readiness.test.ts` covers the report alone; `work.test.ts` is the whole path of a Work through a real `host serve`. |

## Rows

A row is in the Profile because a System package uses it. A row nothing uses is
removed, and a new one arrives with the package that needs it.

| Row | Plugin | Used for |
| --- | --- | --- |
| `storage`, `storage-sqlite`, `storage-domain` | DSH storage on SQLite | The durable store, one file: `state.sqlite` in the Host home. |
| `attachment-local` | DSH attachments | Content-addressed bytes, for Artifacts. |
| `subprocess` | DSH subprocess | Starting and supervising Worker and Check processes. |
| `sandbox` | DSH local Sandbox | Present and **disabled**: enabling it is one setting. |
| `credentials` | DSH local credentials | The tokens of the Accounts, by name: `.credentials.yaml` in the Host home. |
| `artifacts` | [`@system/artifacts`](../artifacts/README.md) | The Artifact store. |
| `work` | [`@system/work`](../work/README.md) | The Work Controller and its ledger. |
| `claude-code` | [`@system/runtime/claude-code`](../runtime/README.md) | The Claude Code Worker. |
| `checks` | [`@system/verification/checks`](../verification/README.md) | The Check runner. |
| `verifiers` | `@system/verification` | Present and **disabled**: no Verifier exists yet. |

Which rows are enabled in the Development phase, and what enables the rest, is
decided in [Component Boundaries](../../docs/architecture/component-boundaries.md#profile-and-the-development-phase).

## Use

```sh
pnpm host check    # boot, print every row's state as JSON, exit
pnpm host serve    # boot and serve callers until SIGTERM or SIGINT
pnpm host unit    # print the systemd user unit that runs serve from this checkout
```

| Exit status | Meaning |
| --- | --- |
| 0 | `check`: ready. `serve`: stopped cleanly after a signal. |
| 1 | A row did not mount, so the Host is not ready; `serve` does not start. |
| 2 | Usage. |
| 3 | A Host is already running on this home. Ask it instead: `pnpm system host status`. |

`unit` prints a systemd user unit that runs `host serve` from this checkout, with
the Node it was run with and the `PATH` of the shell that asked, and boots
nothing. [Run the Host as a service](../../docs/operations/setup.md#run-the-host-as-a-service)
says how to install it.

A row is `mounted`, `disabled` or `not mounted`. The Host is ready when no enabled
row is `not mounted`. `check` writes only the report to stdout; pnpm adds its own
banner unless called as `pnpm --silent host check`.

`serve` listens on `host.sock` in the Host home and prints one line,
`{"listening": "<socket>", "pid": <pid>}`, when it does. Callers reach it through
the [MCP server](../mcp/README.md) or the [command line](../cli/README.md). On a
signal it stops listening, stops the running Attempt (its Work ends `failed`),
disposes the rows and exits 0. A Host that is killed instead leaves the running
Attempt to be marked `lost` at the next start.

## The Host home

`SYSTEM_HOME`, or `~/.system`. Everything System stores is there. DSH's plugins
place their files through `DSH_HOME`, and the launcher always sets that to the Host
home: a `DSH_HOME` already in the environment, or DSH's default `~/.dsh`, may
belong to a DSH installation and is never used. A Host writes `state.sqlite`, the
attachments, `host.sock` and a directory for each Account under `accounts/`. It
reads `.credentials.yaml`, which the operator writes, and leaves anything else in
the home alone.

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
