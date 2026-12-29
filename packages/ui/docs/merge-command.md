---
summary: The command that merges an approved pull request - its requests, what a merge needs, and what stays after a failure
covers: [packages/ui/src/approve.ts, packages/ui/bin/approve.ts]
---
# The merge command

Part of [ui](../README.md). `bin/approve.ts` reads the evidence of one pull request into `dev` again and merges only the head it is given. It runs on Linux, and needs a serving Host in `SYSTEM_HOME`, `git`, and `gh` signed in to an account that may merge and comment.

```sh
node ~/.system/current/packages/ui/bin/approve.ts [--gate <file>] [--limit <seconds>] <checkout>
```

The `origin` of the checkout names the repository. `--limit` holds for each step.

**Whoever can run it can merge**, and its comment says "approved on the dashboard": it does not know who asks. It reads one line of JSON from standard input and writes one. It takes nothing of a request from its arguments or from `SSH_ORIGINAL_COMMAND`, so it can be the forced command of an SSH key. Refused before anything is asked: another field, a second line, more than 2 MiB, a `ready` that is not `true`, and a `pressed` of another form or over a minute in the future.

| Request | Answer, beside `ok` |
| --- | --- |
| `{"do":"read","number":7}` | `number`, `title`, `head`, `url`, the gate's `answer` and `reasons`, `ready: true` for one that is no draft, `closed` for one no longer open |
| `{"do":"merge","number":7,"head":"<40 hex>","answer":"ask","reasons":["ask: …"],"ready":true,"pressed":"2026-01-15T10:00:00.000Z"}` | `number`, `head`, `url`, `merged` (`true`, `false` or `unknown`), a `reason`, and the fields below |

| Field | Says |
| --- | --- |
| `answer`, `reasons` | The gate's, when that stopped it |
| `unshown: true` | The gate gives what was not shown |
| `later: true` | This run sent nothing, and the same request can be made again; `red: true` when `dev` is red |
| `ready: true` | Beside `unshown` and `later`: it is no draft |
| `recorded: true` | It did not succeed, but the comment is written |

`ok` is `false`, with a `reason` and exit status 1, when the request was not carried out.

## What a merge needs

It merges only when all of this holds:

- The pull request is open, goes into `dev`, and its head is the head named, read again right before the merge.
- The gate, run now, answers `merge` or `ask` about that head. A `not-yet` that misses only a `check` with the newest `dev` counts as the answer without that line.
- Where it answers `ask`, so does the request, and its `reasons` hold each `ask:` line.
- `dev` is not red: of the runs of `check` on its last 20 commits, the newest that ended, neither cancelled nor skipped, succeeded. A Coordinator [merges its repair](../../../.agents/skills/orchestration/SKILL.md#6-merge).
- The comment that [records the approval](../../../docs/operations/work-and-clients.md#record-an-operators-answer) is seen to be written.
- It is no draft, where the request says `ready: true`.

It marks a draft ready, writes the comment, and squash-merges on the condition that the head is still the same.

**A draft it marked ready** is made a draft again when the answer is `merged: false`, also when someone else marked it meanwhile: the [ready mark](../../merge/docs/what-a-run-does.md#the-ready-mark) holds for whatever is pushed later.

**A comment without a merge** says that the operator approved that head at the time of the press, not that it was merged. A request with the same `pressed` writes no second comment.

## After something goes wrong

- **`merged: unknown`:** GitHub can still merge it. Read the pull request before you ask again.
- **The draft it marked can stay ready** after `unknown` or a signal, or when the undo fails. Make it a draft again, or a later push can be merged.
- **Merged into another base than `dev`, or at another head:** `ok` false, `merged` true.
- **Two merges** of one repository by this command never run at once in one network namespace of a machine. The second gives up after 15 minutes of waiting. A merge by hand is not held back.
- **Time limits:** 30 seconds for the request and for `git`, 60 for each call of `gh`, 10 minutes for the gate.
- **SIGKILL** does not end a step that runs: read the pull request before asking again.
