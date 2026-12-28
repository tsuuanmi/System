---
summary: What each part of the answer of `status` says, how much it shows, and what it cannot tell
covers: [packages/host/src/status.ts]
related: ["[[packages/api/docs/work-list]]", "[[docs/operations/coordinator-notes]]"]
---
# The status

Part of [api](../README.md). Code: `packages/host/src/status.ts`. A Coordinator calls `status` first when the operator asks how System is doing. It stores nothing, and asks no Account and no website. Every list is `items` and `omitted`, the number left out.

| Part | What it gives | Most items |
| --- | --- | --- |
| `host` | `ready`; `release`, the commit of an installed release, else the path the code runs from; [`servingSince`](#since-when); `slots`; `unconfirmed` Attempts; rows `notMounted`; `settings` that wait for a restart or were refused; and for `claude-code`, `codex` and `checks` whether the `sandbox` is on now, whatever the settings file says (`unknown` where another plugin has the place of System's) | 10 of each |
| `running` | The running Works, oldest first, each with `waiting`. One whose result is still being published is here and says so | 30 |
| `ended` | [The Works that ended](#works-that-ended) in the last `hours` (default 24, at most 168) | 10 groups with 3 IDs each; 10 latest |
| `accounts` | The Accounts a Provider limits, those that need attention first: `state` and `until`, `used` (percent of each quota window that has not reset), [`signedOutSince`](#since-when), [`noReadingSince`](#no-reading-since) | 15 |
| `schedules` | How many there are, and those with a reason or trouble | 10 |
| `pullRequests` | For each repository a workspace publishes to, the `open` ones with `checks` (`passed`, `failing`, `pending` or `none`; of a check that ran again the last attempt counts, and of a workflow that ran more than once each run), or `unknown` with the reason | 5 repositories; 15 in all, shared equally |
| `operator` | [What waits for the operator](#what-waits-for-the-operator) | 15 Accounts; 8 Projects |
| `todo` | [The work of each Project](#the-work-list) | 8 Projects; 60 items that are not done; 5 done ones of each list; 30 Works and 15 pull requests `unlisted` |

## Works that ended

Each Work is counted once as `succeeded`, `failed`, `cancelled` or `notPublished`, apart for those a Coordinator `submitted` and those of `schedules`.

- `failures` groups the failed and the not published ones of both by [class](report.md#classes-of-failures) and reason, the largest group first. A name such as `<work>` or `<number>` stands where the reasons of a group differ only in that.
- `latest` has the last ones a Coordinator submitted, with the pull request (for a review, the one it read) or the Artifact of the result.

### Not published

The Work succeeded and its last publication attempt failed, a review whose comment was not posted among them. It is `not-published` in `latest` and in `failures`, and counts from the time of that attempt.

## Since when

- `lastAt` of a failure group is when its newest Work ended.
- `servingSince` is when the Host's process started; each restart moves it, also of the same release. A group whose `lastAt` is before it has not failed since then, in the hours asked for. **That does not show that the fault is repaired.**
- Both are times of the clock of the Host's machine: after it is set back, a new failure can look older than the start.
- `signedOutSince` is when an Attempt or a quota probe first found the Account signed out after the last one that succeeded. So it stays for a while after the operator signed in, until one succeeds; the state `signed-out` of `worker.list` expires. A restart loses what a probe found, until the next one: an Account that only a probe found signed in again is named until an Attempt succeeds.

A Host that does not report these fields or `noReadingSince` leaves them out.

### No reading since

`noReadingSince` is on a `blind` Account whose quota the Host asked for and got neither a reading nor a refusal: the time of the first such question since the last reading. System still uses the Account. One question without an answer shows nothing while a reading still counts. An Account that cannot be asked never has it. After a restart it counts from the next such question.

## What waits for the operator

`operator` has the signed-out Accounts, refused `settings`, and `asked`: for each Project the text under `## Asked of the operator` in its [`HANDOFF.md`](../../../docs/operations/coordinator-notes.md#the-notes), up to the next `#` or `##` heading, with the time the file changed.

- `unknown` says that the notes do not tell: no such heading or file, or it cannot be read. That is not "nothing waits".
- The longest waiting stands first: since the earliest time its items [say](../../../docs/operations/coordinator-notes.md#the-notes), else since the file changed.
- A Project has at most 1,500 bytes, and all together 4,500, shared equally.
- `unknown` beside `items`, here and in `todo`, says why the directories of notes could not be listed.

## The work list

`todo` has for each Project its `list`, `none: true` without a file, or `unknown` with the path of what is wrong in it. An item has `id`, `title`, `when`, `state` (`to do`, `in progress`, `waiting`, `done` or `unknown`) and `because`: the Works, pull requests or words the state rests on. [The guide of the notes](../../../docs/operations/coordinator-notes.md#the-list-of-the-work) says what each state means and what belongs to an item.

Items are shown in this order, and none of a later part while one of an earlier part is left out of any list:

1. What waits or is in progress, with the `unknown` ones that wait or, without `done`, are worked on by hand or have a last Work that did not end well; then `to do`.
2. The other `unknown` ones. Without the git host, items merged long ago are here.
3. `done`, the last done first. Those done more than 7 days ago are only counted, in `doneEarlier`.

- The lists take one item each in turn, so they share the room equally.
- `omittedNotDone` says how many of the `omitted` items are not done.
- `released`, on a done item with merged pull requests, says whether the commit the Host runs contains all of them: `yes`, `no`, or `unknown`, as for a repository that is not the `origin` of the code the Host runs.
- `unlisted` names what belongs to no item: the open pull requests, the running Works that no Schedule submitted, and such Works that failed, were cancelled or were not published in the last 7 days, unless the last repair of the same change ended well. Those of a Project whose list is `unknown` are left out. Its `unknown` names the repositories whose open pull requests were not read.

## The git host

Each repository shown is asked once for its newest 101 open pull requests, and at the same time once for every 100 pull requests that items of `todo` have. Each call has 10 seconds. With 101, more may be open: `atLeast` then says that `omitted` is a lower bound. A failure leaves every other part as it is; an item whose state needs the answer is `unknown`, and `because` says why.

## The size

The answer, as the command line prints it, stays under 68 KB, also with every list full (`packages/host/tests/status.test.ts`). The items of `todo` have the room the other parts leave, so a very full answer shows fewer. In bytes of UTF-8, a title is cut at 120, a reason at 200, `because` at 220 and the `id` and `when` of an item at 40; what an item waits for keeps at least half of the room of `because`. An email is shown as `[email]`, and a busy Account by its name, not its login.
