---
summary: What each part of the answer of `status` says, how much it shows, and what it cannot tell
covers: [packages/host/src/status.ts]
related: ["[[packages/api/docs/work-list]]", "[[docs/operations/coordinator-notes]]"]
---
# The status

Part of [api](../README.md). It stores nothing, and asks no Account and no website. Every list is `items` and `omitted`, the number left out.

| Part | What it gives |
| --- | --- |
| `host` | `ready`; `release`; [`servingSince`](#since-when); `slots`; `unconfirmed` Attempts; rows `notMounted`; `settings` that wait for a restart or were refused; and whether each `sandbox` is on now, whatever the settings file says |
| `running` | The running Works, each with `waiting`. One whose result is still being published is here |
| `ended` | [The Works that ended](#works-that-ended) in the last `hours` (default 24, at most 168) |
| `accounts` | The Accounts a Provider limits: `state`, `until`, `used` (percent of each quota window), [`signedOutSince`](#since-when), [`noReadingSince`](#no-reading-since) |
| `schedules` | How many there are, and those with a reason or trouble |
| `pullRequests` | The `open` ones of each repository a workspace publishes to, with `checks`, or `unknown` with the reason |
| `operator` | [What waits for the operator](#what-waits-for-the-operator) |
| `todo` | [The work of each Project](#the-work-list) |

## Works that ended

Each Work is counted once as `succeeded`, `failed`, `cancelled` or `notPublished`, apart for those a Coordinator `submitted` and those of `schedules`.

- `failures` groups the failed and the not published ones by [class](report.md#classes-of-failures) and reason.
- `notPublished`: the Work succeeded and its last publication attempt failed.

## Since when

- `servingSince` is when the Host's process started; each restart moves it. A failure group whose `lastAt` is before it has not failed since, in the hours asked for. **That does not show that the fault is repaired.**
- `signedOutSince` is when the Account was first found signed out after its last success. It stays after the operator signed in, until an Attempt or a quota probe succeeds.

### No reading since

`noReadingSince` is on an Account whose quota the Host asked for and got neither a reading nor a refusal: the first such time since the last reading. System still uses the Account, blind to its quota.

## What waits for the operator

`operator` has the signed-out Accounts, refused `settings`, and `asked`: for each Project the text under `## Asked of the operator` in its [`HANDOFF.md`](../../../docs/operations/coordinator-notes.md#the-notes), the longest waiting first.

- `unknown` says that the notes do not tell: no such heading or file, or it cannot be read. **That is not "nothing waits".**

## The work list

`todo` has for each Project its `list`, those with an item first; `unknown` beside them says why the directories of the Projects could not be listed. An item has `id`, `title`, `when`, `state` and `because`: what the state rests on. [The list of the work](../../../docs/operations/list-of-the-work.md) says what each state means and what belongs to an item.

- What waits or is in progress comes first, `done` last. Items done more than 7 days ago are only counted, and `omittedNotDone` says how many of the `omitted` ones are not done. [`todo.list`](work-list.md) gives every item.
- `released` says whether the commit the Host runs contains the merged pull requests of a done item.
- `unlisted` names what belongs to no item: open pull requests, and running or badly ended Works that no Schedule submitted and that have no topic.

## Limits

- When the git host does not answer, an item that needs it is `unknown` and every other part stays.
- The answer stays under 68 KB, with long texts cut. An email is shown as `[email]`.
