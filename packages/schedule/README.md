# @system/schedule

Carrying Items (`system items carry`) and Schedule files ([ADR-0020](../../docs/decisions/ADR-0020-the-scheduled-session-is-a-deterministic-caller.md),
[ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)): the deterministic caller that carries Items of a
`STATUS.md` through the [Host](../host-protocol/README.md). A library with no Cordis entry and no DSH boot; the behaviour is in the
[`system items carry` row of the app's command table](../app/README.md).

One module per subject under `src/`, each with a small interface:

- `carry.ts`: one Item from claim to merged or failed (`carryItem`; `prepareWork`, `runAndMaybeRetry`, `verdictOf`, `skipReason` for the Pass); `docs-in-step.ts`: the docs an Item's Task names to keep in step; `workflow-choice.ts`: the Workflow an Item's line names and the Accounts that can run it;
- `candidates.ts`: which STATUS.md Items a Pass may take, and the paths each names;
- `pass.ts`: `carryPass`, the loop over iterations with slots, the `work.show` cache and the Host wait; `lock.ts`: `acquirePassLock`, the one-Pass-per-repository lock;
- `report.ts`: the pass report Markdown and the notifier line; `held.ts`: held Works and how they are worded; `notify.ts`: `notifyPass`;
- `scheduled.ts`: `carrySchedule`, a Schedule file run as a Pass; `check.ts`: `carryCheck` (`--check`); `schedule.ts`: `parseSchedule`, `readSchedule` (the Schedule file);
- `repository.ts`: a repository's canonical path and whether a Work belongs to it; `io.ts`: the command's output interface.

`index.ts` exports `carryItem`, `carryPass`, `carrySchedule`, `parseSchedule`, `readSchedule`.

The commander wiring of `system items carry` is `items-command.ts` of [`@system/cli`](../cli/README.md), which depends on this package; this one does not depend on the CLI. It uses the Host client of `@system/host-protocol/client`.

Tests: [tests](tests) (`schedule*.test.ts`); the carrying functions are tested through the command, over fake hosts, in the tests of [`@system/cli`](../cli/tests/README.md) (`items.test.ts`, `schedule-check.test.ts`); a Pass through a real Host is `packages/testing/smoke/schedule-carry.test.ts`.
