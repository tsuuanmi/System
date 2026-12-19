# host

Owns the composition root and the Host's lifecycle. Today that is the Profile, the
launcher that boots it, and the readiness report. It holds no Work ledger, and
there is no long-running service, drain or caller route yet: those arrive with the
end-to-end slice in the [Plan](../../PLAN.md).

## What is here

| Path | What it is |
| --- | --- |
| `cordis.yml` | The Profile: the rows a Host mounts and which are enabled. A plain Cordis configuration file, read as it is. |
| `bin/host.ts` | The launcher behind `pnpm host`. It hands the Profile to DSH's boot library (`@deepseek-ai/dsh-app-boot`), which starts Cordis and its Loader on that file. |
| `src/index.ts` | The readiness report: the state of every row the Loader mounted. |
| `tests/` | `boot.test.ts` boots a real Host in a temporary home; `readiness.test.ts` covers the report alone. |

The Host uses DSH as a library of plugins on Cordis, not as an application: there
is no DSH launcher, profile directory or bundle, and only the plugins the Profile
names are installed.

## Rows

A row is in the Profile because a System package uses it. A row nothing uses is
removed, and a new one arrives with the package that needs it.

| Row | Plugin | Used for |
| --- | --- | --- |
| `storage`, `storage-sqlite`, `storage-domain` | DSH storage on SQLite | The durable store, one file: `state.sqlite` in the Host home. |
| `attachment-local` | DSH attachments | Content-addressed bytes, for Artifacts. |
| `subprocess` | DSH subprocess | Starting and supervising Worker and Check processes. |
| `sandbox` | DSH local Sandbox | Present and **disabled**: enabling it is one setting. |

Which rows are enabled in the Development phase, and what enables the rest, is
decided in [Component Boundaries](../../docs/architecture/component-boundaries.md#profile-and-the-development-phase).

## Use

```sh
pnpm host check    # boot, print every row's state as JSON, exit 0 when ready and 1 when not
```

Exit status: 0 ready, 1 a row did not mount, 2 usage.

A row is `mounted`, `disabled` or `not mounted`. The Host is ready when no enabled
row is `not mounted`. The launcher writes only the report to stdout; pnpm adds its
own banner unless called as `pnpm --silent host check`.

## The Host home

`SYSTEM_HOME`, or `~/.system`. DSH's plugins place their files through `DSH_HOME`,
and the launcher always sets that to the Host home: a `DSH_HOME` already in the
environment, or DSH's default `~/.dsh`, may belong to another DSH installation and
is never used. A boot writes only what the rows store, today `state.sqlite`.

An operator's own settings go in `cordis.patch.yml` in the Host home, a list of
patches over the Profile in DSH's patch format:

```yaml
- id: attachment-local    # change a row of the Profile
  disabled: true
- insert:                 # add rows
    - id: example
      name: '@example/plugin'
```

The launcher never writes that file. One that is present and cannot be applied
stops the boot.

## Ported from System v1

From `tsuuanmi/system-version-1` at `c6276472`: the rows from
`packages/bundle/cordis.patch.yml` and the row inspection from
`packages/doctor/src/index.ts`. v1 booted its rows as a bundle of a DSH profile
through DSH's launcher; this Host reads the same kind of rows from one file. The
reasons for what was left behind are in
[RES-0010](../../docs/research/RES-0010-dsh-0-3-stack-qualification.md).
