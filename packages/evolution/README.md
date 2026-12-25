# evolution

The `evolution` row carries one finding through the existing Workflows as one run:
`investigate` checks it and writes the Task, `development` makes the change and opens the
draft pull request, `review` reads it, and at most two repairs follow. It provides
`ctx.evolution` to the Host, which answers `evolution.start` and `evolution.list` with it.
The grant and its limits are the findings loop of
[ADR-0003](../../docs/decisions/ADR-0003-host-and-caller.md#the-findings-loop). The row
chooses no finding, merges nothing and closes no pull request: whoever starts a run does.

## Settings

`on` is the only field, `false` by default. While it is off the row is mounted,
`evolution.list` answers, `evolution.start` is refused and no stored run goes on.
[Turn it on or off](../../docs/operations/setup.md#carry-findings-through-as-runs).

## What is here

| File | What it is |
| --- | --- |
| `src/run.ts` | The limits, the Tasks of the steps and one pure function, `next`: what to do next for a run, from its Works. |
| `src/index.ts` | The row: the store, starting, listing, and one turn a second for each open run. |
| `src/judge.ts` | Asks the [merge rule](../gate/README.md) what of a change the operator is asked about, two Accounts review or one review reads for its tests, in a thread of its own with 30 seconds. |

## A run

Each step is an ordinary Work with the key `evolution/<run>/<step>-<n>`, so its ID follows
from the run. The storage domain `system_evolution` holds only what the Works cannot tell:
the run's ID, the finding, the Project, the Task of the check, the Work that proposed the
finding, when it began and how it ended. After a stop at any point the row looks for the
Work of the next step before it submits one.

1. **check**: the `investigate` Task it was started with, on the newest base branch of the
   Project's pull request destination, with the form of the answer added to `constraints`.
   The text must end with one fenced block marked `json`: `verdict`, `reason`, and for
   `"go"` also `passage`, `files` and `task`. A `go` by the provider that answered
   `proposedBy` is asked again, at most four checks in all.
   An answer of more than 30000 characters is not read, and the run stops.
2. **change**: a `development` Work of tier `frontier` with that Task. The Task is made to
   say where it comes from and which files it may write; its first criterion is
   `reproduced`. A check may write the Task of the first useful part of a large change and
   say in `reason` what is left. A Task of more than 40000 characters, counted as JSON after
   the redaction below, is not submitted, and the run stops: a marker can be much longer than
   the word it replaces.
3. **review**: a `review` Work. Its last line is read by the reader of [`gate`](../gate/README.md).
4. **repair**: when the review has an important finding, a `development` Work of tier
   `frontier` with `repairs`, then a review again. Of a review that would make this Task longer
   than 50000 characters the Task holds the beginning and the end, says that the middle is
   left out and names the Work that holds the whole. The review after
   the repair is given the whole earlier review and the head that one read. It reads what
   changed since, or the whole change when more than half is new, and reports each earlier
   finding that is still open.

What a check or a review wrote is made fit to publish before it becomes part of a Task, with
the redaction of [the comment on reviews](../work/README.md#the-comment-on-reviews-and-repairs): the Host posts the Task of
a change as it is written, so a line of the Memory quoted verbatim or a path of
the machine is in neither the stored Task nor the pull request. The
redaction takes any word that begins with a slash for such a path.

A step that failed for want of a Worker (unavailable, lost or cancelled) is asked once more
under the next number. A change that did not reach its pull request is published again,
three tries in all, and a try is made only when the git host answers.

| State | Meaning |
| --- | --- |
| `running` | A step runs or is about to be submitted. |
| `waiting` | It cannot go on now; `reason` says why, also that a text of one of its Works cannot be read. [How it goes on](#how-a-run-that-pauses-goes-on). While the row is off every open run that is not `ready` is so. |
| `ready` | The review found nothing to repair or to ask, which is [not yet leave to merge](#ready-is-not-may-be-merged). It waits for the operator, and the git host is asked every five minutes whether the pull request is still open. While the row is off it stays `ready`, nobody is asked, and `reason` says that the row is off. |
| `merged`, `closed` | The pull request ended so. A run sees it when it is `ready` or between two Works, not while a step runs. It asks before it acts on what a step said, so a run that a review would stop ends so too. |
| `stopped` | `reason` says which limit was broken, or which step failed. A run that has a pull request stops only once the git host has said that it is still open, and is `waiting` until then. |

### How a run that pauses goes on

A run that is `waiting` or `ready` is left alone for five minutes, and one whose step runs
until that step changes: the row reads, parses and redacts nothing for it meanwhile. Once a
second it only compares the state of the run's Works with what it last saw. So a run looks
again at the next second when one of its Works changed, a step that ended among them, and
otherwise after the five minutes or when the Host starts.

A run that waits because the bytes of a stored text are missing goes on once they are back:
copy the file that is missing from `attachments/` in the Host home from the same path of a
[backup](../host/README.md#backup) that still holds it. Until then the run keeps its place
among the three, no operation ends it, and it does not see that its pull request was merged
or closed.

## What stops a run

Before the change is submitted the files the check names are judged, and before each review
the whole change from git, from the merge base of the newest candidate and the base branch
as the remote has it then, so that what a join of the base branch brought in does not count
as the run's own. These stop it:

- a file or part that the [merge rule](../gate/README.md#listed-files-and-parts) lists, whether
  the operator is asked about it or two Accounts review it, a weakened test, or a test file that
  the merge rule wants [reviewed once](../gate/README.md#what-it-reads): fewer tests or
  assertions, or a new line that names a skip;
- any file of `docs/decisions/` or of this package.

A review that names a weakened test or any kind, that does not end with
its line, or that read another head than the change stops it too, and so does an important
finding after two repairs. The head is another one also when somebody pushed a join between
the change and its review; a join pushed while the review runs stops nothing.

Of files the check only names, the merge rule can judge the path, not the content: a file
of which it asks about a part is judged once it is changed.

## What a run waits for

At the same two points a run waits while another open pull request into the same base
branch changes one of its files, and `reason` names that pull request. Before its change
is made it waits for every such pull request. Once its own is open it waits only for those
with a lower number, which were opened before it: of two that share a file the older goes
on. The run goes on when that pull request is merged or closed.

The git host names a renamed file of another pull request by its new path only. When it
names fewer files than a pull request has, which it does above 3000, or more than 100 are
open, the run waits too.

A run that waits keeps its place among the three, and no operation ends it. The way on is
to merge or close the pull request that `reason` names, or enough of them when more than
100 are open.

## Ready is not "may be merged"

`ready` says that one review of the newest candidate found nothing to repair or to ask.
The [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge) still holds in full,
the second review that it asks of a large change included. A run asks for no second one:
whoever merges does.

## Starting

`evolution.start` is refused while the row is off and while three runs are open. The same finding with the same Task finds its run,
also one that ended. The row does not count pull requests dropped in a row.

A run that stopped leaves its pull request open and gives its place free. The three places
are therefore no limit on open pull requests: whoever starts runs holds the limit of three
open ones, and closes or takes over what a stopped run left.

```sh
system evolution start --project System --finding loops/F3 --task check.yml --proposedBy w-0123456789abcdef
system evolution list
```

## Tests

`tests/run.test.ts` holds the table of cases of `next` and the limits. `tests/row.test.ts`
runs the row on a stand-in store and Work service, where a test says when a Work changes
and counts what is read. `tests/evolution.test.ts`
runs a booted Host with stand-ins for the `claude` and `gh` commands.
