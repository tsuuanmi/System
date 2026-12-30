---
summary: Declare a Schedule, write and try its Questions, know what a Firing does, and remove it
related: ["[[docs/operations/schedule-status]]", "[[docs/architecture/system-architecture]]"]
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

### Change it by operations

On the Host's machine, `schedule.list`, `schedule.change` and `question.change` show, make, change, pause and delete a Schedule and its Questions, through MCP or the command line. The settings file needs the row `schedule` with its list first, `schedules: []` when it is empty. A new Schedule is one of `research`. Make it paused, add its Questions, then take it up:

```sh
system schedule change --project example --name dependencies --at daily --paused true
system question change --project example --schedule dependencies --file updates--runtime.yml --task question.yml
system schedule change --project example --name dependencies --paused false
```

A paused Schedule keeps its entry, with `paused: true`, and asks nothing. The answer of a delete holds what was deleted.

### What a Firing does

- It asks the first name after the last admitted Question, starting again after the last. One whose Work failed is asked once more at once.
- `at` is read in the machine's time zone. A new Schedule waits for its first time.
- While the last Work runs, a due Firing is skipped. Times missed while the Host was down fire once together.
- **Keep the state file** `<Host home>/schedules/<name>.json`, also of a removed Schedule: [without it](../../packages/schedule/docs/after-a-restart.md#when-the-state-file-is-lost) the Schedule begins again with its first Question. To start over, use a new name.

The exact rules: [Time and state](../../packages/schedule/docs/a-firing.md).

### Remove it

Delete its entry, and write `schedules: []` when none is left: an empty `schedules:` is refused, and the Schedule goes on firing. It is gone when `system host status` no longer lists it.
