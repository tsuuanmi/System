---
summary: The state of an Account, how long it rests, when its provider is paused, and what is known of its quota
covers: [packages/work/src/readings.ts, packages/work/src/accounts.ts]
related: ["[[packages/work/docs/routing]]"]
---
# Accounts

Code: `rest`, `learn` and `endRenewed` in `src/index.ts`, `src/readings.ts`.

## The states

`worker.list` shows them. The last four take no step.

- `headroom`: its last reading is under the ceiling.
- `blind`: no reading holds. It takes steps, after the others.
- `over`: a window is at the ceiling or above, or it rests after it ran out of quota.
- `resting`: after an overloaded answer.
- `signed-out`: its login was refused.
- `paused`: its provider blocked another Account.

The ceiling is `quotaCeilingPercent` of the [row](../README.md#settings), or that of the [Account itself](../../runtime/docs/settings.md#an-account-of-either-row).

## How long an Account rests

After `overloaded`, `quota` or `signed-out` without a named end: 10 minutes, then 20, 40, 80 and at most 160 for further failures in a row. Only a success starts the row again.

- After `quota` with a known reset of its full window, the Account is `over` until then. A later reading ends a rest after `quota`.
- Another login ends a rest after `signed-out`. One that changes again without a success is tried after 10 minutes. An Account that shows no login values waits for the end of its rest.

## When a provider blocks an Account

When the provider's own words say that an account or its organization is disabled, deactivated, suspended or banned, **no other Account of that provider gets a step**: the same use can get the next one blocked too. Attempts that run go on. Such words in a page that a Worker read can pause a provider wrongly.

Time does not end the pause. It ends when the blocked Account:

- **holds another login** than when the block was said. One changed while the Host was stopped is not seen, nor one of an Account that shows no login values;
- **works**: after a restart it is tried once, and a success ends the pause;
- **is taken out of the settings**.

A restart reads blocks back from the records, also one that another login had ended, unless the Account has worked since. So a pause can be back after you renewed the login, until that try succeeds.

## When it is asked

Before a step is routed, the idle Workers it may go to are asked their quota when what is known is older than 10 minutes, an `over` one after 30 or at its return. A blind Account that gave neither a reading nor a refusal has [`noReadingSince`](../../api/docs/status.md#no-reading-since) in `status`.

`account.list` asks each website [which login](../../website/docs/sign-in.md#see-whose-login-it-is) its Account holds, and warns of one used twice, not declared or signed out.

Every reading is kept 90 days, for [the weeks of the report](../../api/docs/report.md#weeks).

## After a restart

The row of failures, a rest after an overloaded answer and a block are read back from the records. Readings and a rest after `quota` are not. A signed-out Account is tried once.
