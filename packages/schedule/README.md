---
summary: Fires the Schedules of the Host's settings, each asking its next Question as a Work at a due time
covers: [packages/schedule/src/declaration.ts, packages/schedule/src/calendar.ts]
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
| Write Question files, or edit a Schedule | [A Firing](docs/a-firing.md) |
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
| `round` | none | A positive whole number, written into each Task |
| `reports` | none | How many reports each Work asks for: [limits](../work/src/workflows.ts) |

An edit in `cordis.patch.yml` applies [live](../host/docs/settings.md#what-applies-when) and interrupts no running Work. One faulty entry refuses the whole row. The active Schedules then go on, and `host.status.settings.reason` names the fault until the file is fixed.
