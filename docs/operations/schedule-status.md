---
summary: Read how a Schedule is doing, find its answers, and act on its trouble and reasons
related: ["[[docs/operations/execution-and-portability]]", "[[packages/schedule/docs/failures]]"]
---
# Read a Schedule's status

`system host status` gives under `schedules` each name, `nextAt`, the `last` Work, and a `reason` and `trouble` when there are any. Its unread answers: `system research list --topic <Schedule name> --handled no`, then `system research show --work <id>`; [mark each](ask-for-research.md#afterwards) once used.

## Trouble

[What each kind means and when it ends](../../packages/schedule/docs/failures.md#trouble).

- `overrun`: inspect `work`. Reduce the Question's scope or widen the cadence.
- `missed`: check the service logs, and keep the Host serving at due times.
- `failing`: inspect `work` and any `reason`. Correct the Question or the setup.

Trouble clears. For a past period read [`dueTimes`](../../packages/api/docs/report.md#schedules) of [the work report](answer-how-system-is-doing.md#read-the-work-report). An `unreported` above 0 is a due time the Host lost: compare `unreportedAt` with the service logs.

## Reasons

A reason stops neither the Host nor other Schedules. One of a refused Question or admission stands until a Firing is admitted, also after the file is corrected.

| Reason | Do |
| --- | --- |
| The expression is refused or never elapses | Correct `at`: one systemd calendar expression with a future time, on macOS in [the form read there](../../packages/schedule/docs/a-firing.md) |
| `systemd-analyze` cannot run (Linux) | Make it reachable on the Host's `PATH` |
| The Question directory is missing or empty | Add `.yml` Task files in the Project's `schedules/<name>/` |
| A `.yml` entry is refused | Correct or move the named entry. The other Questions are asked meanwhile |
| Admission is refused | Correct what the reason names. **The position stays**: no later Question is asked until this one is admitted or its file is moved out of the directory. A refused retry is not asked again |
| An admission has no certain receipt | Keep the state file: the same request is sent again under its key. Do not change the Schedule's `project` meanwhile, which can drop the request |
| The state file cannot be written | Repair the space or permissions of `<Host home>/schedules/`. Nothing is submitted until then |
