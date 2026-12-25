# schedule

The `schedule` row fires the Schedules in the Host's settings through the Work
service's admission. It depends on `work` and provides `ctx.schedule`; the Profile
default is `schedules: []`. The Host starts it after the other rows have mounted
and stops it before stopping Work. The package exports `validateSchedules(config)`,
the validation that mounting the row uses: the Host calls it on an edit before it
stops the row, and on a row that waits for a restart, and the
[dashboard](../ui/README.md#ask-and-rest-questions-on-the-page) takes it from `schedule/declaration`. An empty config
(`config: null`) is a row without Schedules. The row adds no client operation, Work event,
Workflow, planner, queue or ledger
([ADR-0003](../../docs/decisions/ADR-0003-host-and-caller.md#bounded-schedules-and-reflection)).

## Settings and Questions

Each Schedule asks the Questions of one Topic or several, for one Project. Its fields are `name`, `project`,
`workflow`, `at`, and optional `tier`, `round` and `reports`. Unknown fields, duplicate
names and missing required fields refuse the row with the Schedule named. Names
are 1 to 40 lowercase letters or digits with single hyphens; `round` is a positive
whole number, and `reports` is the number of reports each Work of a `research` Schedule asks for, with the
limits of [`work.submit`](../work/README.md#investigate-and-research). Project names and Workflows must fit the Host's admission.

The Questions are in `<Host home>/projects/<project>/schedules/<name>/`.
**An entry of that directory is a Question when its name ends in `.yml` and it is a file, or a link to one, that holds
a YAML map with a `title` that is text and not blank.** The rest of the name does not matter: a plain name and one that
starts with a dot count. Any other `.yml` entry, a directory among them, is refused with its reason; an entry
without that ending is ignored. The rule is one function, [`questionEntries`](../api/src/questions.ts), which the
[`reports`](../reports/README.md#questions) command uses too. What else the Task needs is its Workflow's, checked at admission.

At each Firing all the files are read afresh, in filename order, so changing or adding one needs no restart. The Schedule
asks the first Question after the last admitted one, wrapping after the last, and passes over a refused
entry. The `reason` names each refused entry by its path and why, at most ten and then the number of the others, until a
later Firing reads the directory again. When no Question is left, the due time admits nothing and is recorded as `refused`.

A Schedule's `round` is written into its Task as digits; this Schedule also refuses
a file that holds `round` beside its own. Without a Schedule round, the Task's own round passes through.
A Question or state file that does not parse is refused by its path, the kind of the fault and, where the
parser names a place, its line and column. The parser's own message quotes the file, and every client reads the reason.
A state file that parses is refused in the same way when it has no usable `next`, when a field this Schedule reads has
a wrong type, a time that does not parse included, or when an entry lacks a field it needs; the reason names the path and,
for another field than `next`, the field. An entry of `cadences` needs `at` and `since`, one of `gaps` `kind`, `since` and
`until`, one of `trouble` `kind`, `since` and `message`, `skipped` `since` and `count`, `lookup` `at`, `zone` and `nextAt`, `replaced` those three and `since`, `pending` `firing`, `file` and
`request`, and `last` those three and `work`. Every other field may be absent; a kept request without `retry` is no retry.
Of a kept request only `project` is checked here; admission checks the rest when it is sent.
A refused state file fires nothing for its own Schedule, holds back no other, and stays as it is.

The running Host applies changes to the `schedule` row's config from
`cordis.patch.yml`: changes of cadence or of `reports`, additions and removals need
no restart or command and do not interrupt a running Work. A removed Schedule's
state file stays in place, with the end of its cadence written into it. The [host package](../host/README.md#edits-while-the-host-serves)
says which other edits apply live; `host.status.settings.reason` names a refused edit. Invalid YAML or an invalid Schedule
config leaves the active Schedules running; fixing the file clears the reason.
If reconciliation fails, the Host restores the active config and restarts its
Schedules, including when the same service remains mounted.

See [Schedule as a Coordinator](../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator)
for a settings example, a hand trial and what to do for each trouble and reason.

## Time and state

`at` is read in the machine's time zone. On Linux only `systemd-analyze calendar <at>`
determines the next elapse, and System does no calendar arithmetic there. The command runs
with English output, `SYSTEMD_LOG_COLOR=0`, a 10-second limit and bounded output.
`parseCalendar` reads its UTC time, and `parseTimes` reads each later time under either word
systemd gives it, `Iter. #2:` or, from 253, `Iteration #2:`. Where the output has `(in UTC)` lines,
only those are read; without them, as in a zone that is UTC, the times ending in `UTC` or `GMT` are.
System creates no units.

On macOS, which has no systemd, the row computes the times itself
([`calendar.ts`](src/calendar.ts)) and answers in the words of `systemd-analyze`. The zone rules there
are those of Node's own data. Each calculation reads the machine's time zone again. It reads only
`[weekdays] year-month-day hour:minute:second`:

- each of the six fields is `*`, or a list with commas of numbers, ranges `a..b` and steps `a/n`;
- the weekdays, when given, are a list of names and ranges such as `Mon..Fri`.

Any other form, a shorthand such as `daily` or a time zone included, is the Schedule's `reason`,
which names the expression and what is not supported or is invalid. For what it reads it gives the
times of systemd 255, and at daylight saving changes those of systemd 245, these included:

- a step or a listed day ends with its field, so `0/5` in the hours gives 20:00 and then 00:00, and
  `2,31` in the days gives 2 March after 2 February. This holds at the end of a month or a year too,
  where releases of systemd up to 262 can still leave out the first value;
- a time the clock jumps to and finds skipped by daylight saving is read as the one after the change,
  and the search goes on from there, so `2:30:00` has no time on that day;
- a repeated time is taken once, the first unless the search begins after the clock was set back.

Another release of systemd can differ at these changes.

`<Host home>/schedules/<name>.json` is written whole and renamed into place. It
holds `next` (the firing number, from zero), `at` (the expression used for
`nextAt`), `nextAt` (UTC), `lookup` ([when and in which zone](#when-the-clock-or-the-zone-changes) `nextAt` was
asked for), `lastQuestion` (a
filename), `last` (the Work, firing, filename, full request and retry flag),
`pending` while admission has no receipt, and `reason` for calendar, Question or
admission errors. `reasons` holds its two parts: `firing`, why no Firing was admitted, and
`calendar`, why the next time is not known. When a release that keeps no `reasons` changed `reason`,
the text is read as the calendar's if there is no `nextAt`, and as the Firing's otherwise. `refusedFiles` is what the
last Firing refused while it asked another Question; clients read it as part of `reason`. The file also holds `trouble`, `skipped` (the first skipped due time
and consecutive count) and `settledFiring` (the last Firing whose final outcome
was counted). A missed Firing still pending holds its due time as `missedAt`, so an
uncertain receipt cannot lose that evidence, and every first request holds its due time as `due`,
unless that time is from before the Schedule was added again. A field the file does not have is read as no
history; unknown fields are retained when writing state.
A pending request is written before submission under
`schedule/<name>/<firing>`. A matching receipt advances the position; a refused
admission clears pending and leaves the position, so the next Firing rereads the
Question. The write that keeps the answer, whatever it is, also takes `nextAt` away. So a request that a kill
of the Host left without an answer is sent again for the same due time, and that time is not
handled a second time. An uncertain receipt keeps the request and key for resubmission while
the Schedule names the same Project. After its `project` changes, nothing more is
sent to the old one, a retry included: a pending request that already admitted a
Work takes that Work as its receipt, and one that did not is dropped with a
`reason`, so the next Firing asks in the new Project.

While the state cannot be written, the Schedule submits nothing: each turn first writes what an earlier one
could not, and ends there if that fails. The fault is in `reason` until a write succeeds. A receipt that
could not be written is kept in memory. If the Host ends first, the request on disk is sent again
under its key and finds the same Work.

The row checks time and Work outcomes every second. It asks for the next time at first
start, after a due time and [when the clock or the zone changed](#when-the-clock-or-the-zone-changes), rather than on each check. A new Schedule waits for
its first time. A stored time in the past fires once at startup, however many
times were missed, then asks for its next time. A changed `at` takes
effect live: the stored time is discarded without a Firing for the earlier
expression, and the new time is asked for. A stored time without an expression
is discarded too. The position, last Work and pending request stay when `at` changes. A due Firing is skipped
while the last Work, a retry included, runs; nothing is queued.

A failed Work's pinned request is submitted once more without waiting for the
next calendar time, under `schedule/<name>/<firing>/retry`. Failure while the Host
was down is handled at startup. A failed retry causes no further submission; the
next Firing asks the next Question. A refused retry admission is not tried again;
an uncertain retry receipt keeps its pending request and idempotency key.

### When the clock or the zone changes

`lookup` holds the clock's time (`at`) and the `zone` in which the calendar was asked, and the `nextAt` it gave. After
a step of the clock `at` can be the earlier time the calendar was asked from. The zone is the one `TZ` names where the Host has it, else a digest of `/etc/localtime` or of the file `TZ` names, so new rules for
the same zone count as a change too.
Each turn compares them with the machine, also the first one after a restart, before a due time fires:

- **The clock reads a minute or more before the lookup.** It ran ahead and was corrected, or it is behind now, and nothing
  tells which. The calendar is asked again from now, and the replaced lookup is kept as `replaced` until a due time is
  handled or the clock reads that lookup's time again. After a step back of less than a minute the stored time stays.
- **The zone is another one**: the calendar is asked again, and the old zone's time does not fire. While the calendar
  gives no answer nothing fires, and the `reason` says why, until it answers or the zone is the old one again. A time that
  had already passed in the new zone when the change was seen is recorded as `dropped`. Only when the old zone's time has
  passed too, as when the Host was down over both, does the first time of the new zone since the lookup fire late, once;
  when that one is still ahead, nothing fires late. The old zone's time that passed is in a gap either way.

`handled` holds the due times that fired, were refused or were skipped, the 100 newest by due time. After a step of the clock:

- **A due time that was never handled fires once**, late when the Host was down over it. One late Firing stands for all
  that passed, as after any time without a Host. This holds whatever the clock reads by then.
- **One that was handled is passed over** when the clock reaches it again, without a new gap. While the next time is such a
  one, `nextAt` shows it, and the `reason` says that the clock was set back and through which time those that were
  handled do not fire again. After a clock that ran a day ahead this can last a day.

What the row cannot tell apart from a right clock:

- **Not fired:** a time that was handled while the clock ran ahead, when the right clock reaches it. So is a time that
  passed before the first turn after the correction, as when the clock was corrected while the Host was down. And when the
  Schedule was declared, or its `at` edited, while the clock ran ahead, and fired on that clock too, a time from before that
  wrong start does not fire late once the Host was down until the clock reads the replaced lookup's time.
- **Fired late though it is from before the Schedule:** when the clock was behind for a while after the Schedule was
  declared or `at` edited, and nothing fired since, the first time that clock would have reached.
- **Fired again:** a time that is not among the 100, or that a release without the list handled, when a clock that was set
  back reaches or passes it. After a clock that ran far ahead filled the list, that is each time before those.

A `lookup` for another `nextAt` than the stored one says nothing of it. A release that does not know these fields leaves
such a one: it reads the file, keeps them and moves only `nextAt`. That time, and one in a file without `lookup`, is kept until
it is due, whatever the clock and the zone do.

### When the state file is lost

A Schedule without a state file whose Works exist goes on under the first firing number that has no Work, so its next due
time admits a new one. It waits for that time as a new Schedule does and begins with the first Question. While the last
Work runs, a retry included, due Firings are skipped as ever. Its request is not known any more, so it is not
asked again when it fails and counts for no `failing` trouble; `last` in the file then has an empty `file` and `request`.

### Trouble

Trouble is local to a Schedule. `host.status.schedules` gives each `name`,
`nextAt` when known, `last` (`work`, `status`, `retry`) when admitted, and `reason`
when present. Its optional `trouble` list is absent when empty. Each item has
`kind`, `since` (UTC), `message` (one line), `work` when applicable and `count`
for overruns and failing Questions. These observations survive a restart:

| Kind | When it appears and ends |
| --- | --- |
| `overrun` | Two or more consecutive due times skipped while the last Work runs. `since` is the first skipped due time; `count` counts skips and `work` names that Work. One skip is not trouble. The next admitted Firing clears it. |
| `missed` | A Firing whose due time passed before the Host started serving, made more than one minute late. A Firing delayed while the Host serves, as behind an uncertain admission, is not missed, also when an edit of the settings makes the row anew meanwhile. A request pending since before the start counts from when it is sent again, even if its Work was admitted before the Host ended. `since` is the due time and `work` is the admitted Work. Missed times are never counted. The next Firing made on time clears it when admitted; a retry does not clear it. |
| `failing` | A Question's Work and its one retry failed, or the retry was refused. `since` is when the streak was first observed; `count` counts consecutive Questions ending so, and `work` names the latest failed Work. A running retry adds no failure; a successful retry is never counted, nor is a failure in a Project the Schedule no longer names. Any Question's Work succeeding, including a retry, clears it. |

### The record of due times

Trouble shows what is wrong now and clears. The state file also keeps what became
of the due times that made no Firing on time, so a period can be judged afterwards:

- `gaps`: each has a `kind`, `since` and `until` (UTC) and covers every due time from
  `since` through `until`; both are the same for a single due time.
- `cadences`: each expression the Schedule ran under, from when it was adopted `since`
  `until` it was replaced or the Schedule removed. An expression for which the calendar never gave a
  time, as a mistyped one, is taken out when it ends. Its `dropped` gap shows the time it stood, and no due
  times are counted for that time.
- `dueFrom`: the first due time not settled yet, and while the next time is not known the last one reached.
- `recordedSince`: set when what came before it cannot be told.
- `seal`: a digest of the fields that are not the record. It no longer fits when a release
  that keeps no record wrote the file last.

| Kind | The due times it covers |
| --- | --- |
| `missed` | Passed while no Host served the Schedule. The one late Firing made for them is inside the span. |
| `overrun` | Skipped while `work` ran; `count` says how many. Skips behind one Work under one cadence are one gap. One skip is recorded, though it is not trouble. |
| `refused` | Admitted no Work: the Question could not be read or admission refused it. |
| `uncertain` | The admission gave no receipt at once. The request is sent again, so a Work may exist. So is a due time whose admission a kill of the Host cut off, when the cadence was changed or the Schedule removed before the request was sent again. |
| `calendar` | Passed while the calendar could not be read. |
| `delayed` | Passed while the Host served and an earlier turn was not finished, as during a long admission or behind an uncertain one, or while the state could not be written. |
| `idle` | Passed while the Host served and no turn of the Schedule ran for a minute or more: the machine slept, the Host's process stood still or the clock was set forward. |
| `dropped` | Were due under a cadence that was changed, or in a Schedule that was removed, before they were asked, or had passed in a new time zone before its change was seen. A due time with a Work, or with a request that may have made one, is not among them, also while the next time is not known. |

A span is recorded when the calendar next gives a time a minute or more after the last
settled due time. A span with several reasons is one gap for each, in order; a part of
less than a minute joins its neighbour. An edit of the settings makes the row anew, and what it saw of such a wait is
kept for a Schedule whose `at` stays. A cadence of less than a minute can lose a due time without a
record, and it is then counted as unreported.

When a gap is added, those that ended more than 31 days before are dropped, and the oldest
beyond 1,000; `recordedSince` moves past them. Until the next gap comes, older ones stay. The
record of a Schedule whose state file has no `cadences`, or a `seal` that does not fit, starts
when this Host first reads it. So does one whose file is lost while its first Work
exists. A release without the record reads the file, ignores these fields and
keeps them.

`history({ since, until })` gives `dueTimes` of
[`work.report`](../api/README.md#the-schedules-of-the-report), one entry
for each state file, a removed Schedule's included. For each cadence in the period it
asks for the due times from a given time (on Linux `systemd-analyze calendar` with
`--base-time` and `--iterations`), and counts those with neither a first Work admitted from that due time to
the next nor a gap. The newest 100 gaps are shown and `gapsOmitted` counts the rest.
Due times before a Schedule existed, after its removal or under another cadence are
not counted. A Schedule added again under its name starts a new cadence: its stored time
still fires once when it is past, but the time without the Schedule is in no gap. It gives `unknown` with the reason, never 0, when the period starts at or
before `recordedSince`, the state file or the calendar cannot be read, the file of a removed Schedule has no
usable record and could not be written, a due time has
waited a minute or more to be settled, or the period holds more than 100,000 due times.
When the `schedules` directory cannot be listed, one entry named `(removed Schedules)` is
unknown with the reason, and the rest of the report stands.

### Waits

A failed calendar lookup or an admission without a certain receipt
is tried again no sooner than a minute later, by a clock that only goes forward, so setting the machine's
clock does not change them. These waits are
kept in memory, so a restart tries at once. Unchanged state is not rewritten.
A failed Work is retried at once and other Schedules still fire when due. Question
and refused admission errors are tried at the next Firing. A successful calendar lookup clears only a calendar
reason. A Question or admission reason stands until an admission succeeds, so also after an edit of `at` and
after the Question file is corrected. To start over,
use a new name: an existing name goes on after [the Works it has](#when-the-state-file-is-lost).

## The Schedule case

[`cases/schedules.yml`](cases/schedules.yml) declares the seven limits and
its commands. A Task of [`engineering`](../work/README.md#engineering) names it by its path,
`packages/schedule/cases/schedules.yml`. Each command installs the dependencies, with the install's output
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
| `growth` | Sizes of the files in the Host home that were made or changed in the window, in GB (10^9 bytes) per day of it; at most 5. See [what it counts](#growth). |
| `recovery` | The longest time, in seconds, from a SIGKILL of the Host until `host.status` answers ready; at most 60. |
| `lost-or-twice` | Firings lost or carried out twice over the three faults below; at most 0. |

The window is an admission cohort, not a historical snapshot: a later call may
observe a retry settling a Question. The
[report](../api/README.md#the-schedules-of-the-report) defines
cohort and pending counts. With no ended Questions the two percentages are
unknown, and without ended Schedule Works duration is unknown. The source of
each percentage, or its reason, states how many Questions ended, how many are
still pending in the window and how many of those have a failed first Work.
The source of a value also says why: for each Schedule with a failed Work in the
window, its `unanswered` or `firstFailures` of the Questions that ended, and the failed
Works of those Schedules, retries included, counted by the
[report's classes](../api/README.md#the-classes-of-failures).
Those of the class `other` are counted again by the step that ended them.
It names no Work, so it stays one short line however many failed; `work.report` lists their IDs.
A Host that does not report the classes or those steps is said so in the source.
A pending Question is in neither percentage. A failed first Work without a retry
counts as ended, failed first and unanswered once a first Work of a later Firing
of the same Schedule exists, even outside the window; until then it stays pending.
This includes a retry refused admission, a changed Project or a removed Schedule.
The duration source states how many ended Works it covers and how many Schedule
Works still run. With no Host answering every measurement but `growth` is unknown.
Ordinary Works and replays enter none of these figures, `growth` excepted.

### The faults

`node packages/schedule/bin/faults.ts` measures `recovery` and `lost-or-twice`. It
boots the real launcher on scratch homes under its `TMPDIR`, with the tests'
stand-in for the `claude` CLI on two Accounts, and uses no real Account and no
network. It needs Linux, for `/proc`, and refuses to run, with exit status 2, on another platform
or when `SYSTEM_HOME` is set. It says so
when `TMPDIR` is too long for the Host's socket. Each home has one Schedule that fires
every two seconds. Its name is random, so its Works and their Attempt marks are its
own: runs side by side, or beside a serving Host, stop none of each other's processes.

However the command ends, its Hosts and Workers are stopped. It ends them and deletes its
directories itself, on SIGINT, SIGTERM, SIGHUP and SIGQUIT too. After SIGKILL a guard
process, one beside each scratch Host, does so within 10 seconds; only then may a
directory stay under `TMPDIR`.

| Fault | What happens | What is written on stderr |
| --- | --- | --- |
| The Host is killed | Three times, a Worker hangs on a Work of the Schedule, the Host gets SIGKILL and is started again at once. The first kill also finds the admission pending: its receipt is held by the fixture `packages/host/tests/fixtures/schedule-settings.ts`. The last comes after one step of the Work succeeded. | Each recovery time, and how the Work ended. |
| The provider keeps failing | Every run of the CLI exits with an error. | What Firing 0, its one retry and Firing 1 asked, and the `failing` trouble. |
| Every Account is out of quota | Both Accounts report a full window that resets after 20 seconds, then answer again. | Whether the Works waited or failed, and the first Firing answered afterwards. |

`recovery` starts at the signal and includes the boot. It does not include the wait
of a service manager before it restarts the Host, nor the size of a serving home:
a scratch home holds a few Works. A Host that ends by itself is started again. When
none is ready after 120 seconds, the value is the time waited and the source says
the Host was not ready. When anything fails after a restart was measured, the value
is the longest one seen, and the source says it is a lower bound and why.

`lost-or-twice` adds four counts, read through `work.list`, `work.show` and the
processes of the Workers:

- Firings with no Work.
- Firings whose Work had not ended 120 seconds after the restart.
- Firings carried out twice: the Work was admitted again, a step succeeded twice, the
  time before the kill included, a Worker of the killed Host still ran once its
  replacement or the retry of its Work had started, or the Firing after the struck one
  asked the same Question. A retry of a Work that did not fail, and a Work of no
  Firing, count here too.
- Firings a kill struck with no succeeded Work in the end: the Work failed, and its
  retry did not succeed or was not made. The stand-in answers again after each kill,
  so the kill lost the Question.

A Firing that no kill struck whose Work failed is not lost: the source gives the number
with a failed retry and the number with none beside the count. An outage of quota
can make such Firings: a step outside a pool waits for a Worker only when it is
[back within the hour](../work/README.md#waiting-for-a-worker-to-be-back), and a step
of a pool does not wait.

The count does not see:

- a due time whose admission was refused: it leaves no Work, and the next Firing takes
  its number;
- a due time passed over while no Host ran;
- a run of a step that the Host did not record;
- a Question asked again later than by the Firing after the struck one;
- a Worker of the killed Host that ended between two looks, 50 milliseconds or more
  apart, or that was not looked for: one is looked for from the restart until the next
  Firing is answered.

What a kill struck is read before the signal: the Schedule's state, the Work and its
Worker's processes. A limit is unknown, with the reason, when a fault did not take
place: no Work was running, or the first admission was not pending. `recovery` is
unknown only when no restart was measured. When a kill was
not measured the other two faults are not tried, because `lost-or-twice` covers all
three. A count above 0 is still given then, and its source says it is a lower bound.

### Growth

`growth` needs no record: a file made, linked or written since the window began has a
status-change time in or after it, and any other file has not grown. The home can still
have grown by such a file: moving a directory into it changes no time of the files inside. It
counts the whole size of each such file, except one made after the window ended, once
for each inode, without following links. A release installed in the window is growth.

- **Too much:** the store, a log or any file made before the window and changed since
  counts whole, not by what was added. Its `source` gives those bytes apart, which is
  the most this adds. A copy made in the window counts whole too. What was deleted in the window is not subtracted.
- **Too little:** files deleted after the window ended, files made before the window in a
  directory that was moved into the home from elsewhere, directories and the
  rounding of files to disk blocks are not counted. Measure soon after the window ends.

A value clearly within the limit therefore holds for the home the Host served, measured there when the window has just
ended and no such directory was moved in. It does not hold for a copy of a home: a copy holds only what was copied, and
its files are new ones. The `source` gives the count and bytes of the files skipped for being made after the window
ended. When the store, `state.sqlite`, was made after the window ended, as in a home copied or restored since,
`growth` is unknown with the reason. It is unknown too when a file of the home is on a file system that records no time
of creation, such as a tmpfs on Linux 5.4: Node then gives 0, and what was made in the window cannot be told from
what was made before or after it. For a value above the limit, compare the two parts in the `source` first. A window
that ends in the future is measured up to now; a home that cannot be read or holds no `state.sqlite` is unknown.

## Tests

`node --test packages/schedule/tests/schedule.test.ts` controls the clock and
calendar command at the row's seam, uses real Question and state files, and boots
one real Profile in a temporary home with a stand-in calendar command and Worker
CLI. That Host carries a Firing to a successful Work of its named Project while
serving another Schedule's reason. Its settings fixture injects a pre-apply
reconcile failure, observes that invalid edits stop and reconcile nothing, and
holds an admission receipt across a cadence edit to check the Work and position. It stands in for
`systemd-analyze`, so macOS skips it.

`tests/calendar.test.ts` compares the calculation with the real `systemd-analyze` where the machine
has it, at daylight saving changes only with systemd 245. A systemd before 251 can leave out the first
value after a step or a listed day runs past the end of its field, so the forms that show this are
compared from 251 on, without the base times where a release up to 262 still leaves one out. It holds
the calculation everywhere to fixed values: of systemd without that fault, and of 245 at daylight
saving changes.
It shows the row choosing by platform. It changes the machine's time zone under a running process in a
mount namespace of its own, and skips that where the system allows no such namespace without root.

`tests/faults.test.ts` runs the faults command whole, stops it with each signal, and
runs the exercise on Hosts made wrong as they load: they lose running Works, leave a
Worker running, ask a Question again, never end a Work or are never ready.
`tests/measure.test.ts` checks the case, the absent-Host output, `growth` on a home with
known files and on a file system that records no time of creation, each skipped where the
machine has no such file system, and `unreported` against a stand-in for the Host's answer. The real Host
measurement is exercised in `packages/host/tests/work.test.ts` alongside prose Works.
