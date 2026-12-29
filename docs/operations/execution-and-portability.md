---
type: operations
status: active
summary: Try a new environment before real material goes there; declare a Schedule, write its Questions, read its status and act on each reason.
decided-by: [ADR-0003, ADR-0004]
related: [architecture/component-boundaries, governance/documentation]
---

# New environments and Schedules

## Try a new environment

Before real material goes to an environment or a runtime that is new here, try it with made-up
input in a disposable workspace: intake, completion, reading the evidence back, recovery after a
restart and the refusal of an unauthorized change. Report the release, the platform, the transport
and what was run. An MCP session that works does not show that a Host or its Check there does.
Do not assume that a cloud environment permits listening sockets, Unix sockets or a user service: report what
does not work there, and do not call an experiment a full Host.
Keep installable code apart from the Host's stores. A device that is listed has no permission by that
to be enrolled, and a queued Work or an open tab is no proof of progress.

## Schedule as a Coordinator

For writing briefs, choosing cadence and retiring Questions, use
[Schedules and Questions](../../.agents/skills/research/schedules.md) of the `research` skill.
Commit settings and Question changes as described in
[Keep the Host home under version control](setup.md#keep-the-host-home-under-version-control).

A Schedule is a Coordinator under rules the operator approved beforehand. The
Host's [`schedule` row](../../packages/schedule/README.md) asks one Topic's Questions,
or those of several Topics, in order, for one Project, through the same admission as `work.submit`.

**Declare.** Write the Questions first, as below: of a new Schedule, a missing or empty directory or a Question that
does not fit shows as a `reason` only after the first due time. Then, in `<Host home>/cordis.patch.yml`, set the row's
whole configuration:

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

With `schedules: true` of the row `ui`, which needs its `serve`
([why](../../packages/ui/README.md#what-can-still-reach-it)), the operator can also
[change, pause, delete and put back](../../packages/ui/README.md#change-the-schedules-on-the-page)
these entries on the dashboard, without a terminal. It edits only the entry asked for, so hand
edits and the page work on the same file. A paused or deleted entry is not in this list: it is kept
in `<Host home>/ui/schedules-aside.yml` until it is taken up again or put back there.
There the operator can also
[ask a new `research` question](../../packages/ui/README.md#ask-and-rest-questions-on-the-page), in a Schedule or
with a new one, and rest and wake Questions. The page writes the same Question files as a hand does, below; by hand a
Question rests and wakes [by a move of its file](../../.agents/skills/research/schedules.md#keep-the-findings-list).

The Project must be an approved workspace of this Host or, without a Round, [a directory in the Host home](../../packages/work/README.md#projects-and-memory); the page takes a workspace alone. `round`, `tier` and `reports` are
optional; a Round needs the Project's pull request destination, and `reports` is [how many reports](work-and-clients.md#ask-for-research)
each research asks for. Give `tier` only where the Accounts for the Workflow's steps map it under `models`
([coding agents](../../packages/runtime/README.md#accounts), [websites](../../packages/website/README.md#the-rows), which map `standard` by
default): otherwise each Firing is refused, and for `research` the reason can say
that the Host has 0 Accounts with the capability, without naming the tier.
An edited number holds from the next Firing; a retry keeps the number of its first try.
[The fields and their limits](../../packages/schedule/README.md#settings-and-questions) are in the package's
README. The running Host applies edits to the `schedule` row's config within a few seconds;
`host.status.settings.pendingRestart` names the rows whose [edits wait for a restart](../../packages/host/README.md#edits-while-the-host-serves).
A refused Schedule config or invalid YAML leaves the active Schedules
running; `host.status.settings.reason` names the refusal until the file is fixed.

To remove a Schedule, delete its entry, and write `schedules: []` when none is left: an empty `schedules:` is refused, and
the Schedule goes on firing. It is gone when `system host status` no longer lists it.

**Write Questions.** Put `.yml` Task files of that Workflow in
`<Host home>/projects/System/schedules/system-dependencies/`. Names determine
order, and [the rule of a Question file](../../packages/schedule/README.md#settings-and-questions)
says which entries count. Names of the form `<topic>--<question>.yml` let one Schedule carry many Topics
whose results go to files ([reports](../../packages/reports/README.md)); the
[`topic` of a stored result](../../packages/api/README.md#a-research-result) is still the name of the Schedule. At each Firing the Host rereads the files and asks the first name after the
last admitted Question, starting again after the last. New or changed files need
no restart. A Schedule's `round` is written into each Task: its Question files
must not hold `round` themselves. Try one by hand with
`system work submit --workflow research --project <project> --task <file>`, with another Project if this one is
unserved or its Memory may not go to outside websites. Add the Schedule's own `--tier` and `--reports`, and a new `--key` to
try an unchanged file again.
For a hand trial that should post on a Round, submit a separate Task file with
that `round` in it.

**What a Firing does.** `at` is read in the machine's time zone, also after
[the zone or the clock was changed](../../packages/schedule/README.md#when-the-clock-or-the-zone-changes). A new Schedule waits for its first
time. Each Firing asks the next Question, and one whose Work failed is asked once more at once. While the last
Work runs, a due Firing is skipped, and times missed while the Host was down fire once together. A changed `at`
fires nothing for the earlier expression. Keep the state file `<Host home>/schedules/<name>.json`, also of a
removed Schedule; [without it](../../packages/schedule/README.md#when-the-state-file-is-lost) the Schedule begins with its first Question under
a new number. To start over, use a new name. The exact rules are in
[Time and state](../../packages/schedule/README.md#time-and-state).

**Read status.** `system host status` gives `schedules`: each name, `nextAt` when
known, `last` with the Work ID, its current status and whether it was a retry, and
a reason when there is one. The reason of a refused Question or admission stands until a Firing is admitted, also
after the file is corrected. A reason never stops the Host serving or the other
Schedules firing. A Firing is not evidence that its Work finished.
Read the answer of a `research` Firing with `system research show --work <the Work of last>`. Those not handled yet are in
`system research list --topic <Schedule name> --handled no`; [mark each](work-and-clients.md#ask-for-research) once it was used.

Test for the optional `trouble` list, which is absent when empty.
[What each kind means and when it ends](../../packages/schedule/README.md#trouble) is in the package's README.

| Kind | What to do |
| --- | --- |
| `overrun` | Inspect `work` with `system work show --work <id>`; reduce the Question's scope or widen the cadence in settings. |
| `missed` | Check service logs and Host availability; keep the Host serving at due times. |
| `failing` | Inspect `work` and any `reason`; correct the Question or its Project, Workflow or Worker setup. |

Trouble clears, so it does not tell how a past period went. `system work report --since <time> --until <time>`
does, under [`dueTimes`](../../packages/api/README.md#the-schedules-of-the-report), from the
[record of due times](../../packages/schedule/README.md#the-record-of-due-times). An `unreported` above 0
means that the Host lost a due time without saying so: inspect `unreportedAt` against the service logs.

| Reason | What to do |
| --- | --- |
| The expression is refused | Correct `at` in settings; the Host applies it live. Use one systemd calendar expression, on macOS in [the form read there](../../packages/schedule/README.md#time-and-state). |
| The expression never elapses | Choose an expression with a future time in the machine's time zone. |
| `systemd-analyze` cannot run (Linux) | Install systemd's analysis tool and make it reachable on the Host's PATH. Calendar lookup is tried again. |
| The Question directory is missing | Create the named Project's `schedules/<name>/` directory and add its Questions. |
| The Question directory is empty | Add `.yml` Task files; other extensions are ignored. |
| A `.yml` entry is refused: not a file, not a YAML map, without a title, or with `round` beside the Schedule's | Correct or move the named entry; remove its `round` when the Schedule supplies one. The Schedule's other Questions are asked meanwhile, and the reason stays until a later Firing finds the entry repaired. |
| Admission is refused | Correct the Task, Project, Workflow or Worker availability named in the reason. The position stays: each Firing reads this same Question again and asks none that follows it, until it is admitted or its file is moved out of the directory. A refused retry is not asked again. |
| An admission has no certain receipt | Keep the state file: the pinned request is sent again under its original key. After the Schedule's `project` changes it is not: a Work already admitted is kept, otherwise the request is dropped. |
| The state file cannot be written | Repair what the reason names, such as the space or the permissions of `<Host home>/schedules/`. Nothing is submitted until then, and writing is tried again every second. |

See the [module boundaries](../architecture/component-boundaries.md) and
[recovery runbook](recovery-and-releases.md).
