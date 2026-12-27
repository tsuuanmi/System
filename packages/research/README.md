# research

The `research` row keeps what each `research` Work and each scheduled `brainstorm` found, field by field, with the mark
of what became of it, the findings and insights of each Project, and removes raw text that is no longer needed. It provides
`ctx.research` to the Host, which answers the
[`research` operations](../api/README.md#a-research-result) with it. It starts no Work.

## What is here

| File | What it is |
| --- | --- |
| `src/index.ts` | The row: its settings, its store and its operations. |
| `src/results.ts` | Reads the fields off a Work's record, its Task and its final text. |
| `src/findings.ts` | Lists and writes the findings and insights. |
| `src/clean.ts` | Chooses the raw text that may go. |

- **The store.** The storage domain `system_research` has tables for the results and
  their marks, both by Work ID, for the findings and for the insights, and one that holds
  a write of marks, findings and insights while it is under way.
  `results` holds the fields of a Work that has ended, written the first time they are
  asked for; the final text stays the evidence. Beside them stands
  the number of the reader that wrote them, one for each form of the opening. When a form
  is read differently, raise its number in `readerOf`, and those texts are read again.
  `handled` holds the marks, which nothing else has: a text that is read again keeps its mark.
- **What cannot be read or kept.** A Work with a Task or a final text that cannot be read
  gives what its record says and a `note` with the reason. Nothing of it is kept, so each
  read tries again. A search for words lists a result whose final text cannot be read,
  with a `note`, as nothing tells whether it has them. When the store cannot take the
  fields of a result, the Host writes that to stderr and answers; the next read tries again.
- **A verdict or a proposal that is not there.** A line that says more than its form allows
  gives no `outcome`, no `points` and no `evidence: found`: words after `found` can take it
  back. A result that succeeded without a finding that could be read has a `note` that says so,
  also when its Workflow asks for no section `Findings`, as `brainstorm` does not. So has one whose
  section `Findings` holds only a line that ends in a colon: that line stays its one finding.
  [The fields](../api/README.md#a-research-result) say what each is read from.
- **What is a result.** Each `research` Work, and each `brainstorm` Work that a Schedule
  asked for. A brainstorm asked for by hand is not listed and cannot be marked.
  A [replay](../work/README.md) is not listed and is never overdue, as nobody waits for its
  answer; `research.show` reads it by its Work ID.
- **Handled.** A result is handled once its findings are in the list of the Topic, a
  change to a repository came of it, or it was dropped. `research.change` records which.
  One that succeeded and has no mark after `overdueDays` is overdue, and
  `research.list` with `handled: overdue` names those.

## Findings and insights

A finding is one thing that results of a Topic say would change something; an insight is
one claim that several findings support together, with its one next step. The row keeps
and checks them. It does not sort results, judge a finding or start a Work: a Coordinator
or a program of its own does, and writes what came of it with `research.record`.

- **IDs.** A finding is `<topic>/F<number>` and an insight `I<number>`, each within its
  Project. An entry written without an ID gets the next number. No entry is deleted, so
  no number is used twice: one that is settled is `closed`, with its reason.
- **Projects.** A Project is known when it is a workspace, has a directory under `projects/` in the Host home, or
  has a Work, a finding or an insight here. Any other name is `not_found` in `research.list`,
  `research.findings`, `research.insights` and `research.record`, which then writes nothing.
- **Recorded once.** A new finding without an ID is refused when a result it comes from is already marked as handled,
  whatever the mark: another session may have kept it. It comes from the Works in its `seen`, and also from all in
  the call's `handled` when `seen` names none of those. One marked result among them is enough, also beside a new
  one. The refusal names the result, and nothing of the call is written. When the finding is kept already, send its
  ID with the whole `seen`, the new result added. To keep one that is new all the same, send it with an ID not
  used yet, or take the mark away first with `research.change`. This rule refuses no entry with an ID and no insight.
- **No result lost.** A `seen` sent for a finding that is kept must hold every result the kept one has, in any order;
  otherwise the call is refused, names the results left out, and nothing of it is written. Read the finding again with `research.findings`:
  when yours is the same matter, send the whole `seen` with yours added; when it is another matter, take an ID that is
  not used. So of two callers that each add a result to one `seen`, the second is told, and so is one who takes an ID that
  another just used, unless its `seen` holds all that the kept finding has, as it does when that one has none. A change without `seen` leaves it as it is. A result cannot be taken out of `seen`.
- **Writing.** An entry with a known ID changes only the fields it gives, and `null`
  takes an optional one away. One with a new ID must be whole, which is how a list kept
  elsewhere is brought in. Every entry of a call is checked before the first is written,
  and an insight must name findings that are kept. `handled` marks the
  results the entries were sorted from in the same write. A call is written whole or not
  at all: one that a stop or the disk broke off is finished at the next start or write, and
  its error says that it was accepted and must not be sent again. As long as it cannot be
  finished, each further `research.record` and `research.change` is `refused`: it was not
  accepted and changed nothing. An ID that the same call
  gave to an entry without one is refused.
- **Order.** Insights are listed by `rank`, which the writer gives, and then by number.
- **Fields.** The schemas `researchFinding` and `researchInsight` in
  [`api`](../api/src/index.ts) name them. The [states of a finding](../../.agents/skills/research/schedules.md#keep-the-findings-list)
  are those of the findings list.

```sh
system research findings --project System --state propose
system research record --project System --entries changes.yml
```

```yaml
# changes.yml
findings:
  - { id: queue/F3, state: closed, reason: The status shows the age since pull request 12., changed: 2026-12-27 }
```

The example changes a finding that is kept; without `changed` it would keep the day of the change before. A new one has `topic`
in place of `id`, or an ID not used yet and no `topic`, and all of `finding`, `state`, `reason`, `passage`, `change`, `done`,
`admits`, `seen` (a list of Work IDs) and `changed` (a date).

## Settings

```yaml
- id: research
  config:
    overdueDays: 2
    keepDays: { websiteLogs: 7, logs: 30, reports: 30 }
    delete: false
```

These are the defaults. An edit of them applies when the Host starts again.

## What cleaning removes

| Raw text | Kept for | Counted from |
| --- | --- | --- |
| Log and prompt of a website turn that succeeded | `websiteLogs` | The end of the Work |
| Log of any other Attempt | `logs` | The end of the Work |
| The report of a website that investigated for a `research` Work, not a synthesis | `reports` | The mark that the result was handled |

Everything else is kept: Tasks, final results, reviews, the reports of code Attempts, the
output of Checks, and every record. A result that was never marked keeps its reports.
That holds for a replay too, which no list of results names: its website reports are never
removed unless it is marked by its Work ID with `research.change`.

- A Work that runs or is being published lets nothing go, and neither does one whose
  pull request is open or cannot be read, a repair included; `waiting` counts the latter.
- The choice is made again after the git host has answered, so what was marked, started or
  produced meanwhile counts. A removal that broke off is ended by the next one,
  also when its text is no longer chosen. A text that cannot be deleted holds up no other;
  the answer counts it in `failed`. What a call ends of an earlier removal beside its own
  choice is not in its counts or its `limit`, and `left` can still count it.
- A removal goes in parts of 200, and other writes take their turn between two of them. After
  15 seconds no further part begins: call again while the answer has `left`.
- A text that several Works share goes only when each of them lets it go.
- `research.cleanable` only says what would go. `research.clean` does the same until it
  is given `delete: true`, and refuses that until the operator sets `delete: true` here.
- The record of a removed text stays, and reading it says when it went and by which rule
  ([artifacts](../artifacts/README.md)). A removal is not undone by going back to an
  earlier release; until the backups that hold the text are themselves removed, it can be
  copied from one.

It does not touch the session files that a Worker's own CLI writes in its Account
directory.

## Tests

`node --test packages/research/tests/*.test.ts` reads made-up records and runs the row on
tables in memory. The test of `research` in `packages/host/tests/work.test.ts` records, marks,
cleans and backs up on a real Host.
