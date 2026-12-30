---
summary: Declare a Schedule, write and try its Questions, know what a Firing does, pause it and remove it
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

The operations [`schedule.change` and `question.change`](../../packages/api/docs/schedules.md) do the same without an editor, by MCP or the command line. Only the settings file can set a `round`.

### What a Firing does

- It asks the first name after the last admitted Question, starting again after the last. One whose Work failed is asked once more at once.
- `at` is read in the machine's time zone. A new Schedule waits for its first time.
- While the last Work runs, a due Firing is skipped. Times missed while the Host was down fire once together.
- **Keep the state file** `<Host home>/schedules/<name>.json`, also of a removed Schedule: [without it](../../packages/schedule/docs/after-a-restart.md#when-the-state-file-is-lost) the Schedule begins again with its first Question. To start over, use a new name.

The exact rules: [Time and state](../../packages/schedule/docs/a-firing.md).

### Pause or remove it

`paused: true` in its entry keeps it listed and asks nothing; without it, the Schedule waits for its next time. **Take `paused` out before you [go back](../../packages/schedule/README.md#going-back) to a release that does not know it.**

To remove it, delete its entry, and write `schedules: []` when none is left: an empty `schedules:` is refused, and the Schedule goes on firing. It is gone when `system host status` no longer lists it.
