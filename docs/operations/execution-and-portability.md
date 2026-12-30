---
summary: Declare a Schedule, write and try its Questions, read how it is doing, and remove it
related: ["[[packages/schedule/docs/failures]]", "[[docs/architecture/system-architecture]]"]
---
# Schedules

## Schedule as a Coordinator

A Schedule asks Questions, in order, for one Project: an approved workspace or, without a `round`, [a directory in the Host home](../../packages/work/docs/submit-a-work.md#project-and-memory). It needs the operator's approval beforehand. Cadence: [Schedules and Questions](../../.agents/skills/research/schedules.md).

### Write Questions

Put `.yml` Task files of the Workflow in `<Host home>/projects/<project>/schedules/<schedule>/` before you declare it. Names give the order ([the rule](../../packages/schedule/docs/a-firing.md#questions)), and changed files need no restart. When the Schedule has a `round`, its files hold none.

Try one by hand, with the Schedule's own `--tier` and `--reports`, and a new `--key` to try an unchanged file again. Give another Project when the Host does not have this one or its Memory may not go to outside websites:

```sh
system work submit --workflow research --project <project> --task <file>
```

### Declare it

In `<Host home>/cordis.patch.yml`, set the row's whole configuration:

```yaml
- id: schedule
  config:
    schedules:
      - name: dependencies
        project: example
        workflow: research
        round: 12
        at: "*-*-* 0/3:00:00"
        tier: standard
        reports: 2
```

`round`, `tier` and `reports` are optional; [the fields and their limits](../../packages/schedule/README.md#settings).

- A `round` needs the Project's pull request destination. `reports` is [how many](ask-for-research.md#how-many-reports).
- **Give `tier` only where the Accounts for the Workflow's steps map it** under `models` ([coding agents](../../packages/runtime/docs/settings.md#an-account-of-either-row), [websites](../../packages/website/docs/settings.md)). Otherwise each Firing is refused.

The running Host applies the edit within seconds. It worked when `system host status` lists the Schedule with a `nextAt`. A refused edit leaves the active Schedules running, and `settings.reason` there names the refusal. Then [commit the files](keep-the-host-home-in-git.md).

With `schedules: true` and `serve` of the row `ui`, the operator can also [change Schedules on the dashboard](../../packages/ui/docs/change-schedules.md).

### Read its status

`system host status` gives under `schedules` each name, `nextAt`, the `last` Work, and any `reason` and [`trouble`](../../packages/schedule/docs/failures.md#trouble). Unread answers: `system research list --topic <Schedule name> --handled no`, then `system research show --work <id>`; [mark each](ask-for-research.md#afterwards) once used. Due times lost in a past period: [the work report](answer-how-system-is-doing.md#read-the-work-report).

| It shows | Do |
| --- | --- |
| `overrun` | Inspect `work`. Narrow the Question or widen the cadence |
| `missed` | Check the service logs, and keep the Host serving at due times |
| `failing` | Inspect `work` and any `reason`. Correct the Question or the setup |
| Admission is refused | Correct what the reason names. No later Question is asked until this one is admitted or its file is moved out of the directory. A refused retry is different: it is dropped, and the next Firing goes on |
| An admission has no certain receipt | Keep the state file, and do not change the Schedule's `project` meanwhile, which can drop the request |
| Another `reason` | Correct what it names; [what a Firing does](../../packages/schedule/docs/a-firing.md) |

### Remove it

**Keep the state file** `<Host home>/schedules/<name>.json`: [without it](../../packages/schedule/docs/after-a-restart.md#when-the-state-file-is-lost) a Schedule of that name begins again with its first Question.

Delete its entry, and write `schedules: []` when none is left: an empty `schedules:` is refused, and the Schedule goes on firing. It is gone when `system host status` no longer lists it.
