---
summary: Fires the Schedules of the Host's settings, each asking its next Question as a Work at a due time
<<<<<<< HEAD
covers: [packages/schedule/src/declaration.ts, packages/schedule/src/operations.ts]
related: ["[[packages/work/README]]", "[[docs/operations/execution-and-portability]]", "[[docs/architecture/system-architecture]]"]
=======
covers: [packages/schedule/src/declaration.ts, packages/schedule/src/calendar.ts]
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
---
# schedule

Fires the Schedules declared in the Host's settings: at each due time it asks one Question, as a Work through the ordinary admission of `work`.

## How it works

1. The calendar gives the next due time.
2. At a due time the Schedule takes the [Question](docs/a-firing.md#questions) after the last admitted one.
3. It writes the request into its state file, submits it, and writes the answer. This is a Firing.
4. A Work that failed is asked once more, at once.
5. A due time that made no Firing on time is recorded with its reason.

## Contract

- A request is on disk before it is submitted. While the state cannot be written, nothing is submitted.
- One Firing makes one Work, and one more when that failed. A kill makes no second one.
- Nothing is queued: a due time is skipped while the last Work runs, and times missed while the Host was down fire once together.
- A fault of one Schedule holds back no other and never stops the Host.
- Each due time that made no Work on time is in the record, or the report counts it as `unreported` or says `unknown`, never a false 0.
- A `reason` never quotes a Question or state file: every client reads it.

## Find what you need

| You want to | Read |
| --- | --- |
| Set up a Schedule | [Schedule as a Coordinator](../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator) |
<<<<<<< HEAD
| Write Question files, or follow a due time to its Work | [A Firing](docs/a-firing.md) |
| List, make, change, pause or delete one by an operation | [Schedules and Questions](../api/docs/schedules.md) |
| Write `at`, or know what a change of clock or zone does | [The calendar](docs/calendar.md) |
| Read `reason` and `trouble`, or judge a past period | [Failures](docs/failures.md) |
| Know what a restart or a lost state file does | [After a restart](docs/after-a-restart.md) |
=======
| Write Question files, or edit a Schedule | [A Firing](docs/a-firing.md) |
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
| Measure the Schedules of a Host, or kill and starve scratch Hosts | [The Schedule case](docs/measure.md) |

## Settings

Row `schedule`, field `schedules`: a list, `[]` by default. Each entry:

| Field | Default | Meaning |
| --- | --- | --- |
| `name` | required | 1 to 40 lowercase letters or digits with single hyphens, used once |
| `project` | required | The Project that is asked. Admission must accept it |
| `workflow` | required | The Workflow of each Work |
| `at` | required | A systemd calendar expression, in the machine's time zone; on macOS only `[weekdays] year-month-day hour:minute:second`, without shorthand or zone |
| `tier` | none | `economy`, `standard` or `frontier` |
<<<<<<< HEAD
| `reports` | none | How many reports each Work asks for: [limits](../work/docs/research.md) |
| `paused` | `false` | `true`: it stays listed and [asks nothing](docs/a-firing.md#an-edit-of-the-settings) |

An edit in `cordis.patch.yml` applies [live](../host/docs/settings.md#what-applies-when) and interrupts no running Work. One faulty entry refuses the whole row. The active Schedules then go on, and `host.status.settings.reason` names the fault until the file is fixed.

### Going back

**Before an update back to a release that does not know `paused`, take the field out of every entry**, with `paused: false` of [`schedule.change`](../api/docs/schedules.md) or by hand: such a release refuses the whole row. A Schedule that shall not ask there has its entry deleted instead; its state and Questions stay.

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/declaration.ts` | The check of the config | `tests/schedule.test.ts` |
| `src/index.ts` | The row and `ctx.schedule`: turns, Firings, state files, trouble and the record | `tests/schedule.test.ts` |
| `src/operations.ts` | `schedule.list`, `schedule.change` and `question.change` | `tests/operations.test.ts` |
| `src/calendar.ts` | The next times, and the machine's zone | `tests/calendar.test.ts` |
| `bin/measure.ts` | The measurements of `cases/schedules.yml` | `tests/measure.test.ts` |
| `bin/faults.ts` | The faults of the case | `tests/faults.test.ts` |

Test it: `node --test packages/schedule/tests/<file>`.

## Connected

Called by the [Host](../host/README.md). It submits through [work](../work/README.md), and [`work.report`](../api/docs/report.md#schedules) reads its record. Its bounds: [why](../../docs/architecture/system-architecture.md#rules-that-hold-everywhere).
=======
| `round` | none | A positive whole number, written into each Task |
| `reports` | none | How many reports each Work asks for: [limits](../work/src/workflows.ts) |

An edit in `cordis.patch.yml` applies [live](../host/docs/settings.md#what-applies-when) and interrupts no running Work. One faulty entry refuses the whole row. The active Schedules then go on, and `host.status.settings.reason` names the fault until the file is fixed.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
