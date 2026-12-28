---
summary: Declare a Schedule, write its Questions, try one by hand, know what a Firing does, and remove a Schedule
related: ["[[docs/operations/schedule-status]]", "[[docs/operations/try-a-new-environment]]", "[[docs/decisions/ADR-0003-host-and-caller]]", "[[docs/architecture/component-boundaries]]"]
---
# Schedules

## Schedule as a Coordinator

A Schedule is a Coordinator under rules the operator approved beforehand. The Host's [`schedule` row](../../packages/schedule/README.md) asks the Questions of one Topic or several, in order, for one Project, through the same admission as `work.submit`. Briefs, cadence and the retiring of Questions: [Schedules and Questions](../../.agents/skills/research/schedules.md).

You need a Project that is an approved workspace of this Host, and the operator's approval. Write the Questions first: a missing directory or a Question that does not fit shows as a `reason` only after the first due time.

### Write Questions

Put `.yml` Task files of the Workflow in `<Host home>/projects/<project>/schedules/<schedule>/`.

- Names determine the order. [The rule of a Question file](../../packages/schedule/README.md#settings-and-questions) says which entries count. New or changed files need no restart.
- Names of the form `<topic>--<question>.yml` let one Schedule carry many Topics whose results go to files ([reports](../../packages/reports/README.md)). The [`topic` of a stored result](../../packages/api/README.md#a-research-result) is still the name of the Schedule.
- A Schedule's `round` is written into each Task, so its Question files must not hold `round` themselves.

Try one by hand:

```sh
system work submit --workflow research --project <project> --task <file>
```

- Leave out `--project` if the Project is unserved or its Memory may not go to outside websites.
- Add the Schedule's own `--tier` and `--reports`, and a new `--key` to try an unchanged file again.
- For a trial that should post on a Round, submit a separate Task file with that `round` in it.

### Declare it

In `<Host home>/cordis.patch.yml`, set the row's whole configuration:

```yaml
- id: schedule
  config:
    schedules:
      - name: system-dependencies
        project: System
        workflow: research
        round: 66
        at: "*-*-* 0/3:00:00"
        tier: standard
        reports: 4
```

`round`, `tier` and `reports` are optional; [the fields and their limits](../../packages/schedule/README.md#settings-and-questions).

- A `round` needs the Project's pull request destination.
- `reports` is [how many reports](work-and-clients.md#ask-for-research) each research asks for.
- **Give `tier` only where the Accounts for the Workflow's steps map it** under `models` ([coding agents](../../packages/runtime/README.md#accounts); [websites](../../packages/website/README.md#the-rows) map `standard` by default). Otherwise each Firing is refused, and for `research` the reason can say that the Host has 0 Accounts with the capability, without naming the tier.
- An edited number holds from the next Firing; a retry keeps that of its first try.

The running Host applies the edit within a few seconds. It worked when `system host status` lists the Schedule with a `nextAt`. A refused config or invalid YAML leaves the active Schedules running, and `settings.reason` there names the refusal until the file is fixed; `settings.pendingRestart` names rows whose [edits wait for a restart](../../packages/host/README.md#edits-while-the-host-serves). Then commit settings and Questions where the Host home is [under version control](setup.md#keep-the-host-home-under-version-control).

### Change it on the dashboard

With `schedules: true` of the row `ui`, which needs its `serve` ([why](../../packages/ui/README.md#what-can-still-reach-it)), the operator can [change, pause, delete and put back](../../packages/ui/README.md#change-the-schedules-on-the-page) entries, and [ask, rest and wake `research` Questions](../../packages/ui/README.md#ask-and-rest-questions-on-the-page), in a Schedule or with a new one. The page edits only the entry asked for and writes the same files, so hand edits work beside it. A paused or deleted entry is kept in `<Host home>/ui/schedules-aside.yml` until it is taken up again or put back. By hand a Question rests and wakes [by a move of its file](../../.agents/skills/research/schedules.md#keep-the-findings-list).

### What a Firing does

- It asks the first name after the last admitted Question, starting again after the last. One whose Work failed is asked once more at once.
- `at` is read in the machine's time zone, also after [the zone or the clock was changed](../../packages/schedule/README.md#when-the-clock-or-the-zone-changes). A new Schedule waits for its first time. A changed `at` fires nothing for the earlier expression.
- While the last Work runs, a due Firing is skipped. Times missed while the Host was down fire once together.
- **Keep the state file** `<Host home>/schedules/<name>.json`, also of a removed Schedule; [without it](../../packages/schedule/README.md#when-the-state-file-is-lost) the Schedule begins with its first Question under a new number. To start over, use a new name.

The exact rules: [Time and state](../../packages/schedule/README.md#time-and-state).

### Follow it

`system host status` gives each Schedule's next time, last Work and reason. [Read them and act on each](schedule-status.md).

### Remove it

Delete its entry, and write `schedules: []` when none is left: an empty `schedules:` is refused, and the Schedule goes on firing. It is gone when `system host status` no longer lists it.
