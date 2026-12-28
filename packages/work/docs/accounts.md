---
summary: The state of an Account, how long it rests after a failure, when its provider is paused, and what is known of its quota
covers: [packages/work/src/readings.ts, packages/work/src/accounts.ts]
related: ["[[packages/work/docs/routing]]", "[[packages/runtime/README]]", "[[packages/website/README]]"]
---
# Accounts

Part of [work](../README.md). Code: `rest`, `learn` and `endRenewed` in `src/index.ts`, `src/readings.ts`. `worker.list` shows the state of each Account.

## The states

| State | Means |
| --- | --- |
| `headroom` | Its last reading is under the ceiling |
| `blind` | There is no reading, or each of its windows has reset. It takes steps, after the others |
| `over` | A window is at the ceiling or above, until the last of those resets or a later reading is under it. Or it rests after it ran out of quota |
| `resting` | It rests after an overloaded answer |
| `signed-out` | It rests after its login was refused |
| `paused` | Its provider blocked another Account |

The last four take no step. The ceiling is `quotaCeilingPercent` of the [row](../README.md#settings), or that of the [Account itself](../../runtime/docs/settings.md#an-account-of-either-row), lower or higher.

## How long an Account rests

After `overloaded`, `quota` or `signed-out` without a named end: 10 minutes, then 20, 40, 80 and at most 160 for further failures in a row. The three count together, and only a success starts the row again.

- After `quota` with a known reset of its full window, the Account is `over` until then.
- Attempts that ran at once fail once: one that began before the last failure was seen lengthens nothing.
- `too-long`, a cancelled Attempt and a failure of the Task change nothing.
- A later reading ends a rest after `quota`. An answer that it is still out of quota is a further failure.
- Another login ends a rest after `signed-out`, and so does an Attempt that ends well. The Host compares a digest of the login values, in memory. A login that changes again without a success is tried after 10 minutes, since a command can renew it at each refusal. An Account that shows no values, as Claude Code on the operator's own login, waits for the end of its rest.

## When a provider blocks an Account

When the provider's own words say that an account or its organization is disabled, deactivated, suspended or banned, **no other Account of that provider gets a step**: the same use can get the next one blocked too. Attempts that run go on. A step goes to another provider, or fails.

The rows `claude-code`, `codex` and `chatgpt-website` read such words. An HTTP status, a redirect, a sign-in page or an answer about quota is no block, and one on another machine counts as `signed-out`. In the two CLI rows the words count at the start of a line or after the CLI's own words for an error, not in a message that holds a page's tag, `mcp` or a line that ends in a colon. On the line below the name of another service, and at the start of a line of a page's text without a tag, they do count, so that can pause a provider wrongly.

Time does not end the pause. It ends when the blocked Account:

- **holds another login** than when the block was said, or, if none could be read then, than when the Attempt began. For a block read back from the records it is the login first seen after the start of the Host, so one changed while the Host was stopped does not end the pause this way. A CLI that renews its login later ends it too. An Account that shows no values never does;
- **works**: after a restart it is tried once, and a success ends the pause. A try that ends `unavailable`, but for `too-long`, leaves it until the next restart or login;
- **is taken out of the settings**.

An Attempt that began before an ended block was said cannot pause the provider again; a later one can.

A restart reads blocks back from the records, also one that another login had ended, unless the Account has worked since. So a pause can be back although you renewed the login, or although the Account worked while an Attempt of the old login still ran: the one try after the restart ends it when it succeeds. An earlier release reads a block as a sign-out.

## When it is asked

Before a step is routed, the idle Workers it may go to are asked their quota when what is known is older than 10 minutes. An `over` one is asked after 30, or when its window resets or its rest ends if that is sooner: a provider can give quota back early. The Claude Code Worker of a listed Account and the Codex Worker can be asked; Claude Code on the operator's own login and the website Workers cannot. A `resting`, `signed-out` or `paused` one is not asked.

The newest reading by `observedAt` counts, whichever Attempt or answer brought it, but none from before the last failure replaces one that names a return. The reading of a refused login is dropped. A blind Account that was asked and gave neither a reading nor a refusal has [`noReadingSince`](../../api/docs/status.md#no-reading-since) in `status`.

## The readings that are kept

Every reading goes to the storage domain `system_quota` and stays there 90 days, for [the weeks of the report](../../api/docs/weeks.md). Routing does not read them. A reading that cannot be kept, or a domain that cannot be opened, is said on stderr and fails nothing.

## Which login an Account holds

`account.list` asks each website now which login its Account holds, and warns of one that is used twice, is not the declared one or is signed out. Routing does not use it. See [website](../../website/docs/sign-in.md#see-whose-login-it-is).

## After a restart

The row of failures, a rest after an overloaded answer and a block are read back from the records. Readings are not, so idle Workers are asked again. A rest after `quota` is gone, because the record does not say whether its end was named. A signed-out Account is tried once, since its login may be new.
