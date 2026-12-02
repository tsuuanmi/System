# @system/schedule

Carrying Items (`system items carry`) and Schedule files ([ADR-0020](../../docs/decisions/ADR-0020-the-scheduled-session-is-a-deterministic-caller.md),
[ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)): the deterministic caller that carries Items of a
`STATUS.md` through the [Host](../host/README.md). A library with no Cordis entry and no DSH boot; the behaviour is in the
[`system items carry` row of the app's command table](../app/README.md).

- `src/items.ts`: `carryItem`, `carryPass`, `carryCheck`, `carrySchedule`;
- `src/schedule.ts`: `parseSchedule`, `readSchedule` (the Schedule file);

The commander wiring of `system items carry` is `items-command.ts` of [`@system/cli`](../cli/README.md), which depends on this package; this one does not depend on the CLI. It uses the Host client of `@system/host/client`.

Tests: [tests](tests) (`schedule*.test.ts`); the carrying functions are tested through the command, over fake hosts, in the tests of [`@system/cli`](../cli/tests/README.md) (`items.test.ts`, `schedule-check.test.ts`); a Pass through a real Host is `packages/test/smoke/schedule-carry.test.ts`.
