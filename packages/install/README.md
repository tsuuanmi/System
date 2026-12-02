# @system/install

Install and update, a library plus scripts with no Cordis entry
([ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)):

- [bin/service.mjs](bin/service.mjs), typed by [service.d.mts](bin/service.d.mts), and
  [bin/update.mjs](bin/update.mjs): plain JavaScript that needs no build, loaded by path by
  [`bin.ts` of `@system/cli`](../cli/README.md), the entry of `system`, through the exports `@system/install/service` and
  `@system/install/update`. They decide what needs no DSH: the unit text, the Node choice, `releaseEntry` (the `bin` field of the release's
  `packages/cli/package.json`; a release without one is refused, naming it), `installEntry`, the text of the launcher `<install>/bin/system`
  (it runs the same entry as `node <entry>`), `releaseWorkflow`, and `system update` ([install and update](../../docs/operations/install-and-update.md)).
- [bin/records.mjs](bin/records.mjs), typed by [records.d.mts](bin/records.d.mts) (export `@system/install/records`): the two
  records `system update` leaves in the install directory, the hold `upgrade-hold.json` and the Install record
  `pending-install-check.json`: names, shape (an unreadable record is reported, not taken for absent), read, write, remove and whether
  the writer lives. `update.mjs` and the two Host readers below use it.
- `initInstall`, `runUpdate`, `finishPendingCheck` ([src/init.ts](src/init.ts), [src/update-command.ts](src/update-command.ts)): the bodies of `system init`,
  `system update` and `system update --finish-pending`, which `bin.ts` of `@system/cli` calls after it parsed the arguments and found the code root
  (`InstallContext`: repo, install, entry, home). `initInstall` takes `readSchedule` of `@system/schedule` as a dependency, because this package is below it.
  The Host of another release is probed by the path of that release's own `lib` on purpose (it reads the other release's code).
- `prepareRelease` ([src/release.ts](src/release.ts)): `system release prepare`, the branch and the report
  ([releases](../../docs/operations/releases.md)).
- `completePendingInstallCheck` ([src/pending-install-check.ts](src/pending-install-check.ts)): what a Host
  that starts on a release with a pending install check in the Install record runs.
- `upgradeHoldFollower` ([src/upgrade-hold.ts](src/upgrade-hold.ts)): how the Host follows the hold `system update`
  asks while it builds and checks a release (Item inst-2): no new Worker attempt.

Tests: [tests](tests) (`node --test`, temporary directories and git repositories, no Host). The update through
real Hosts is in the app's [smoke tests](../app/smoke/README.md) (`pending-install-check`, `mcp-update`).
