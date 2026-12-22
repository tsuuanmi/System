# schedule

The `schedule` row fires the Schedules in the Host's settings through the Work
service's admission. It depends on `work` and provides `ctx.schedule`; the Profile
default is `schedules: []`. The Host starts it after the other rows have mounted
and stops it before stopping Work. Its `validate(config)` method checks settings
with the same validation used when mounting the row, before the Host stops it
for an edit. It adds no client operation, Work event,
Workflow, planner, queue or ledger
([ADR-0003](../../docs/decisions/ADR-0003-host-and-caller.md#bounded-schedules-and-reflection)).

## Settings and Questions

Each Schedule names one Topic and one Project. Its fields are `name`, `project`,
`workflow`, `at`, optional `tier` and optional `round`. Unknown fields, duplicate
names and missing required fields refuse the row with the Schedule named. Names
are 1 to 40 lowercase letters or digits with single hyphens; `round` is a positive
whole number. Project names and Workflows must fit the Host's admission.

The Questions are the `.yml` Task files in
`<Host home>/projects/<project>/schedules/<name>/`. At each Firing they are listed
in filename order: ask the first name after the last admitted Question, wrapping
after the last. Files are read afresh, so changing or adding one needs no restart.
The Task must be a YAML map. A Schedule's `round` is written into its Task as digits;
a file that holds `round` beside the Schedule's is refused for that Firing.
Without a Schedule round, the Task's own round passes through.

The running Host reads `cordis.patch.yml` every half second and applies changes
only to the `schedule` row's config: cadence changes, additions and removals need
no restart or command and do not interrupt a running Work. A removed Schedule's
state file stays in place, with the end of its cadence written into it. Other rows, and changes to a row's identity or lifecycle
settings, wait for a restart. `host.status.settings.pendingRestart` names those
rows; `settings.reason` names a refused edit. Invalid YAML or an invalid Schedule
config leaves the active Schedules running; fixing the file clears the reason.
If reconciliation fails, the Host restores the active config and restarts its
Schedules, including when the same service remains mounted.

See [Schedule as a Coordinator](../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator)
for a settings example, a hand trial and recovery for each reason.

## Time and state

Only `systemd-analyze calendar <at>` determines the next elapse, in the machine's
time zone. The command runs with English output, `SYSTEMD_LOG_COLOR=0`, a
10-second limit and bounded output. `parseCalendar` reads its UTC time, including systemd 245's separate
`(in UTC)` line. System does no calendar arithmetic and creates no units.

`<Host home>/schedules/<name>.json` is written whole and renamed into place. It
holds `next` (the firing number, from zero), `at` (the expression used for
`nextAt`), `nextAt` (UTC), `lastQuestion` (a
filename), `last` (the Work, firing, filename, full request and retry flag),
`pending` while admission has no receipt, and `reason` for calendar, Question or
admission errors. It also holds `trouble`, `skipped` (the first skipped due time
and consecutive count) and `settledFiring` (the last Firing whose final outcome
was counted). A missed Firing still pending holds its due time as `missedAt`, so an
uncertain receipt cannot lose that evidence, and every first request holds its due time as `due`. Missing fields are read as no
history; unknown fields are retained when writing state.
A pending request is written before submission under
`schedule/<name>/<firing>`. A matching receipt advances the position; a refused
admission clears pending and leaves the position, so the next Firing rereads the
Question. An uncertain receipt keeps the request and key for resubmission while
the Schedule names the same Project. After its `project` changes, nothing more is
sent to the old one, a retry included: a pending request that already admitted a
Work takes that Work as its receipt, and one that did not is dropped with a
`reason`, so the next Firing asks in the new Project.

The row checks time and Work outcomes every second. It asks systemd at first
start and after a due time, rather than on each check. A new Schedule waits for
its first time. A stored time in the past fires once at startup, however many
times were missed, then asks systemd for its next time. A changed `at` takes
effect live: the stored time is discarded without a Firing for the earlier
expression, and systemd supplies the new time. A stored time without an expression
is discarded too. The position, last Work and pending request stay when `at` changes. A due Firing is skipped
while the last Work, a retry included, runs; nothing is queued.

A failed Work's pinned request is submitted once more without waiting for the
next calendar time, under `schedule/<name>/<firing>/retry`. Failure while the Host
was down is handled at startup. A failed retry causes no further submission; the
next Firing asks the next Question. A refused retry admission is not tried again;
an uncertain retry receipt keeps its pending request and idempotency key.

Trouble is local to a Schedule. `host.status.schedules` gives each `name`,
`nextAt` when known, `last` (`work`, `status`, `retry`) when admitted, and `reason`
when present. Its optional `trouble` list is absent when empty. Each item has
`kind`, `since` (UTC), `message` (one line), `work` when applicable and `count`
for overruns and failing Questions. These observations survive a restart:

| Kind | When it appears and ends | What to do |
| --- | --- | --- |
| `overrun` | Two or more consecutive due times skipped while the last Work runs. `since` is the first skipped due time; `count` counts skips and `work` names that Work. One skip is not trouble. The next admitted Firing clears it. | Inspect the running Work; reduce its scope or give the Schedule more time between Firings. |
| `missed` | A Firing whose due time passed before the row started serving, made more than one minute late. A Firing delayed while the row serves, as behind an uncertain admission, is not missed. `since` is the due time and `work` is the admitted Work. Missed times are never counted. The next Firing made on time clears it when admitted; a retry does not clear it. | Check Host availability and service logs; keep it serving at due times. |
| `failing` | A Question's Work and its one retry failed, or the retry was refused. `since` is when the streak was first observed; `count` counts consecutive Questions ending so, and `work` names the latest failed Work. A running retry adds no failure; a successful retry is never counted, nor is a failure in a Project the Schedule no longer names. Any Question's Work succeeding, including a retry, clears it. | Inspect the named Work and any admission reason; correct the Question or its Project, Workflow or Worker setup. |

### The record of due times

Trouble shows what is wrong now and clears. The state file also keeps what became
of the due times that made no Firing on time, so a period can be judged afterwards:

- `gaps`: each has a `kind`, `since` and `until` (UTC) and covers every due time from
  `since` through `until`; both are the same for a single due time.
- `cadences`: each expression the Schedule ran under, from when it was adopted `since`
  `until` it was replaced or the Schedule removed.
- `dueFrom`: the first due time not settled yet.
- `recordedSince`: set when what came before it cannot be told.
- `seal`: a digest of the fields that are not the record. It no longer fits when a release
  that keeps no record wrote the file last.

| Kind | The due times it covers |
| --- | --- |
| `missed` | Passed while no Host served the Schedule. The one late Firing made for them is inside the span. |
| `overrun` | Skipped while `work` ran; `count` says how many. Skips behind one Work are one gap. One skip is recorded, though it is not trouble. |
| `refused` | Admitted no Work: the Question could not be read or admission refused it. |
| `uncertain` | The admission gave no receipt at once. The request is sent again, so a Work may exist. |
| `calendar` | Passed while systemd could not be asked. |
| `delayed` | Passed while the row served and an earlier turn was not finished, as during a long admission or behind an uncertain one. |
| `idle` | Passed while the row served and no turn of the Schedule ran for a minute or more: the machine slept, the Host's process stood still or the clock was set forward. |
| `dropped` | Were due under a cadence that was changed, or in a Schedule that was removed, before they were asked. |

A span is recorded when systemd next gives a time a minute or more after the last
settled due time. A span with several reasons is one gap for each, in order; a part of
less than a minute joins its neighbour. A cadence of less than a minute can lose a due time without a
record, and it is then counted as unreported.

When a gap is added, those that ended more than 31 days before are dropped, and the oldest
beyond 1,000; `recordedSince` moves past them. Until the next gap comes, older ones stay. The
record of a Schedule whose state file has no `cadences`, or a `seal` that does not fit, starts
when this Host first reads it. So does one whose file is lost while its first Work
exists. A release without the record reads the file, ignores these fields and
keeps them.

`history({ since, until })` gives `dueTimes` of
[`work.report`](../../docs/operations/work-and-clients.md#read-the-report), one entry
for each state file, a removed Schedule's included. For each cadence in the period it
asks `systemd-analyze calendar` with `--base-time` and `--iterations` for the due
times, and counts those with neither a first Work admitted from that due time to
the next nor a gap. The newest 100 gaps are shown and `gapsOmitted` counts the rest.
Due times before a Schedule existed, after its removal or under another cadence are
not counted. A Schedule added again under its name starts a new cadence: its stored time
still fires once when it is past, but the time without the Schedule is in no gap. It gives `unknown` with the reason, never 0, when the period starts at or
before `recordedSince`, the state file or the calendar cannot be read, a due time has
waited a minute or more to be settled, or the period holds more than 100,000 due times.
When the `schedules` directory cannot be listed, one entry named `(removed Schedules)` is
unknown with the reason, and the rest of the report stands.

### Waits

A failed calendar lookup or an admission without a certain receipt
is tried again no sooner than a minute later, by the row's clock. These waits are
kept in memory, so a restart tries at once. Unchanged state is not rewritten.
A failed Work is retried at once and other Schedules still fire when due. Question
and refused admission errors are tried at the next Firing. A successful calendar lookup clears a calendar
reason; successful admission clears a Question or admission reason. To start over,
use a new name: an existing name's firing keys still find its Works.

## The Schedule case

[`cases/schedules.yml`](../../cases/schedules.yml) declares the seven limits and
its commands. Each command installs the dependencies, with the install's output
on stderr, so it runs in a fresh checkout. From the repository root, after the
install, run `node packages/schedule/bin/measure.ts` with `SYSTEM_HOME`
pointing at the serving Host and `SYSTEM_SINCE` and `SYSTEM_UNTIL` holding
ordered ISO times. Its last stdout line is one JSON object: each limit has
`value` and `source`, or `unknown` and a reason. It uses `work.report`
through the client contract, and for `growth` the sizes and times of the files in
`SYSTEM_HOME`, so it runs on the Host's machine as its user. It changes nothing on
that Host, never opens the database and creates no measurement storage.

| Limit | Measurement |
| --- | --- |
| `unanswered` | Percent of ended Questions whose first Work failed and whose retry failed or never existed; at most 2. |
| `first-failure` | Percent of ended Questions whose first Work failed, including a successful retry; at most 5. |
| `unreported` | Due times of the window with neither a Work nor a [record](#the-record-of-due-times), summed over the Schedules; at most 0. A recorded miss is not in it: read `gaps` for those. Unknown when one Schedule cannot tell, or when nothing was due. |
| `duration-p95` | Pooled nearest-rank p95 of Schedule Work admission-to-terminal duration, in minutes; at most 30. Running Works are excluded. |
| `growth` | Sizes of the files in the Host home that were made or changed in the window, in GB (10^9 bytes) per day of it; at most 1. See [what it counts](#growth). |
| `recovery` | Seconds from an unexpected Host kill until ready; at most 60. The faults command returns unknown until the fault exercise exists. |
| `lost-or-twice` | Schedule Works lost or run twice after that kill; at most 0. The faults command returns unknown until the fault exercise exists. |

The window is an admission cohort, not a historical snapshot: a later call may
observe a retry settling a Question. The
[report](../../docs/operations/work-and-clients.md#read-the-report) defines
cohort and pending counts. With no ended Questions the two percentages are
unknown, and without ended Schedule Works duration is unknown. The source of
each percentage, or its reason, states how many Questions ended, how many are
still pending in the window and how many of those have a failed first Work.
A pending Question is in neither percentage. A failed first Work without a retry
counts as ended, failed first and unanswered once a first Work of a later Firing
of the same Schedule exists, even outside the window; until then it stays pending.
This includes a retry refused admission, a changed Project or a removed Schedule.
The duration source states how many ended Works it covers and how many Schedule
Works still run. With no Host answering every measurement but `growth` is unknown.
Ordinary Works and replays enter none of these figures, `growth` excepted. `node packages/schedule/bin/faults.ts` is the case's
placeholder; it performs no fault and returns unknown for both fault limits.

### Growth

`growth` needs no record: a file made, linked or written since the window began has a
status-change time in or after it, and any other file has not grown. The home can still
have grown by such a file: moving a directory into it changes no time of the files inside. It
counts the whole size of each such file, except one made after the window ended, once
for each inode, without following links. A release installed in the window is growth.

- **Too much:** the store, a log or any file made before the window and changed since
  counts whole, not by what was added. Its `source` gives those bytes apart, which is
  the most this adds. What was deleted in the window is not subtracted.
- **Too little:** files deleted after the window ended, files made before the window in a
  directory that was moved into the home from elsewhere, directories and the
  rounding of files to disk blocks are not counted. Measure soon after the window ends.

A value clearly within the limit therefore holds when the window has just ended and no such directory was moved in. For one above
it, compare the two parts in the `source` first. A window that ends in the future is
measured up to now; a home that cannot be read or holds no files is unknown.

## Tests

`node --test packages/schedule/tests/schedule.test.ts` controls the clock and
calendar command at the row's seam, uses real Question and state files, and boots
one real Profile in a temporary home with a stand-in calendar command and Worker
CLI. That Host carries a Firing to a successful Work of its named Project while
serving another Schedule's reason. Its settings fixture injects a pre-apply
reconcile failure, observes that invalid edits stop and reconcile nothing, and
holds an admission receipt across a cadence edit to check the Work and position.

`tests/measure.test.ts` checks the case, the absent-Host output, `growth` on a home with
known files and `unreported` against a stand-in for the Host's answer. The real Host
measurement is exercised in `packages/host/tests/work.test.ts` alongside prose Works.
