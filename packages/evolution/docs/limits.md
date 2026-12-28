---
summary: What stops a run, what it waits for, and when it is judged
covers: [packages/evolution/src/judge.ts, packages/evolution/src/run.ts]
related: ["[[packages/evolution/docs/a-run]]", "[[packages/gate/README]]", "[[docs/decisions/ADR-0003-host-and-caller]]"]
---
# The limits of a run

Part of [evolution](../README.md). Code: `src/run.ts`, `src/judge.ts`. A run is judged twice:

1. Before the change is submitted: the files that the check names, by their paths only. A file of which the merge rule asks about a part is judged once it is changed.
2. Once the change Work succeeded: its last review, and the whole change from git, from the commit it started from to its final one. This is done once for a commit: a run that is `ready` is not judged again.

## What stops a run

| Judged | It stops for |
| --- | --- |
| The files | Any file of `docs/decisions/` or of this package |
| The files | What the [merge rule](../../gate/README.md#listed-files-and-parts) lists, when the operator is asked about it or two Accounts review it |
| The change | A weakened test, or a test file that the merge rule wants [reviewed once](../../gate/README.md#what-it-reads): fewer tests or assertions, or a new line that names a skip |
| The change | One that the merge rule cannot read in 30 seconds |
| The last review | A weakened test, any kind that a run may not touch, an important finding, or no line of merge evidence at its end |
| The branch | Another head than the last review read when the change Work ended |
| The check | A verdict other than `go`, or an answer that cannot be read |

Only the last review of the change is read here, while the [gate](../../gate/README.md#what-it-reads) hears every one.

**Somebody pushed to the branch, be it a join.** Before the change or a repair is on the pull request, the change Work [fails for it](../../work/README.md#review-and-repairs-inside-a-work). Before a clean review is published, the Work ends `succeeded` with both heads in its reason, and the run stops for that. What is pushed after the Work ended stops nothing, and **the row does not notice it**.

A pull request that was merged or closed when the change Work ended also ends the run: see [the states](a-run.md#the-states).

## What a run waits for

At the same two points a run waits while another open pull request into the same base branch changes one of its files; `reason` names it. Before its change is made it waits for every such pull request. Once its own is open it waits only for those with a lower number, so of two that share a file the older goes on.

It waits too when not all is known: more than 100 pull requests are open, or the git host names fewer files than one has, as it does above 3,000. A file that another pull request renamed is known by its new path only.

A waiting run keeps its place among the three, and no operation ends it. The way on is to merge or close the pull request that `reason` names, or enough of them when more than 100 are open.
