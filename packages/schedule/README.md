---
summary: Fires the Schedules of the Host's settings, each asking its next Question as a Work at a due time
covers: [packages/schedule/src/declaration.ts]
related: ["[[packages/work/README]]", "[[docs/operations/execution-and-portability]]", "[[docs/decisions/ADR-0003-host-and-caller]]"]
---
# schedule

Fires the Schedules declared in the Host's settings: at each due time it asks one Question, as a Work through the ordinary admission of `work`. It adds no client operation, Work event, Workflow, planner, queue or ledger. The package also holds the commands that measure how reliable the Schedules of a Host are.

## How it works

1. The Host reads the row `schedule`, checks each entry and starts the row after all others.
2. The [calendar](docs/calendar.md) gives the next due time: `systemd-analyze` on Linux, a calculation of the row on macOS.
3. Once a second each Schedule looks at the clock and at its last Work.
4. At a due time it reads its [Question files](docs/questions.md) and takes the one after the last admitted.
5. It writes the request into its state file, submits it, and writes the answer. This is a [Firing](docs/a-firing.md).
6. A Work that failed is asked once more, at once.
7. A due time that made no Firing on time is [recorded with its reason](docs/due-times.md).

## Contract

- A request is on disk before it is submitted. While the state cannot be written, nothing is submitted.
- One Firing makes one Work, and one more when that failed. A kill or a lost receipt makes no second one.
- Nothing is queued: a due time is skipped while the last Work runs, and times missed while the Host was down fire once together.
- A fault of one Schedule holds back no other and never stops the Host.
- Each due time that made no Work on time is in the record, or the report counts it as `unreported` or says `unknown`, never a false 0.
- A `reason` never quotes a Question or state file: every client reads it.
- On Linux only systemd does calendar arithmetic. The row creates no systemd units.

## Find what you need

| You want to | Read |
| --- | --- |
| Set up a Schedule, or act on a trouble or a reason | [Schedule as a Coordinator](../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator) |
| Write Question files, or see why one is refused | [Questions](docs/questions.md) |
| Follow one due time to its Work and its retry | [A Firing](docs/a-firing.md) |
| Write `at`, or know what a change of clock or zone does | [The calendar](docs/calendar.md) |
| Read `reason` and `trouble` in `host.status` | [Failures](docs/failures.md) |
| Judge a past period | [Due times](docs/due-times.md) |
| Know the state file, and what a restart or its loss does | [After a restart](docs/after-a-restart.md) |
| Measure the Schedules of a Host against limits | [The Schedule case](docs/measure.md) |
| Kill and starve scratch Hosts | [The faults](docs/faults.md) |

## Settings

Row `schedule`, field `schedules`: a list, `[]` in the default Profile. `config: null` means no Schedules too. Each entry:

| Field | Default | Meaning |
| --- | --- | --- |
| `name` | required | 1 to 40 lowercase letters or digits with single hyphens, used once |
| `project` | required | The Project that is asked. Admission must accept it |
| `workflow` | required | The Workflow of each Work |
| `at` | required | The [calendar expression](docs/calendar.md), in the machine's time zone |
| `tier` | none | `economy`, `standard` or `frontier` |
| `round` | none | A positive whole number, written into each Task as digits |
| `reports` | none | How many reports each Work asks for, for a Workflow with a pool of reports such as `research`: [limits](../work/README.md#investigate-and-research) |

An unknown field, a name used twice or a missing required field refuses the whole row and names the Schedule.

An edit of the row in `cordis.patch.yml` applies [live](../host/README.md#edits-while-the-host-serves), with no restart, and interrupts no running Work. A refused edit or invalid YAML leaves the active Schedules running, and `host.status.settings.reason` names it until the file is fixed. When the new config cannot be put in place, the Host restores the active one and starts its Schedules again. A removed Schedule keeps its state file.

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/declaration.ts` | `validateSchedules`, the check of the config. The Host calls it on an edit before it stops the row, and on a row that waits for a restart, and the [dashboard](../ui/README.md#ask-and-rest-questions-on-the-page) from `@system/schedule/declaration` | `tests/schedule.test.ts` |
| `src/index.ts` | The row `schedule` and `ctx.schedule`: turns, Firings, state files, trouble and the record | `tests/schedule.test.ts` |
| `src/calendar.ts` | The next times, by systemd or by calculation, and the machine's zone | `tests/calendar.test.ts` |
| `bin/measure.ts` | The measurements of the case `cases/schedules.yml` | `tests/measure.test.ts` |
| `bin/faults.ts` | The faults of the case | `tests/faults.test.ts` |

Test it: `node --test packages/schedule/tests/<file>`. `tests/schedule.test.ts` controls the clock and the calendar, and boots real Hosts in temporary homes. A test that needs systemd, Linux or a namespace of its own is skipped where they are missing. The calculation is compared with the real `systemd-analyze` only where its release gives the right times; fixed values hold it everywhere.

## Connected

Called by the [Host](../host/README.md), which starts it last and stops it before `work`. It submits through [work](../work/README.md), and [`work.report`](../api/README.md#the-schedules-of-the-report) reads its record. Why the Host fires Schedules itself, and within which bounds: [ADR-0003](../../docs/decisions/ADR-0003-host-and-caller.md#bounded-schedules-and-reflection).
