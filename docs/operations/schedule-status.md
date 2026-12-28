---
summary: Read how a Schedule is doing, find its answers, and act on each kind of trouble and each reason
related: ["[[docs/operations/execution-and-portability]]", "[[docs/operations/recovery-and-releases]]"]
---
# Read a Schedule's status

For a Schedule that is [declared](execution-and-portability.md#declare-it). `system host status` gives `schedules`: each name, `nextAt` when known, `last` with the Work ID, its status and whether it was a retry, and a `reason` when there is one.

- A reason never stops the Host serving or the other Schedules firing. One of a refused Question or admission stands until a Firing is admitted, also after the file is corrected.
- A Firing is not evidence that its Work finished.
- Read the answer of a `research` Firing with `system research show --work <the Work of last>`. Those not handled yet: `system research list --topic <Schedule name> --handled no`. [Mark each](work-and-clients.md#ask-for-research) once it was used.

## Trouble

`trouble` is absent when empty. [What each kind means and when it ends](../../packages/schedule/README.md#trouble).

| Kind | What to do |
| --- | --- |
| `overrun` | Inspect `work` with `system work show --work <id>`. Reduce the Question's scope or widen the cadence |
| `missed` | Check the service logs, and keep the Host serving at due times |
| `failing` | Inspect `work` and any `reason`. Correct the Question or its Project, Workflow or Worker setup |

Trouble clears, so it does not tell how a past period went. `system work report --since <time> --until <time>` does, under [`dueTimes`](../../packages/api/README.md#the-schedules-of-the-report), from the [record of due times](../../packages/schedule/README.md#the-record-of-due-times). An `unreported` above 0 means that the Host lost a due time without saying so: inspect `unreportedAt` against the service logs.

## Reasons

| Reason | What to do |
| --- | --- |
| The expression is refused | Correct `at`; the Host applies it live. Use one systemd calendar expression, on macOS in [the form read there](../../packages/schedule/README.md#time-and-state) |
| The expression never elapses | Choose one with a future time in the machine's time zone |
| `systemd-analyze` cannot run (Linux) | Install systemd's analysis tool and make it reachable on the Host's `PATH`. The lookup is tried again |
| The Question directory is missing | Create the Project's `schedules/<name>/` directory and add its Questions |
| The Question directory is empty | Add `.yml` Task files; other extensions are ignored |
| A `.yml` entry is refused: not a file, not a YAML map, without a title, or with `round` beside the Schedule's | Correct or move the named entry. The other Questions are asked meanwhile, and the reason stays until a later Firing finds it repaired |
| Admission is refused | Correct the Task, Project, Workflow or Worker availability named in the reason. **The position stays**: each Firing asks this same Question and none after it, until it is admitted or its file is moved out of the directory. A refused retry is not asked again |
| An admission has no certain receipt | Keep the state file: the same request is sent again under its original key. After the Schedule's `project` changes it is not: a Work already admitted is kept, otherwise the request is dropped |
| The state file cannot be written | Repair what the reason names, such as the space or the permissions of `<Host home>/schedules/`. Nothing is submitted until then; writing is tried again every second |

For a Host that was interrupted: [Recover Work or change a release](recovery-and-releases.md).
