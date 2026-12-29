---
summary: How a run is started, what its steps and states are, what stops it, and what it waits for
covers: [packages/evolution/src/index.ts, packages/evolution/src/run.ts, packages/evolution/src/judge.ts]
related: ["[[packages/work/README]]", "[[packages/gate/README]]"]
---
# A run

Part of [evolution](../README.md).

```sh
system evolution start --project <project> --finding loops/F3 --task check.yml --proposedBy <Work ID>
system evolution list
```

The same finding with the same Task finds its run, also one that ended. A start is refused while the row is off, while three runs are open, when the Task does not fit `investigate`, when the Project has no pull request destination, and when `proposedBy` is no Work of this Host that a Provider answered.

**For whoever starts runs:** a run that stopped leaves its pull request open and gives its place free. So hold the limit of three open pull requests yourself, and close or take over what a stopped run left. The row does not count pull requests dropped in a row either.

## The steps

1. **check**: the `investigate` Task of the start, on the newest base branch. A `go` by the Provider that answered `proposedBy` is asked again, at most four checks in all.
2. **change**: a `development` Work of tier `frontier` with that Task, [with its review and repairs](../../work/docs/development.md).

Then the result is [judged](#the-limits).

**The Host publishes the Task of a change.** So what the check wrote first goes through the redaction of [the comment on reviews](../../work/docs/pull-request-text.md#the-comment-on-reviews-and-repairs). It takes out a line of the Memory quoted verbatim and a path of the machine, not a line in other words.

**A step that failed** for want of a Worker is asked once more, but not a change that opened its pull request. Any other failed step stops the run, as does a Work that a client [cancelled](../../work/docs/after-a-restart.md#cancel-a-work).

## The states

Besides `running`:

| State | Meaning |
| --- | --- |
| `waiting` | It cannot go on now; `reason` says why. While the row is off, every open run that is not `ready` is so |
| `ready` | The last review found nothing to repair or to ask, and the final commit is within every limit |
| `merged`, `closed` | The pull request ended so. A run does not see it while a step runs |
| `stopped` | `reason` says which limit was broken or which step failed |

**`ready` is not "may be merged".** The [merge rule](../../../.agents/skills/orchestration/SKILL.md#6-merge) still holds in full. Whoever merges asks for the second review that a large change needs; a run does not.

## The limits

A run is judged twice: before the change is submitted, the files that the check names, by their paths only; once the change Work succeeded, its last review and the whole change.

| Judged | It stops for |
| --- | --- |
| The files, and the whole change | Any file of `docs/architecture/`, `docs/requirements/` or this package |
| The files, and the whole change | What the [merge rule](../../gate/docs/listed-files.md) lists, when the operator is asked about it or two Accounts review it |
| The change | A weakened test, a test file that the merge rule wants [reviewed once](../../gate/docs/listed-files.md), or a change that the rule cannot read in 30 seconds |
| The last review | A weakened test, any kind that it names, an important finding, or no line of merge evidence at its end |
| The branch | Another head than the last review read when the change Work ended |
| The check | A verdict other than `go`, or an answer that cannot be read |

**A step also ends the run** with an answer of more than 30,000 characters, or a Task of more than 40,000.

**What is pushed to the branch after the change Work ended stops nothing, and the row does not notice it.**

## What a run waits for

A run waits while another open pull request into the same base branch changes one of its files. Once its own pull request is open it waits only for those with a lower number. It waits too when not all is known, as with more than 100 open pull requests.

A waiting run keeps its place among the three, and no operation ends it. The way on is to merge or close the pull request that `reason` names, or enough of them when more than 100 are open.

## How a run goes on

A `waiting` or `ready` run looks again after five minutes.

**The bytes of a stored text are missing.** Copy the missing file into `attachments/` in the Host home, from the same path of a [backup](../../host/docs/backup.md) that still holds it. Until then the run keeps its place.
