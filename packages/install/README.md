---
description: "Install and update: the scripts and library behind `system init`, `system update` and
`system release prepare`, for maintainers of the update path."
kind: "package-reference"
---

# @system/install

## Summary

`@system/install` is install and update, a library plus scripts with no Cordis entry
([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)). It decides what needs no
DSH (the unit text, the Node choice, the release entry), holds the bodies of `system init`, `system update` and
`system release prepare`, the two records `system update` leaves in the install directory, and the Host's followers of
them. It does not parse arguments or find the code root (`bin.ts` of [`@system/cli`](../cli/README.md) does), and it
does not run the Host ([`@system/host`](../host/README.md) does).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Its callers are `bin.ts` of `@system/cli` (the entry of `system`) and the Host. There is no Cordis row and no
configuration.

### Scripts

- [bin/service.mjs](bin/service.mjs), typed by [service.d.mts](bin/service.d.mts), and
  [bin/update.mjs](bin/update.mjs): plain JavaScript that needs no build, loaded by path by
  [`bin.ts` of `@system/cli`](../cli/README.md), the entry of `system`, through the exports `@system/install/service`
  and
  `@system/install/update`. They decide what needs no DSH: the unit text, the Node choice, `releaseEntry` (the `bin`
  field of the release's
  `packages/cli/package.json`; a release without one is refused, naming it), `installEntry`, the text of the launcher
  `<install>/bin/system`
  (it runs the same entry as `node <entry>`), `releaseWorkflow`, the supervisor loop (`supervise`, which restarts only on exit 75), the schedule unit texts, and `system update`
  ([install and update](../../docs/operations/install-and-update.md)).
- [bin/records.mjs](bin/records.mjs), typed by [records.d.mts](bin/records.d.mts) (export `@system/install/records`):
  the two
  records `system update` leaves in the install directory, the hold `upgrade-hold.json` and the Install record
  `pending-install-check.json`: names, shape (an unreadable record is reported, not taken for absent), read, write,
  remove and whether
  the writer lives. `update.mjs` and the two Host readers below use it.

### Library operations

-  `initInstall`, `runUpdate`, `finishPendingCheck` ([src/init.ts](src/init.ts),
  [src/update-command.ts](src/update-command.ts)): the bodies of `system init`,
  `system update` and `system update --finish-pending`, which `bin.ts` of `@system/cli` calls after it parsed the
  arguments and found the code root
  (`InstallContext`: repo, install, entry, home). `initInstall` takes `readSchedule` of `@system/schedule` as a
  dependency, because this package is below it.
  The Host of another release is probed by the path of that release's own `lib` on purpose (it reads the other release's
  code).
- `prepareRelease` ([src/release.ts](src/release.ts)): `system release prepare`, the branch and the report
  ([releases](../../docs/operations/releases.md)).
- `completePendingInstallCheck` ([src/pending-install-check.ts](src/pending-install-check.ts)): what a Host
  that starts on a release with a pending install check in the Install record runs.
- `upgradeHoldFollower` ([src/upgrade-hold.ts](src/upgrade-hold.ts)): how the Host follows the hold `system update`
  asks while it builds and checks a release (Item inst-2): no new Worker attempt.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Source map

| File | Role |
|---|---|
| [`bin/service.mjs`](bin/service.mjs), [`bin/service.d.mts`](bin/service.d.mts) | The unit text, the Node choice, `releaseEntry`, `installEntry`, the launcher text, `releaseWorkflow` |
| [`bin/update.mjs`](bin/update.mjs), [`bin/update.d.mts`](bin/update.d.mts) | `system update` |
| [`bin/records.mjs`](bin/records.mjs), [`bin/records.d.mts`](bin/records.d.mts) | The hold and the Install record shared by the updater and the Host |
| [`bin/upgrade-rehearsal.mjs`](bin/upgrade-rehearsal.mjs) | The `upgrade` check of [`.system/checks.yaml`](../../.system/checks.yaml): an update from the last release to the commit under check in temporary homes |
| [`bin/build-lock.mjs`](bin/build-lock.mjs), [`bin/build-lock.d.mts`](bin/build-lock.d.mts) | The lock of the rehearsal's release cache (a waiter goes on while the builder's process lives) |
| [`src/init.ts`](src/init.ts) | `initInstall` |
| [`src/update-command.ts`](src/update-command.ts) | `runUpdate`, `finishPendingCheck` |
| [`src/release.ts`](src/release.ts) | `prepareRelease` |
| [`src/pending-install-check.ts`](src/pending-install-check.ts) | `completePendingInstallCheck` |
| [`src/upgrade-hold.ts`](src/upgrade-hold.ts) | `upgradeHoldFollower` |
| [`src/index.ts`](src/index.ts) | The public surface |

The scripts are described in [bin](bin/README.md); [src](src/README.md) holds the TypeScript.

### Tests

[tests](tests/README.md) run with `node --test`, in temporary directories and git repositories, with no Host. The update through real Hosts is in the [smoke tests](../testing/smoke/README.md) (`pending-install-check`, `mcp-update`).

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md) - why install and update
  are their own package.
- [Install and update](../../docs/operations/install-and-update.md) - the operator's view of `system init` and
  `system update`.
- [Releases](../../docs/operations/releases.md) - `system release prepare`, the branch and the report.
- [`@system/cli`](../cli/README.md) - the caller that parses arguments and finds the code root.
- [`@system/host`](../host/README.md) - starts the pending install check and follows the hold.
- [script notes](bin/README.md) and [source notes](src/README.md).

-----

<a id="model-experience"></a>
## Model Experience

Indirect consumer: nothing directly; [@system/mcp](../mcp/README.md) owns what a session sees.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Plain scripts keep their own git calls** — the `.mjs` files of `bin` run before anything is built, so they do not go
  through `@system/git` (see its README).
- **Probe of another release** — the updater probes the Host of another release by the path of that release's own
  `lib`, with an N-1 fallback (`loadHostApi` in `src/update-command.ts`) to `lib/process.js` and the `packages/host` directory for a release laid before the Host reshape; the release after this one removes both.
