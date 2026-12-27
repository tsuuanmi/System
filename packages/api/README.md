# api

The client contract: one table of the operations a client can ask a Host for, with
the schema of each one's parameters and result, and the errors. The
[MCP server](../mcp/README.md) and the [command line](../cli/README.md) are both
generated from this table, so the two always offer the same operations. Built on
[zod](https://zod.dev), which validates and gives each route its JSON Schema.

## Operations

| Operation | Changes state | What it does |
| --- | --- | --- |
| `status` | No | How System is doing, in one compact answer: see [the status](#the-status). |
| `host.status` | No | Whether the Host is ready, its rows, its Schedules with their next times and trouble, how many Works it holds, and under `settings` the row edits that wait for a restart (`pendingRestart`) or the `reason` an edit was refused. |
| `todo.list` | No | The [whole work list](#the-whole-work-list) of one Project, [in pages](#lists-in-pages). |
| `todo.add` | Yes | Adds an item to the [work list](#the-operations-of-the-work-list) of a Project. |
| `todo.change` | Yes | Changes, moves or removes an item of that list. |
| `work.submit` | Yes | Admits a Work: a `task` with the [fields its Workflow declares](../work/README.md#the-task-and-criterion-report). A development, investigate or engineering Work needs an approved `repository`; the receipt of a development Work names its exact base. Brainstorm, research, attest, sort and review refuse `repository` and `ref`, and take a [`project`](../work/README.md#projects-and-memory) for its Memory. The same request again returns the same Work with `duplicate: true`: with a `key` always, without one only while the commit it pins has not moved. |
| `work.show` | No | One Work by its ID: its status and what it waits for, its steps and Attempts with their reports and Artifacts, the candidate or the text `result`, the Check Verdict, the integration and the [publication](../../docs/operations/work-and-clients.md#from-a-work-to-dev). |
| `work.wait` | No | A wait of at most 20 seconds for a Work to end; the command line repeats it up to its own limit. See [waiting](../../docs/operations/work-and-clients.md#wait-for-a-work). |
| `work.cancel` | Yes | Ends a Work that is no longer wanted: at once when nothing of it runs, else once its Attempt or Check has stopped. See [cancelling](../../docs/operations/work-and-clients.md#cancel-a-work). |
| `work.publish` | Yes | Tries the publication of a finished Work again: the draft pull request of a candidate that passed its Check, the comment on the reviews and repairs of a pull request for a review, or the comment of a research Work on the pull request of its round. |
| `work.list` | No | The Works, newest first, [in pages](#lists-in-pages): of each its ID, `status`, `title`, `workflow`, `admittedAt` and, where it has one, its `project`, `repository`, pull request read (`reviews`) and `reason`. |
| `research.list` | No | The results of `research` Works and of the [`brainstorm` Works of a Schedule](../research/README.md#what-is-here), newest first, [in pages](#lists-in-pages), narrowed by Project, topic, status, time, words or mark. A `project` the Host [does not know](../research/README.md#findings-and-insights) is `not_found`, here and in the three below that take one. See [a research result](#a-research-result). |
| `research.show` | No | One [research result](#a-research-result), field by field and whole. |
| `research.change` | Yes | Marks research results as handled, or takes the mark away. Every Work named is checked before the first is marked. |
| `research.findings` | No | The [findings](../research/README.md#findings-and-insights) of a `project` by Topic and number, 50 at a time without a `limit` and at most 100; `next`, sent as `after`, gives those that follow. |
| `research.insights` | No | The insights of a `project` that are not done or closed, or those of a `state`, by `rank` and then by number. |
| `research.record` | Yes | [Writes](../research/README.md#findings-and-insights) `findings` and `insights` of a `project`, and marks the results they came from (`handled`). All or none. A new finding without an `id` from a result that is already marked is [`refused`](../research/README.md#findings-and-insights). |
| `research.cleanable` | No | What `research.clean` would remove now, by [rule](../research/README.md#what-cleaning-removes): Artifacts, Works and bytes. `bytes` counts each text whole, also one that stays because a kept Artifact has it too. |
| `research.clean` | Yes | The same answer; with `delete` it removes those texts for good, [in parts and within limits](../research/README.md#what-cleaning-removes). Refused until the operator's settings allow it, and while a backup or another cleaning runs. |
| `evolution.start` | Yes | Starts the [run](../evolution/README.md) that carries one `finding` of a `project` through its check and its change, which has its own review and repairs. The same finding with the same Task finds its run (`duplicate`). [Refused](../evolution/README.md#starting) while the operator has the row off or a limit is reached. |
| `evolution.list` | No | The runs, newest first, [in pages](#lists-in-pages): of each its `state`, `reason`, `pullRequest` and steps; `on` says whether the row is on. |
| `work.report` | No | What the Works of a period cost and how they ended, the due times of each Schedule and what each Account lost of each week. It is not stored. See [the report](#the-report). |
| `worker.list` | No | The Workers ready on the Host: what each offers, its [state, last Quota reading and ceiling](../work/README.md#routing), and `until` when it is over, resting or signed out and the end is known. A `paused` one has none. |
| `account.list` | No | The website Accounts of the Host, each asked at the call where its website can say: see [which login an Account holds](../website/README.md#which-login-an-account-holds). |
| `artifact.read` | No | The text of an Artifact, in parts: `offset`, `maxBytes`, and `next` when there is more. A part holds at least one whole character. |

`system help <operation>` and the MCP tools give the parameters of each; the shape of
each result is in [`src/index.ts`](src/index.ts).

No operation asks for a confirmation or an Approval: the Development phase lets a
client run each one directly
([ADR-0009](../../docs/decisions/ADR-0009-development-phase.md)). A Work's
`acceptance` is always `unverified`: a passing Check is not a verified outcome.

## The contract

These rules hold for every operation, through either route.

### Names

| | MCP | Command line |
| --- | --- | --- |
| Operation `work.show` | the tool `work_show` | `system work show` or `system work.show` |
| Operation `status` | the tool `status` | `system status` |
| Parameter `maxBytes` | the argument `maxBytes` | the flag `--maxBytes <value>` |

The command line converts a value to a number when the schema says so, reads an
object parameter such as `task` as a YAML map from a file, takes a list with commas
between its values (`--pulls 12,15`) and `true` or `false` for a boolean, and reads
any value given as `-` from standard input, without its final newline unless it is an
object. It refuses what it would cut or drop: [the cases](../cli/README.md#use).

The parameters `since` and `until` each take a date alone, which is the start of that day in UTC, or a
date and a time that ends with `Z` or an offset. A day that its month does not have,
such as `2026-02-30`, is `invalid_params`.

### Answers

An answer is the operation's result, the same through both routes: MCP gives it as
`structuredContent` and as JSON text, the command line prints that text on stdout.
A Host newer than the client may give fields that the client does not know, and an unknown
text in a field of fixed texts; both routes pass them on.

### Errors

A failed operation has one code. Both routes give one line, `<code>: <message>`,
except that `not_connected` is written `not connected: <message>`. MCP gives the
line in a result with `isError`, so that a model can read it and correct itself, and
the code at `_meta["system/errorCode"]`. The command line prints it on stderr.

| Code | Meaning | Sending the same request again |
| --- | --- | --- |
| `invalid_params` | The parameters do not fit the operation's schema. Nothing was done. | Safe, with the same answer: correct the parameters. |
| `unknown_operation` | The Host offers no operation of this name. Nothing was done. | Safe, with the same answer. |
| `not_found` | The Host holds no Work, Artifact or evolution run of this ID, or no such Project, `TODO.yml` or item. Nothing was done. | Safe, with the same answer. |
| `refused` | The Host will not carry out the request as things stand. This request changed nothing. | Safe; it succeeds only once what the message names has changed. |
| `internal` | The Host or the route failed. A write may have been carried out in part or whole. | Safe for a read, `work.publish`, `todo.add` and `todo.change`. Before another `work.submit`: sending exactly the same request again is safe when it has a `key`, names no repository and no pull request, or has a full commit ID as `ref` ([it stays one Work](../../docs/operations/work-and-clients.md#after-a-late-answer)). Otherwise, or if that fails too, do not send it: find the Work with `work.list` among those admitted since you first sent it, by its `title` and then its Task (`work.show`, `artifact.read`); if it is not there, look again, then ask the operator. |
| `not_connected` | No Host is listening, or it closed before it answered. A write sent to it may have been carried out. | Safe for a read, `work.publish`, `todo.add` and `todo.change`. Before another `work.submit`, wait until a Host answers, then do as the row `internal` says: send the same request again only if it stays one Work, and otherwise find the Work with `work.list`. Submit no new Work to recover an old one. |
| `not_answering` | No reply within 30 seconds, or sooner near the limit of a `work wait`. A write may have been carried out. | Safe for a read, `work.publish`, `todo.add` and `todo.change`. For `work.submit` follow the message ([after a late answer](../../docs/operations/work-and-clients.md#after-a-late-answer)). |

`work.cancel`, `research.change`, `research.clean` and `evolution.start` are as safe to send again as `todo.change`; a
`work.cancel` that ended the Work is then `refused`, and the message says `cancelled`. Before another
`research.record` with an entry that has no `id`, look with `research.findings` or `research.insights` whether the first was
written: such an entry gets a new number each time, unless it is a finding from a result that the first marked, which is `refused`. After `internal`, follow the message.

### Exit statuses

| Status | Meaning |
| --- | --- |
| 0 | Done. |
| 1 | The operation failed with any code but `not_connected`. `work wait` ends with `not_answering` only if no call was answered before its limit. |
| 2 | Usage: the command line cannot send this (an unknown operation or flag, a flag given twice, a second `-`, a missing or unusable value, a YAML value cut by a comment). The message names what is wrong, and for an unknown operation or flag the valid ones. |
| 3 | Not connected. A Host that stops ends a waiting command this way. |
| 4 | The Work being waited for failed. |
| 5 | The limit of a wait passed while the Work still ran. |
| 6 | The Work being waited for was cancelled. |

### A session on another machine

A request can name the machine it is made for, beside its method and parameters. The
[submit mode](../mcp/README.md#submit-mode) of the MCP server sends that name; no
parameter does. For such a request the Host:

- answers only while [its settings](../host/README.md#other-machines) list the name, read
  at each request;
- allows `machineOperations`: every operation that changes nothing except `account.list`,
  and `work.submit`, `todo.add` and `todo.change`, but no
  [Workflow that runs outside every sandbox](../host/README.md#other-machines);
- admits a Work only [for an item of the work list and within a limit](../work/README.md#works-from-another-machine).

Anything else is `refused` with the reason. `submittedFrom` in `work.show`, and in
`running` and `ended.latest` of `status`, is the machine a Work came from; a Work of the
Host's own machine has none.

### Lists in pages

`work.list` gives at most `limit` Works (50 without one, at most 200), newest
first. When there are more, the result has `next`: pass it as `after`, with any
`limit`, for the ones that follow. A result without `next` is the last. Following
`next` to the end gives each Work once; a Work admitted meanwhile is newer than the
pages still to come, so list again from the start to see it. A `title` holds at
most the first 200 characters, and is absent only when the Task cannot be read or
parsed. `reviews` is on the row of a `review` or `diff-review` Work, whatever its `status`: the pull
request it was admitted to read, from its record, so listing asks the git host nothing.
In code, `everyWork` follows the pages for a
caller that needs every Work.

`research.list` and `evolution.list` page the same way, 20 at a time without a `limit` and at most 100.
For `research.list` send the same filters with `after`. The list goes on from the place of that result, also when it no longer
fits them, so results can be marked between two pages.

[`todo.list`](#the-whole-work-list) pages the items of a list in the order of the file,
50 without a `limit` and at most 200; `after` and `next` are item IDs.

### A research result

`research.list` and `research.show` read the fields off the Work's record, its Task
and its final text. The [`research`](../research/README.md) row keeps those of an ended
Work, whenever it ended. The final text itself is the Artifact
`result`.

| Field | Where it comes from |
| --- | --- |
| `topic` | The Work's key: the name of the [Schedule](../schedule/README.md) that asked, or the Topic whose Question the [`reports`](../reports/README.md) command asked. Absent for a Work submitted another way. |
| `answeredBy` | The Workers whose report or idea steps succeeded. |
| `outcome` | Of `research` from version 11: the first line of the synthesis, under any title: `Decision: ` with `change needed`, `no change needed` or `cannot tell`. |
| `points` | Of `research` from version 11: the one `Evidence:` line of the synthesis that stands after its support and before the next heading, `Evidence: <n> of <m> found; missing: <point>; <point>`: `found`, `asked` and `missing`, the name of each point not found, as written. [When it is absent](#a-line-that-gives-no-field). The list cuts the names together to 400 characters, so it can give fewer of them. |
| `conclusion` | The prose before the `Evidence:` line or the next section, without the line that gave `outcome`. The list cuts it to 400 characters. |
| `evidence`, `missing` | Not of `research` from version 11. The `Evidence:` line of the final text: `found`, `partly found` or `not found`, and what it says beside the last two. Absent when the text has no such line in English, and when words follow `found` on its line or the next: that line then stays in the `conclusion`, where that reaches it. |
| `findings` | The items and paragraphs of the section headed `Findings`, the first of the shallowest level where one with no further words comes before one with more, without a paragraph that ends in a colon and only leads into a list or a heading. What is indented under an item, and a code fence right below it, belong to the item; any other paragraph below a list is one of its own. A heading with nothing below it but quotations and `Source:` lines is one, and so is a numbered one over a list. Headings of the section's own level that are numbered from 1 belong to it. Nothing inside a code fence is a heading or an item. They are a Worker's proposals, not facts. A sentence that nothing should change counts as one; a statement that the Host left out does not. |
| `citations` | One for each passage of a quotation, in order: `quote`, `source` and `state`, which is what the last citation check says: `found`, `not found`, `not opened` (with the `reason`), or `unchecked` where it does not name the passage, as in the checks up to version 4 of `citations`. `found` says that the words are on the page, not that the claim follows from them. |
| `handled`, `overdue` | The mark `research.change` recorded; or, on a result that succeeded and has none, that it has waited longer than the row's `overdueDays`. A replay is never overdue. |
| `note` | Why fields are missing: the result succeeded and gives no finding that could be read, or only a line that ends in a colon, or a text of the Work could not be read ([when](../research/README.md#what-is-here)). |

#### A line that gives no field

An absent `outcome` or `points` says only that its line could not be read; the Work is not worse for it. The line then
stays in the `conclusion`, where that reaches it. Each of the two lines must have exactly the form above, with an empty
line or the end of the text after it. `points` is absent too when:

- a heading with one to three spaces before its `#`, or one made by a line of `=` or `-`, stands anywhere above it. Such a
  line holds only `=` or only `-`, a single one is enough, after at most three spaces, and stands outside a code fence right
  below a line that is not empty, whatever that one is: an item of a list too;
- another line below the title begins with `Evidence:`, whatever marks stand around the word, and stands above the line that
  makes the next heading after the support, in any form: a `#` with or without those spaces, or a line of `=` or `-`;
- `found` and the names do not add up to `asked`, which is from 1 to 999;
- a mark in the names can be emphasis or half a code span. `src/**`, `**/*.ts` and `waiting_age` are given; `**cost**` is
  not, and neither is `**/etc/**` or `**/*.ts; src/**`, which can be read both ways.

### The report

`work.report` is computed when asked, from the Work records, the git host and the kept
[quota readings](../work/README.md#quota-readings). A Work is in the period by its admission time: at or after `since`,
before `until`. The git host is asked for the pull requests the period recorded by their numbers, however old they are, at
most 100 of one repository in one call and five calls at once.

A pull request and the Works on it are one **group**: the Work that opened it and each repair that names that Work, whenever
the repair was admitted and also when it failed. A group is in the period by the Work that opened it; `works` counts each Work
by its own admission, so a repair in the period whose first Work is before it is in `works` and in no group.

| Part | What it gives |
| --- | --- |
| `works` | How many, by Workflow and by status. |
| `workflows` | [What the Works of each Workflow took](#the-workflows-of-the-report). |
| `pullRequests` | `recorded`, and `open`, `merged` and `closed` now; `mergedWithoutRepair`; `mergedRepairedInside`, the merged ones that were repaired and whose every repair a `development` Work [made by itself](../work/README.md#review-and-repairs-inside-a-work); `repairWorks`, which counts such a repair like a repair Work, and `repairsPerPullRequest`; `unknown`, with the reason: those the git host does not name, every one of a call that fails (`gh` missing or signed out, the git host out of reach, no answer in 10 seconds), and those without an answer when the 20 seconds for all calls end. The rest of the report is given all the same. [A long list is cut](#the-unknown-pull-requests-of-the-report). |
| `acceptedOutcomes` | The groups whose pull request is merged, and the tokens, cost and Worker time of every Worker Attempt of them, failed ones and repairs included. |
| `criteria` | Of the first Works, those that start from a commit of a repository and are no repair: how many criteria the last report of a Worker Attempt gave (`declared`) and how many it called `met`. A Work without a report is in `worksWithoutReport` only. It is the Workers' own statement, not a Verdict, and moves only with the Works that failed on a criterion, which open no pull request, and with the criteria left to the Check, which are declared and not met. |
| `timeToMerge` | For merged groups, from the first Work's admission to the merge time the git host gives. |
| `failures` | The failed Works by [class](#the-classes-of-failures), with their IDs; those of class `other` by reason too. [A long list is grouped and cut](#the-failures-of-a-long-report). |
| `workers` | Each Worker, by its ref, that made a Worker Attempt in a Work of the period: `attempts`, `byStatus` (`succeeded`, `failed`, `cancelled`, `lost` or `running`), `unavailable` (how many ended out of quota, signed out or as another kind the Worker reported) and `medianDurationMs` over the Attempts that reported a duration. It shows which Accounts carry the work and which fail, and says nothing of the quality of a text. |
| `schedules`, `scheduleDuration` | [The Questions of each Schedule](#the-schedules-of-the-report), and how long all their Works took. |
| `dueTimes` | [What became of the due times](#the-schedules-of-the-report) of each Schedule. |
| `projects` | [The Works and Attempts of each Project](#the-projects-of-the-report). |
| `replays` | One entry for each label, for the Works submitted with `--replay <label>` ([the set](../../.agents/replay/README.md)): `works`, `byStatus`, the IDs of the `failed` ones, `criteria` as above, `checksPassed`, and the `cost` of every Worker Attempt of those Works. A replay is in none of the other figures. |
| `weeks` | [What each Account lost of each week](#the-weeks-of-the-report) at its reset. |

**Cost.** A figure a Runtime did not report is not guessed: `attemptsWithoutUsage` says how many Attempts reported
neither `inputTokens` nor `outputTokens`, and `attemptsWithoutCost` how many reported some figure and no `costUsd`. An Attempt that
reported only its duration, such as one stopped before its CLI told its tokens, is in both, and its duration is in the sum.
A `costUsd` of 0 beside an `attemptsWithoutCost` above 0 is a cost not reported, not a free run. `acceptedOutcomes`, `workflows`, `replays` and the providers of `projects` have these fields.

**Times** have `count`, `medianMs` and `longestMs`, and those of Schedules and Projects also `p95Ms`. The median averages the
middle pair of an even sample; p95 is the nearest rank, the sorted value at position `ceil(0.95 * count)` starting at one. An
empty sample has only `count: 0`.

**What it cannot know.** A Work without a pull request (a prose Work, or a workspace without a destination) is in no group,
because the report does not say whether its result was used. For a `research` result that was marked as handled the Host knows
what became of it: the mark is in `research.list` ([marks](../research/README.md#what-is-here)). A `review` Work and a research
Work that posted to a round are in `works` and in no group, and their cost is not a group's: it is in `workflows`. Operator
acts are in no record yet.

#### The classes of failures

The class is read from the record's steps, Attempts and Verdict, not from the words of a reason, but for a repair inside a Work that no Worker was
asked for: the Host's own words at the start of the reason tell whether none was left (`no-worker`) or the pull request was closed or moved (`other`).

- `criterion-not-met`, `check-failed` and `check-no-verdict`;
- `attempt-lost`: the last Attempt of the failed step was `lost`, also where the first `lost` Attempt of a step ended the Work, which its recorded reason tells;
- `no-worker`: a Worker step is still pending, and not because of the pull request, as below. Accounts were out of quota or signed out, a text was too long, none was capable
  or only the writer of the change under review was, the Work's own branch was already there, or the Host could not carry out the
  move to a Worker: the class does not tell them apart;
- `branch-not-made`: every step succeeded, or a Check with a review after it, and no branch was made for the result, or no candidate produced;
- `other`, with its reason: also of a Work that [reviews its change](../work/README.md#review-and-repairs-inside-a-work) and could not put a
  result on its pull request, or whose repair no Worker was asked for because the pull request was closed or its branch moved.

#### The Schedules of the report

`schedules` has one entry for each Schedule name in the admission keys `schedule/<name>/<firing>` and
`schedule/<name>/<firing>/retry`; other keys and replays are left out.

- `questionsEnded` counts the first Works admitted in the period that succeeded or were cancelled, or failed and have a retry that ended, also
  one admitted outside the period. A failed first Work without a retry has ended too once a first Work of a later Firing of
  the same Schedule exists, inside or outside the period.
- Of those, `firstFailures` counts the failed first Works, and `unanswered` those whose retry failed or never existed.
- `cancelled` counts the first Works admitted in the period that were cancelled, or whose retry was. A Question whose retry was
  cancelled is in `firstFailures` and not in `unanswered`: somebody ended it.
- `pendingQuestions` counts the other first Works: running, or failed with a running retry or none.
  `failedPendingQuestions` counts the failed ones among them, those with a refused retry, a changed Project or a removed
  Schedule included, until a later Firing shows that the Question ended.
- `retries` counts the retry Works admitted in the period, and `running` the running Works.
- `failures` counts the failed Works, retries included, by the classes above. `otherSteps` counts those of the class `other` by
  the ID of the failed step that ended the Work, the one its reason names, or `(no failed step)`: the first in Workflow order,
  leaving out the lanes a pool went on without.
- `duration` is the time from admission to the recorded end, over the Works that ended, first Works and retries each on its own;
  a later publication does not extend it. `scheduleDuration` pools it over all Schedule Works, and is no percentile of
  percentiles. The [Schedule case](../schedule/README.md#the-schedule-case) measures with it.

`dueTimes` has one entry for each Schedule the Host has or had, from its state file and the
[calendar](../schedule/README.md#time-and-state), which is systemd's on Linux only:

- `due`: the due times in the period up to now.
- `unreported`: those with neither a Work nor a record, the first twenty in `unreportedAt`.
- `gaps`: the due times that were missed or skipped, the newest 100 (`gapsOmitted` counts the rest), each with its `kind`,
  `since`, `until`, a `message` and, for an overrun, its `count` and `work`. The record goes back at least 31 days, or as far as
  the last 1,000 gaps reach ([what is recorded](../schedule/README.md#the-record-of-due-times)).
- `unknown` stands in place of the counts when they cannot be told and says why, for example for a period that starts before the
  record. State files that cannot be listed give one unknown entry named `(removed Schedules)`.

#### The Workflows of the report

`workflows` has one entry for each Workflow with Works in the period, by its ID, to read what `research` takes beside
`development`: `workflow`, the ID, all its versions together; `works`, how many; and `attempts`, `durationMs`, `inputTokens`,
`outputTokens` and the fields of **Cost** above, summed over the Worker Attempts of those Works, failed ones and repairs
included. Replays, Checks and the steps the Host does itself are left out, as in `projects`. Website Accounts report no tokens,
so between a Workflow that they carry and one that they do not, only Attempts and Worker time compare: token figures of 0 are
figures not reported.

#### The Projects of the report

`projects` has one entry for each Project with Works in the period, by name, and one with `project: null` for the Works that name none.
`direct` holds the Works submitted directly and `scheduled` those of Schedules, retries included, each with:

- `works`, how many, and `running`, how many have not ended;
- `waiting`, how many of the running have no Attempt running now, of a Worker or of the Check. A Work whose publication is
  pending after its end is in neither;
- `toFirstDispatch`, the time from admission to the first dispatch of a step, over the Works that have one.

`providers` sums the Worker Attempts of both kinds by provider (the part of the Worker's ref before `/`): `attempts`,
`durationMs`, `inputTokens`, `outputTokens` and the fields of **Cost** above; a running Attempt has reported nothing yet.
Checks, and the steps the Host does itself (the providers `citations` and `engineering`), use no Account's quota and are left
out. Website Accounts report no quota or tokens: their token figures of 0 are figures not reported, so only their Attempts and time compare.

#### The weeks of the report

`weeks` has one entry for each Account and each week (the window `seven_day`) that ended in the period and up to now:
`account` (the Worker's ref), `resetsAt` (the last reset time announced for the week), and `percentUsed` and `observedAt` of
the last reading before the reset. `lost` is 100 less `percentUsed`, in points. In its place stands:

- `unknown`, when the last reading is more than 6 hours older than the reset;
- `resetEarlyBy`, when the week was reset early: a reading taken before the old reset time names a new one. The week ends at the
  time that reading counts from, which is the value, and no loss is counted.

How readings are put to weeks:

- Reset times within an hour of each other name one week.
- A later reset time after a reading of 0 percent, taken before the old time passed, is the same week, not started: a provider
  that starts a week at its first use moves the reset until then. The old time gives no entry and no loss.
- A reading can be dated earlier than it was taken ([Quota](../runtime/README.md#accounts)). One dated before its week could
  begin, 7 days before the reset, counts from an hour after that beginning, or from the end of its Attempt, or two minutes after
  its date for one an asked Account gave, where that is sooner. So a reset less than an hour early can be told as one on
  time.
- A reading dated in the first minute after that beginning counts from its date. When the old reset time is within that minute
  too, and the Attempt or the question can have ended after it, the week was reset on time: the announced time moved by seconds.
- While the reset time of the present week is ahead, a reading that names another one, within an hour of a time named before,
  is of a provider that lags behind and is left out: it opens no week again, and the present one is not reset early by it.
  A reset that did go back, as after a change to another login and back, looks the same and is left out too.
- Of readings of one week that count from the same time, the one with the most used is the last.

An Account of which no week is known has one entry, whatever the period, with `account` and `unknown`: its provider gives no
quota reading, none of it is kept, none names the reset of a week, or the kept readings cannot be read.

It cannot tell what one Attempt cost, because several run at once and the operator uses the same Accounts; what was used after
the last reading; a week in which no reading was taken, which is not listed; or a week whose readings are older than the
[90 days they are kept](../work/README.md#quota-readings).

### The unknown pull requests of the report

`pullRequests.unknown` of `work.report` is whole when its entries, each written as JSON without spaces, take together
at most 64 KiB (65,536 bytes of UTF-8). How many entries that is depends on how long their reasons are. A longer list is cut:

- The `reason` of each entry is cut to at most 300 characters, and the first entries that then fit in 64 KiB stay.
- When entries are left out, the `reason` of the last one shown ends with how many:
  `; <number> more pull requests of unknown state are left out of this list`. In code, `<number>` is `recorded` less
  `open`, `merged`, `closed` and the length of `unknown`; it is 0 when none is left out.
- It is no field of its own, because a client that knows an earlier form of the result may refuse a field it does not
  know.

Every count of the report is over all pull requests, those left out too. To see the ones left out, ask for shorter
periods (`since`, `until`), each short enough that its list says nothing is left out.

### The failures of a long report

`failures` of `work.report` is whole under the same bound of 64 KiB: one entry for each class, and in the class `other`
one for each different reason, with every Work ID. A longer list is grouped and cut:

- Works of one class whose reasons differ only in what [`status`](#the-status) takes out (IDs, commits, times, numbers and
  the list of Workers) are one entry, whose reason has the same names in their place, such as `<number>`. An email in a
  reason is `[email]`.
- The classes without a reason come first, then the entries with the most Works.
- An entry names its first 20 Works, and its reason is cut to at most 300 characters. When it has more Works, its `reason`
  ends with `<number> more Works of this entry are left out`, also in a class that otherwise gives no reason.
- The first entries that then fit in 64 KiB stay. When entries are left out, the `reason` of the last one shown ends with how
  many Works they hold: `<number> more failed Works are left out of this list`.

In code, the number of failed Works without their ID in the list is `works.byStatus.failed` less the IDs shown; it is 0 when
none is left out. That count is over all failed Works, and shorter periods show the others. No list of Works but these two is cut.

### The status

`status` is what a Coordinator calls first when the operator asks how System is
doing. Every list in it is `items` and `omitted`, the number left out.

| Part | What it gives | Most items |
| --- | --- | --- |
| `host` | `ready`, the `release` (the commit of a release of the install, else the path the code runs from), [`servingSince`](#since-when), `slots`, `unconfirmed` Attempts, rows `notMounted`, the `sandbox` of each mounted row `claude-code`, `codex` and `checks` (`on` or `off` as the row runs now, whatever the settings file says, and `unknown` where the row runs another plugin than System's), and the `settings` that wait for a restart or were refused. | 10 of each |
| `running` | The running Works, oldest first, each with `waiting`. A Work whose result is still being published is here and says so, as `host.status` counts it. | 30 |
| `ended` | Counts of the Works that ended since `since`, `hours` before now (a parameter: default 24, at most 168), each counted once as `succeeded`, `failed`, `cancelled` or [`notPublished`](#not-published): `submitted` by a Coordinator, and of `schedules` (their key is [`schedule/<name>/<firing>`](../work/README.md#slots-ownership-and-restart), with or without `/retry`). `failures` groups the failed and the not published ones of both by class and reason, the largest group first, each with [`lastAt`](#since-when); `<work>`, `<commit>`, `<artifact>`, `<time>`, `<number>` and `<Workers>` (the list after "no Worker is left for ...:") stand where the reasons of a group differ only in those. `latest` holds the last ones a Coordinator submitted, with the pull request (for a review, the one it read) or the result's Artifact. | 10 groups with 3 Work IDs each; 10 latest |
| `accounts` | The Accounts a Provider limits, those that need attention first: signed out, then resting, over, paused, without a reading or with a login that [ends soon](#ends-soon), then those whose last Attempts failed. `state` and `until` are as in `worker.list`, `used` is the percent of each quota window that has not reset, and [the other fields](#the-accounts) say why. The built-in programs are not listed. | 30, fewer where [the size](#the-size) leaves no room |
| `schedules` | How many there are, and those with a reason or trouble. | 10 |
| `pullRequests` | For each repository a workspace names as its destination, the `open` pull requests with `checks` (`passed`, `failing`, `pending` or `none`), or `unknown` with the reason. Of a check that was run again the last attempt counts, one that has not finished first. Where its workflow ran more than once for the head, each run counts, except a cancelled one that a later one replaced. | 5 repositories; 15 pull requests in all, shared equally |
| `operator` | What waits for the operator: `signedOut` Accounts, those whose login is `endingSoon`, refused `settings`, and `asked`, the text under `## Asked of the operator` up to the next `#` or `##` heading outside a fenced block, in each Project's [`HANDOFF.md`](../../docs/operations/coordinator-notes.md#the-notes) with the time the file changed. Without that heading or file, or when it cannot be read, `unknown` says that the notes do not tell. The notes that ask something stand first, the longest waiting first: since the earliest time their items [say](../../docs/operations/coordinator-notes.md#the-notes), else since the file changed. `unknown` beside `items` says why the directories of notes could not be listed. | 15 Accounts of each; 8 Projects, 1,500 bytes each and 4,500 in all, shared equally |
| `todo` | The work each Project lists in its [`TODO.yml`](../../docs/operations/coordinator-notes.md#the-list-of-the-work): [below](#the-work-list). | 8 Projects; 60 items in all that are not done and 5 done ones of each list, fewer where [the size](#the-size) leaves no room; 30 `unlisted` Works and 15 pull requests |

<a id="the-work-list"></a>**`todo`** has for each Project its `list`, `none: true`
without a file, or `unknown` with the path of what is wrong in it; `unknown` beside
`items` says why the directories of notes could not be listed.

- An item has `id`, `title`, `when`, `state` (`to do`, `in progress`, `waiting`,
  `done` or `unknown`) and `because`, what the state rests on: Work IDs, pull request
  numbers, or the text of `waiting` or `doing`. The
  [states and what belongs to an item](../../docs/operations/coordinator-notes.md#the-list-of-the-work)
  are in the notes' own guide.
- The items `waiting` or `in progress` stand first, with the `unknown` ones that have
  `waiting` set or, without `done`, have `doing` set or a last Work that failed, was cancelled or was
  [not published](#not-published), then those `to do`, then the other
  `unknown` ones, each in the order of the file, then the `done` ones, the last done
  first. So without the git host, items merged long ago, which are then `unknown`, stand
  after those that wait or are known not to be finished.
- The lists take one item each in turn, so they share equally and what one does not
  need goes to the others. They do so first for the items that wait, are in progress or
  are to do, then for the other `unknown` ones, then for the done ones: none of a later
  part is shown while one of an earlier part is left out of any list. `omittedNotDone` says how many of the `omitted` items of a
  list are not done.
  `doneEarlier` counts the ones done more than 7 days ago, which are not shown.
- `released`, on a done item with merged pull requests, says whether the commit the
  Host runs contains all of them: `yes`, `no`, or `unknown` when that cannot be told,
  as for a repository that is not the `origin` of the code the Host runs.
- `unlisted` names the Works that no Schedule submitted, and the open pull requests,
  that belong to no item: the running Works, oldest first, then those that failed, were cancelled or were
  [not published](#not-published) in the last 7 days, the last one first, unless the last
  repair of the same change ended well. Those of a Project whose list is `unknown` are
  left out. Its `unknown` names the repositories whose open pull requests were not
  read, and `atLeast` says that more are open than were read.

- <a id="since-when"></a>**`lastAt`** of a failure group is when its newest Work
  ended; a `not-published` one counts from the failed attempt, as below.
  **`servingSince`** is when the Host's process started, so a restart moves it, also
  one of the same release. A group whose `lastAt` is before it has no failure since
  that start in the period asked for; that does not show that the fault is repaired.
  Both are times of the clock of the Host's machine, `servingSince` as it stood at the
  start: after that clock is set back, a new failure can look older than the start.
  A Host that does not report these leaves them out.
- <a id="not-published"></a>**`notPublished`**: the Work succeeded and its last
  publication attempt failed, a review whose comment was not posted among them. It
  has the status `not-published` with the `reason` in `latest`, the class
  `not-published` in `failures`, and counts from the time of that attempt.
- <a id="the-accounts"></a>**`signIn`** of an Account is the newest that is known of its
  sign-in: `state` and `at`, the time it was seen.
  - `signed-in`: an Attempt succeeded, a quota probe gave a reading, or the website named the
    email of the login when it was [asked](../website/README.md#which-login-an-account-holds).
  - `signed-out`: one of these three was refused as signed out.
  - `replaced`: the Host found another login than the refused one, and neither of the two came since.
    It looks every 10 seconds, at the values that the Worker shows as its secrets, by a digest in
    memory. A login that a command renews by itself is another one too, except in an Attempt that
    finds the Account [blocked](../work/README.md#when-a-provider-blocks-an-account): there the login
    held right after the Attempt is the refused one, or the one it began with when none can be read then.
    Claude Code on the operator's own login shows no values, so it is never `replaced`.

  An Attempt that failed for another reason changes nothing of it, and neither does a website
  that does not answer. An answer of a website or a probe also changes nothing when the opposite was seen
  after its question began: a refusal, for one that says signed in; a login that worked or was replaced, for
  one that says signed out. Without any of the three signs `signIn` is left out. The Host asks each
  website that can say by itself, once after its start and once when it finds that the login was
  replaced; `account.list` asks again. An Account that is added later is first
  asked by `account.list`, or when a login of it was refused and replaced.
- **`signedOutSince`** is the first refusal since the last sign that was none, so it is there only
  while `signIn` is `signed-out`; `operator.signedOut` names the same Accounts. The state
  `signed-out` of `worker.list` is the rest of the Account, which ends by itself, unless the provider
  blocked the Account, and can stand beside a `signIn` that is `signed-in`.
- **A blocked Account** has a `signIn` that is `signed-out`, and is named under `operator.signedOut`, until
  [the block ends](../work/README.md#when-a-provider-blocks-an-account) or the Host finds another login:
  time does not end it, nor does an email that the website names for the blocked login or a success of an
  Attempt that began before the block. After such a success `signedOutSince` is the time of the block.
- **One login or credential, two answers.** Of two Accounts that share a login each is told by its own Attempts
  and questions, so one can be `signed-in` while the other is `signed-out`. An Account whose settings name
  another credential loses what the websites, the probes and the logins showed, so a refusal in the records
  can count again until the new login is seen to work or is replaced.
- **After a restart** the ends of the Attempts are read from the records; what the probes, the
  websites and the logins showed is lost. An Account whose last Attempts were refused is then
  named, since the first of these refusals, until its website says that it is signed in (which ends
  no block), an Attempt or a probe succeeds, or the Host finds another login than the one it held at the first look, or any login when it could read none then.
- <a id="ends-soon"></a>**`endsAt`** in `signIn` is the end date of the access token that the
  ChatGPT website gave with its last answer; no other website is known to tell one. It is absent
  while the Account is signed out, for a token without a date that can be read, until the
  website was asked, and once an Attempt or a probe that began after that date succeeds, which shows that the
  login was renewed. A renewal on another machine is not seen before that. `operator.endingSoon`
  names the Accounts whose `endsAt` is within two days or has passed.
- **`restReason`** is the reason of the failure that began the rest of an Account, or, for a
  `paused` one, which Account of its provider was blocked and why. An Account that is `over` by a
  reading alone has none.
- **`lastSuccessAt`** and **`failures`** are read from the records: the last Attempt that
  succeeded, and the ones that `failed` since then, grouped by their reasons as the failures of `ended` are, each
  with `count` and `lastAt`, the last one first, at most 3. Of a reason the first 300 characters
  count. Attempts that were cancelled or lost with a Host are not counted. `omitted` counts the
  groups left out, all of them where the answer has no room.
- **`quota`** gives, for the reading behind `used`, when it was taken (`observedAt`) and when each
  window resets (`resetsAt`); a window that names no reset is not in `resetsAt`. An Account
  with `cannotAskQuota` has no way to be asked, so only an Attempt can bring a reading; one that
  was asked and gave none has [`noReadingSince`](#no-reading-since).
- **`machine`** is the name of the other machine that the settings give the Account, for a website
  Account its `machine` or, for Muse, `machineName`. Where the settings of a Claude Code Account list
  machines, it is that list, in the order they are tried. Without it the Account runs on the machine
  of the Host, with one exception: a `command` in the settings can be a program that reaches
  another machine, as for a Muse Account without a `machineName`, which the Host cannot see. An
  Attempt of a Claude Code Account can also
  [run on the Host's machine](../runtime/README.md#an-attempt-on-another-machine) although one is named.
- <a id="no-reading-since"></a>**`noReadingSince`** is on a `blind` Account whose quota
  the Host asked for and got neither a reading nor a refusal, such as a signed-out or an
  overloaded answer: the time of the first such question since the last reading, which a
  question or an Attempt can bring. While a reading still counts the Account is not
  `blind`, so one question without an answer shows nothing. An Account that cannot be
  asked never has it. It is only in the memory of the Host: after a restart it counts
  from the next such question. A Host that does not report it leaves it out.
- **The git host** is asked once for each repository shown, at most five, for its newest 101 open pull
  requests, and at the same time for the state of the pull requests that items of
  `todo` have, if any, once for every 100 of them. Each call has 10 seconds. With 101 more may be open:
  `atLeast` then says that `omitted` is a lower bound. A failure leaves every other
  part as it is; an item whose state needs the answer is `unknown`, and `because`
  says why.
- **Texts** are cut, in bytes of UTF-8, of which a Vietnamese letter takes up to
  three: a title at 120, a reason at 200, and at 120 in `latest`, whose group in
  `failures` has the longer one, and in `accounts`, where the name of a machine is cut at 40; `because` at 220, `id` and `when` of an item at 40 (`todo.list`
  gives the `id` whole). Where `because` is cut and ends with what the item waits for, that
  part keeps at least half of the room and the parts before it are cut. An email in one is shown as `[email]`, and a busy
  Account by its name, not its login.
- <a id="the-size"></a>**The size.** These bounds keep the answer, as the command
  line prints it, under 68 KB (`packages/host/tests/status.test.ts`: one test fills the lists with long
  Vietnamese texts, but has 7 of at most 15 Accounts under `operator.signedOut` and none of 15 under
  `operator.endingSoon`; another has 45 Accounts that each have a reading, a machine and long reasons). The Accounts have
  half of the room that the other parts leave, and the items of `todo` the rest, so a very full
  answer shows fewer of both. An Account whose `failures` have no room shows only their number.
- It stores nothing, and asks no Account and no website.

### The whole work list

`todo.list` takes a `project` and gives every item of its `TODO.yml` over its
[pages](#lists-in-pages), for a client that shows each item and goes from it to its
Works; `work.show` then gives the steps. It only reads, so every connection that may
call `status` may call it.

- An item has `id`, `title`, `when`, `state`, `because` and `released` as in
  [`todo` of `status`](#the-work-list), from the same rules, so for the same answers of
  the git host both say the same; the `id` alone is whole here, to be given back. The
  git host is asked for every repository of the pull requests of the page, at most five
  at once, so `todo.list` also answers for one that `status` has no room for.
- `byHand` is `waiting`, `doing` or `done` when the state rests on the words of that
  field of the list, and absent when it follows from Works and pull requests: also for
  `done` where all pull requests are merged anyway, and for `doing` beside something that
  alone makes the item `in progress`.
- `found` is the day on which System found the fault in itself, as the
  [list](../../docs/operations/coordinator-notes.md#the-list-of-the-work) has it; `status` does not give it.
- `doneAt` is on a done item: the latest of its last merge, the day of `done` in the list and, with that day, when its last
  Work failed, was cancelled or was not published. It is a time, or a day alone.
- `works` are the Works that [belong to the item](../../docs/operations/coordinator-notes.md#the-list-of-the-work),
  newest first: `id`, `workflow`, `status`, and `repairs` (the first Work of the change)
  or `reviews` (the Work that is read). A Work whose result is still being published is
  `running`, as in `status`, while `work.show` already says how it ended.
- `pulls` are its pull requests: `repository`, `number` and `state` (`open`, `closed` or
  `merged`), or `unknown` with why it could not be read. `repository` is absent for a
  number in `pulls` of a Project whose destination is none or cannot be read. No Work
  and no pull request of an item is left out.
- Items done more than 7 days ago are left out unless `earlier` is `true`.
  `doneEarlier` counts those left out of this page, so a page can have fewer items
  than `limit`, or none, and still have `next`; the sum over the pages is the count of
  the list. `foundEarlier` counts those of them that have `found`, and is absent for none.
- A Project without the file answers `none: true`, one whose file cannot be used
  `unknown` with the path of what is wrong, both without `items`; a Project the Host
  does not know is `not_found`. An `after` that is no longer an item is `not_found`
  too: list again from the start, as after a change of the order, which can give an
  item twice or not at all.
- Texts are cut and emails taken out as in `status`.
- The git host is asked once for each 100 pull requests of the page in each repository
  they are in, all of a repository at once, for at most 10 seconds each, and not for the open ones; nothing is stored.

### The operations of the work list

`todo.add` and `todo.change` write the [`TODO.yml`](../../docs/operations/coordinator-notes.md#the-list-of-the-work)
of a Project, which stays the one list: the Host keeps no copy, and the fields are
those of the file. They submit, stop and publish no Work.

| | `todo.add` | `todo.change` |
| --- | --- | --- |
| Required | `project`, `id`, `title`, `when` | `project`, `id` |
| Optional | `works`, `pulls`, `waiting`, `doing`, `more`, `found`, `note` | the same, `title`, `when` and `done` |
| `before` or `after` another item's `id` | Its place. Without one, after the last item with the same `when`, else at the end. | Moves it. |
| `remove: true` | | Deletes the item; it goes with no other field. |

- An empty value (an empty text or list, `false` for `more`) removes an optional
  field. `works` and `pulls` are given whole. The `id` never changes.
- The answer has the `path` of the file and the `item` with its `state` and `because`,
  derived as `status` does; `removed: true` with an item as it was. Its texts are whole,
  with `[email]` for each email, which the file keeps. The git host is
  asked, after the file is written, only for an item with pull requests.
- A refusal starts with the parameter or the file and says what is wrong in it: an
  unknown Project, a missing or unreadable file, a list that does not fit its form, an
  `id` that is repeated or unknown, a field that does not fit. A `state` is no field. A
  symbolic link on the way from the Host home to the file is refused too.
- Sent again after a lost answer, a `todo.add` that was carried out is `refused` for
  its `id`, and a removal is `not_found`: nothing is done twice.

## What is here

| File | What it is |
| --- | --- |
| `src/index.ts` | The schemas, the `operations` table, `perform(handlers, name, params, signal?)`, which validates the parameters before the handler runs and the result after, and what both routes and their callers share: `errorLine` and `everyWork`. It names no transport. |
| `src/evidence.ts` | The one reader of the fixed last line of a [review](../work/README.md#review) and of the short part above it, for the Host, the `evolution` row and the [`gate`](../gate/README.md), exported as `@system/api/evidence`. |
| `src/questions.ts` | The reader of a directory of [Questions](../schedule/README.md#settings-and-questions), for the Schedule and the `reports` command, exported as `@system/api/questions`. It is here because both may import this package; the caller gives the YAML parser. |
| `src/socket.ts` | The local transport: JSON-RPC 2.0 over a Unix socket, `host.sock` in the Host home, one JSON object per line. The socket has mode 600 from the moment it exists, whatever the umask and the mode of the home, so another user cannot open it (root can). A request line over 1 MiB is refused as `invalid_params` and ends the connection: neither it nor what follows it runs. A request made for [another machine](#a-session-on-another-machine) has its name in the field `machine`; one that is no text is refused. A handler’s abort signal ends when its connection closes or the server stops. An error that cannot be sent as a reply is written to the Host's stderr and closes that connection. `serve` is the Host's side; `call` (typed) and `request` are the client's. |

In code an error is an `ApiError` with one of the [codes](#errors); the transport
raises `not_connected` and `not_answering`.

To add an operation, add its row to the table and its handler to
[`packages/host/src/handlers.ts`](../host/src/handlers.ts). Both routes then
offer it; `packages/mcp/tests/mcp.test.ts` and `packages/cli/tests/cli.test.ts` fail
if one does not, and `packages/cli/tests/sync.test.ts` compares the answers and
errors of the two.

## Tests

`node --test packages/api/tests/api.test.ts` runs the contract over a real socket
in a temporary directory.
