# host

Owns the composition root and the Host's lifecycle. Today that is the base of the
Profile, the launcher that boots it with DSH, and the readiness report. It holds no
Work ledger, and there is no long-running service, drain or caller route yet: those
arrive with the end-to-end slice in the [Plan](../../PLAN.md).

## What is here

| Path | What it is |
| --- | --- |
| `cordis.patch.yml` | The rows every Host mounts. This package is the Profile's one DSH bundle (`dsh.bundle` in `package.json`). |
| `bin/host.ts` | The launcher behind `pnpm host`. It writes the DSH profile `system` in the Host home and links this package into it, then runs DSH's own launcher, so `--patch <file>` and `--dump-config` work unchanged. A boot runs no package manager. |
| `src/index.ts` | The `host` row. After DSH commits startup it reports the state of every row. |
| `tests/` | `boot.test.ts` boots a real Host in a temporary home; `readiness.test.ts` covers the report alone. |

The install holds only what this package loads: [`.pnpmfile.cjs`](../../.pnpmfile.cjs) keeps the
packages DSH's launcher imports and drops the rest of the DSH application.

## Rows

| Row | Plugin | Why it is mounted |
| --- | --- | --- |
| `storage`, `storage-sqlite`, `storage-domain` | DSH storage on SQLite | The durable store, one file: `state.sqlite` in the Host home. |
| `attachment-local` | DSH attachments | Content-addressed bytes, for Artifacts. |
| `subprocess` | DSH subprocess | Starting and supervising Worker and Check processes. |
| `credentials` | DSH credentials | Which Account a Worker may use. |
| `sandbox` | DSH local Sandbox | Present and **disabled**: enabling it is one setting. |
| `host` | this package | The readiness report. |

Which rows are enabled in the Development phase, and what enables the rest, is
decided in [Component Boundaries](../../docs/architecture/component-boundaries.md#profile-and-the-development-phase).
The `checks` and `verifiers` rows join this file with their package.

## Use

```sh
pnpm host check                        # boot, print every row's state as JSON, exit 0 when ready and 1 when not
pnpm host --patch overlay.yml check    # the same with an operator overlay on top
pnpm host --dump-config                # print the composed Profile without mounting it
```

Exit status: 0 ready, 1 a row did not mount, 2 usage, 3 the home belongs to another checkout.

A row is `mounted`, `disabled` or `not mounted`. The Host is ready when no enabled
row is `not mounted`. The launcher writes only the report to stdout; pnpm adds its
own banner unless called as `pnpm --silent host check`.

## The Host home

`SYSTEM_HOME`, or `~/.system`. The launcher always passes it to DSH as `DSH_HOME`:
a `DSH_HOME` already in the environment, or DSH's default `~/.dsh`, may belong to
another DSH installation and is never used. The home holds `profiles/system/` (the
profile, and `cordis.patch.yml` for the operator's own overrides, which the
launcher never overwrites) and `state.sqlite`.

A home serves one checkout. When its profile links another checkout that still
exists, the launcher refuses to start and exits 3, so a boot from a second
checkout, such as a Worker's worktree, cannot repoint the operator's Host. Set
`SYSTEM_HOME` to try a checkout elsewhere. To move a home to this checkout, delete
`profiles/system/package.json` in it first.

## Ported from System v1

From `tsuuanmi/system-version-1` at `c6276472`: the bundle rows from
`packages/bundle/cordis.patch.yml`, the profile creation from
`packages/install/src/init.ts`, the DSH launch from `packages/cli/src/bin.ts`, and
the row inspection from `packages/doctor/src/index.ts`. The reasons for what was
left behind are in [RES-0010](../../docs/research/RES-0010-dsh-0-3-stack-qualification.md).
