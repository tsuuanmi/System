---
summary: The command that merges a pull request the operator approved - its requests, what a merge needs, and what stays after a failure
covers: [packages/ui/src/approve.ts, packages/ui/bin/approve.ts]
related: ["[[packages/gate/README]]", "[[packages/merge/README]]", "[[docs/operations/work-and-clients]]", "[[packages/ui/docs/approve-a-merge]]"]
---
# The merge command

Part of [ui](../README.md). `bin/approve.ts` reads the evidence of one pull request into `dev` again and merges only the head it is given. It runs on the Host's machine and needs what the [gate](../../gate/README.md#how-it-works) needs: a serving Host in `SYSTEM_HOME`, `git`, and `gh` signed in to an account that may merge and comment.

```sh
node ~/.system/current/packages/ui/bin/approve.ts [--gate <file>] [--limit <seconds>] <checkout>
```

The `origin` of the checkout, on `github.com`, names the repository. `--limit` holds for every step.

**Whoever can run it can merge**, and its comment says "approved on the dashboard": it does not know who asks. It reads one line of JSON from standard input and writes one, and takes nothing of a request from its arguments or from `SSH_ORIGINAL_COMMAND`.

| Request | Answer, beside `ok` |
| --- | --- |
| `{"do":"read","number":7}` | `number`, `title`, `head`, `url`, the gate's `answer` and `reasons`, and `ready: true` for one that is no draft. Of one no longer open, `closed` holds `merged`, `into` and, when merged, `commit`, beside `answer` `not-yet` |
| `{"do":"merge","number":7,"head":"<40 hex>","answer":"ask","reasons":["ask: …"],"ready":true,"pressed":"2026-01-15T10:00:00.000Z"}` | `number`, `head`, `url`, `merged` (`true`, `false` or `unknown`) and a `reason` for what did not go as asked, with the fields below |

| Field of the answer to `merge` | Says |
| --- | --- |
| `answer`, `reasons` | What the gate says, when that stopped it |
| `unshown: true` | The gate gives what was not shown |
| `later: true` | This run sent nothing, and the same request can be made again; `red: true` when `dev` is red |
| `ready: true` | Beside `unshown` and `later`: it is no draft |
| `recorded: true` | It did not succeed, and the command saw the comment written. Not said after a signal |

`ok` is `false`, with a `reason` and exit status 1, when the request was not carried out. A `read` that failed has no `merged`, a refused line has `merged: false`. A command that a signal ended says `merged: unknown`, also when it read. Refused before anything is asked are a request with another field, a second line or one over 2 MiB, a `ready` that is not `true`, and a `pressed` of another form or over a minute in the future by the clock of the Host's machine.

## What a merge needs

It merges when all of this holds, and otherwise merges nothing:

- The pull request is open, goes into `dev`, and its head on GitHub is the head named. This is read again after the gate, before the comment and right before the merge.
- The gate, run now, answers `merge` or `ask` about that head. A `not-yet` whose one `missing:` line is that `check` tested the join with an older `dev` counts as the answer without that line, also for a `read`. No other `not-yet` is merged.
- Where it answers `ask`, the request's `answer` is `ask` too, and its `reasons` hold each `ask:` line; fewer than were shown stop nothing, and those of `merge` are not compared.
- `dev` is not red: the newest run of `check` that ended there, on any of its last 20 commits and neither cancelled nor skipped, succeeded. A newer one that still goes is not waited for. While `dev` is red its repair is not merged here either: a Coordinator [merges that](../../../.agents/skills/orchestration/SKILL.md#6-merge).
- The comment that [records the approval](../../../docs/operations/work-and-clients.md#record-an-operators-answer) is seen to be written.
- It is no draft, where the request says with `ready: true` that it was none before.

Then, in this order, it marks a draft ready, writes the comment, and squash-merges with the head as a condition of the call (`--match-head-commit`).

**A draft it marked ready** is made a draft again when the answer is `merged: false`, since the approval was for one head and the [ready mark](../../merge/docs/what-a-run-does.md#the-ready-mark) holds for whatever is pushed later. One that was ready before stays ready. Someone else's mark that comes after that call, or while it fails, is undone with it: mark the pull request again.

**A comment without a merge** says that the operator approved the merge of the head it names, at the time of the press. It does not say that it was merged, and a review that ended after that time was not there at the press. A request with the same `pressed` writes no second comment; a second press does.

## After something goes wrong

- **The draft it marked stays ready** where the merge may still go through (`unknown`), where the pull request is closed, when the undo fails, and after a signal. The `reason` says so, but not after a signal; a later try then takes it for one that was ready before.
- **A step before the merge fails:** nothing is merged. `merged` is `unknown` when the pull request cannot be read after it, or when another merge held the lock to the end of the wait and the pull request is still open.
- **The comment fails or gets no reply:** the comments are read. Where it is there, the merge goes on; else no merge is sent.
- **After the merge call** GitHub is read, up to three times. Found closed without a merge is `false`. One found open is `false` only when `gh` says clearly that GitHub refused. Any other end, such as a lost connection or a time limit, is `unknown`: GitHub can still merge it. Nothing is sent twice.
- **Merged already,** also by someone else meanwhile: told as merged, with what was still sent. Merged into another base than `dev`, or at another head: `ok` false, `merged` true.
- **Two merges** of one repository by this command on one machine never run at once. The second waits, gives up after 15 minutes of waiting and then sends nothing. A merge by hand is not held back. The lock is an abstract Unix socket, so the command merges on Linux alone; it holds within one network namespace, and another user can take its name, which only denies.
- **Time limits:** 30 seconds for the request and for `git`, 60 for each call of `gh`, 10 minutes for the gate.
- **An end by a signal** ends what the command started, with its process group. SIGKILL ends nothing: a step that runs goes on, so read the pull request before asking again.
