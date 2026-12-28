---
summary: How a run is started, what each of its steps does, what its state means, and how it goes on after a pause
covers: [packages/evolution/src/index.ts, packages/evolution/src/run.ts]
related: ["[[packages/evolution/docs/limits]]", "[[packages/work/README]]"]
---
# A run

Part of [evolution](../README.md). Code: `src/run.ts`, `src/index.ts`.

```sh
system evolution start --project System --finding loops/F3 --task check.yml --proposedBy w-0123456789abcdef
system evolution list
```

The same finding with the same Task finds its run, also one that ended. A start is refused while the row is off, while three runs are open, when the Task does not fit `investigate` (the message names each field), when the Project has no pull request destination, and when `proposedBy` is no Work of this Host that a provider answered.

**For whoever starts runs:** a run that stopped leaves its pull request open and gives its place free. So hold the limit of three open pull requests yourself, and close or take over what a stopped run left. The row does not count pull requests dropped in a row either.

## The steps

A step that is a Work has the key `evolution/<run>/<step>-<n>`. The storage domain `system_evolution` holds only what the Works cannot tell. After a stop the row looks for the Work of the next step before it submits one.

1. **check**: the `investigate` Task of the start, on the newest base branch of the pull request destination, with the form of the answer added to `constraints`: one block of `json` at the end, with `verdict`, `reason`, and for `"go"` also `passage`, `files` and `task`. An answer over 30,000 characters is not read, and the run stops. A `go` by the provider that answered `proposedBy` is asked again, at most four checks in all.
2. **change**: a `development` Work of tier `frontier` with that Task. The Task is made to say where it comes from and which files it may write; its first criterion is `reproduced`. For a large change a check may write the Task of the first useful part and say in `reason` what is left.
3. **judgement**: no Work. The change Work [has its own review and repairs](../../work/README.md#review-and-repairs-inside-a-work), at most two. Once it succeeded, its last review and its whole change are [judged](limits.md).

**Made fit to publish.** The Host posts the Task of a change as it is written. So what the check wrote first goes through the redaction of [the comment on reviews](../../work/README.md#the-comment-on-reviews-and-repairs): a line of the Memory quoted verbatim and a path of the machine are in neither the Task nor the pull request. It takes any word that begins with a slash for such a path. A Task over 40,000 characters of JSON after that is not submitted, and the run stops: a marker can be much longer than the word it replaces.

**A step that failed.** One that failed for want of a Worker (unavailable, lost or cancelled) is asked once more under the next number, but not a change that opened its pull request: it would open a second one. Any other failed step stops the run, as does a Work that a client [cancelled](../../work/README.md#cancelling).

## The states

| State | Meaning |
| --- | --- |
| `running` | A step runs or is about to be submitted |
| `waiting` | It cannot go on now; `reason` says why. While the row is off, every open run that is not `ready` is so |
| `ready` | The last review found nothing to repair or to ask, and the final commit is within every limit. It waits for the operator |
| `merged`, `closed` | The pull request ended so. A run sees it when it is `ready` or between two Works, not while a step runs. It asks before it acts on what a step said, so a run that its review would stop ends so too |
| `stopped` | `reason` says which limit was broken or which step failed. A run with a pull request stops only once the git host has said that it is still open, and is `waiting` until then |

A `ready` run asks the git host every five minutes whether its pull request is still open. When there is no answer, or the row is off and nobody is asked, it stays `ready` and `reason` says so.

**`ready` is not "may be merged".** It says that one review of the newest candidate found nothing to repair or to ask. The [merge rule](../../../.agents/skills/orchestration/SKILL.md#6-merge) still holds in full. Whoever merges asks for the second review that a large change needs; a run does not.

## How a run goes on

A run looks again when one of its Works changed or the Host starts, and one that is `waiting` or `ready` also after five minutes.

**The bytes of a stored text are missing.** Copy the missing file from `attachments/` in the Host home from the same path of a [backup](../../host/README.md#backup) that still holds it. Until then the run keeps its place among the three, no operation ends it, and it does not see that its pull request was merged or closed.
