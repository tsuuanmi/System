---
summary: Fires the Schedules of the Host's settings, each asking its next Question as a Work at a due time
covers: [packages/schedule/src/declaration.ts, packages/schedule/src/calendar.ts, packages/schedule/src/operations.ts]
---
# schedule

## How it works

At a due time the Schedule takes the [Question](docs/a-firing.md#questions) after the last admitted one whose [direction does not hold](docs/a-firing.md#when-a-direction-holds), writes the request, with the [Topic that the file names](../api/docs/schedules.md#change-a-question), into its state file, submits it, and writes the answer: a Firing. A Work that failed is asked once more, at once.

## Contract

- A request is on disk before it is submitted. While the state cannot be written, nothing is submitted.
- One Firing makes one Work, and one more when that failed. A kill makes no second one.
- Nothing is queued: a due time is skipped while the last Work runs, and times missed while the Host was down fire once together.
- A fault of one Schedule holds back no other and never stops the Host.
- What keeps a Schedule at rest is never told as a fault of it.
- A due time that made no Work on time is in the record, or the report says `unreported` or `unknown`, never a false 0.
- A `reason` never quotes a Question or state file: every client reads it.

## Find what you need

| You want to | Read |
| --- | --- |
| Set up a Schedule | [Schedule as a Coordinator](../../docs/operations/execution-and-portability.md#schedule-as-a-coordinator) |
| Write Question files, or edit a Schedule | [A Firing](docs/a-firing.md) |
| List, make, change, pause or delete one by an operation | [Schedules and Questions](../api/docs/schedules.md) |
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
| `reports` | none | How many reports each Work asks for: [limits](../work/src/workflows.ts) |
| `paused` | `false` | `true`: it stays listed and [asks nothing](docs/a-firing.md#an-edit-of-the-settings) |

An edit in `cordis.patch.yml` applies [live](../host/docs/settings.md#what-applies-when) and interrupts no running Work. One faulty entry refuses the whole row. The active Schedules then go on, and `host.status.settings.reason` names the fault until the file is fixed.

### Going back

**Before an update back to a release that does not know `paused`, take the field out of every entry**, with `paused: false` of [`schedule.change`](../api/docs/schedules.md) or by hand: such a release refuses the whole row. A Schedule that shall not ask there has its entry deleted instead; its state and Questions stay.

A release that does not know `held` in `host.status` reads the state file all the same. It asks the Questions of a direction that holds too, and its work report counts the due times that rested as `unreported`: pause there what shall not ask.
