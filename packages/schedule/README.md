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
`workflow`, `at`, and optional `tier`, `round` and `reports`. Unknown fields, duplicate
names and missing required fields refuse the row with the Schedule named. Names
are 1 to 40 lowercase letters or digits with single hyphens; `round` is a positive
whole number, and `reports` is the number of reports each Work of a `research` Schedule asks for, with the
limits of [`work.submit`](../work/README.md#investigate-and-research). Project names and Workflows must fit the Host's admission.

The Questions are the `.yml` Task files in
`<Host home>/projects/<project>/schedules/<name>/`. At each Firing they are listed
in filename order: ask the first name after the last admitted Question, wrapping
after the last. Files are read afresh, so changing or adding one needs no restart.
The Task must be a YAML map. A Schedule's `round` is written into its Task as digits;
a file that holds `round` beside the Schedule's is refused for that Firing.
Without a Schedule round, the Task's own round passes through.

The running Host reads `cordis.patch.yml` every half second and applies changes
only to the `schedule` row's config: changes of cadence or of `reports`, additions and removals need
no restart or command and do not interrupt a running Work. A removed Schedule's
state file stays in place. Other rows, and changes to a row's identity or lifecycle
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
uncertain receipt cannot lose that evidence. Missing fields are read as no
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

A failed calendar lookup or an admission without a certain receipt
is tried again no sooner than a minute later, by the row's clock. These waits are
kept in memory, so a restart tries at once. Unchanged state is not rewritten.
A failed Work is retried at once and other Schedules still fire when due. Question
and refused admission errors are tried at the next Firing. A successful calendar lookup clears a calendar
reason; successful admission clears a Question or admission reason. To start over,
use a new name: an existing name's firing keys still find its Works.

## Tests

`node --test packages/schedule/tests/schedule.test.ts` controls the clock and
calendar command at the row's seam, uses real Question and state files, and boots
one real Profile in a temporary home with a stand-in calendar command and Worker
CLI. That Host carries a Firing to a successful Work of its named Project while
serving another Schedule's reason. Its settings fixture injects a pre-apply
reconcile failure, observes that invalid edits stop and reconcile nothing, and
holds an admission receipt across a cadence edit to check the Work and position.
