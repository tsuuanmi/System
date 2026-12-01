# @system/schedule

`system items carry` and Schedule files ([ADR-0020](../../docs/decisions/ADR-0020-the-scheduled-session-is-a-deterministic-caller.md),
[ADR-0022](../../docs/decisions/ADR-0022-system-app-splits-into-purpose-named-packages.md)): the deterministic caller that carries Items of a
`STATUS.md` through the [Host](../host/README.md). A library with no Cordis entry and no DSH boot; the behaviour is in the
[`system items carry` row of the app's command table](../app/README.md).

- `src/items.ts`: `carryItem`, `carryPass`, `carryCheck`, `carrySchedule`;
- `src/schedule.ts`: `parseSchedule`, `readSchedule` (the Schedule file);
- `src/command.ts`: `itemsCommand`, an `Extension` of [`@system/cli`](../cli/README.md); `bin/system` of [`@system/app`](../app/README.md) hands it to the client's `main`.

Tests: [tests](tests) over fake hosts (`items.test.ts`, `schedule*.test.ts`); a Pass through a real Host is `packages/app/smoke/schedule-carry.test.ts`.
