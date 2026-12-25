---
type: operations
status: draft
summary: Qualify Host environments, authorize Accounts and Machines, and schedule without duplicate work.
decided-by: [ADR-0009]
related: [architecture/component-boundaries, governance/documentation]
---

# Execution and portability

A **client device** connects to System, a **Machine** supplies execution
resources, an **Account** is an authorized provider identity, and a **Worker**
executes with declared capabilities. Changing one does not grant access to the
others. The Host is the authority for Work regardless of where the client runs.

## Qualify the environment

1. Check platform prerequisites, writable durable storage, required tools and
   resources. Keep installable code apart from the Work and Artifact stores.
2. Check the transport and its authority boundary. Do not assume every cloud
   environment permits listening sockets, Unix sockets or a user service. MCP
   stdio is a client transport, not a Host lifetime guarantee. Report unsupported
   features rather than relabeling an experiment as a full Host.
3. Use a disposable workspace to prove intake, completion, exact evidence
   readback, restart recovery and denied unauthorized mutations. Report the
   release, platform, transport and which checks were actually exercised.

Dot Cloud and other managed environments need their own qualification. Prove
the transport, durable recovery and execution isolation independently. A working
MCP session does not qualify a managed Host or a candidate Check.

When using the [Development Profile](../architecture/component-boundaries.md#profile-and-the-development-phase),
run Work only in approved workspaces that hold nothing sensitive: Workers and
candidate Checks run without a sandbox, with the operator's own access
([ADR-0009](../decisions/ADR-0009-development-phase.md)). Prove isolation on the
target environment before sensitive Work.

## Admit execution resources

- Match capability, data locality, authorization, available slots and budget.
  Report unknown quota and account health explicitly. Quota, entitlement or
  connectivity failures are not authority to circumvent provider controls.
- Keep credentials and browser profiles with approved administration; exposed
  inventory is status, not secrets or permission to enroll a device. Test
  unfamiliar runtimes with synthetic inputs before sending real material.
- A disconnected or interrupted Attempt can still be running. Establish the
  attempt's status before reusing its capacity or assuming outputs survive a
  takeover. Do not treat queued Works or open tabs as proof of concurrent progress.

## Schedule as a Coordinator

For writing briefs, choosing cadence and retiring Questions, use
[Schedules and Questions](../../.agents/skills/research/schedules.md) of the `research` skill.
Commit settings and Question changes as described in
[Keep the Host home under version control](setup.md#keep-the-host-home-under-version-control).

A Schedule is a Coordinator under rules the operator approved beforehand. The
Host's [`schedule` row](../../packages/schedule/README.md) asks one Topic's Questions,
or those of several Topics, in order, for one Project, through the same admission as `work.submit`.

**Declare.** In `<Host home>/cordis.patch.yml`, set the row's whole configuration:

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
with a new one, and rest and wake Questions. The page writes the same Question files as a hand does, below.

The Project must be an approved workspace of this Host. `round`, `tier` and `reports` are
optional; a Round needs the Project's pull request destination, and `reports` is [how many reports](work-and-clients.md#ask-for-research)
each research asks for. An edited number holds from the next Firing; a retry keeps the number of its first try.
A Schedule name is unique, 1 to 40 lowercase letters or digits with
single hyphens. Unknown keys, duplicate names and missing `name`, `project`,
`workflow` or `at` refuse the row with the Schedule named. Settings are read at
Host startup and the running Host applies edits to the `schedule` row's config
within a few seconds; the Profile's default list is empty. The
[host package](../../packages/host/README.md#edits-while-the-host-serves) says which
edits of other rows wait for a restart; `host.status.settings.pendingRestart` names
them. A refused Schedule config or invalid YAML leaves the active Schedules
running; `host.status.settings.reason` names the refusal until the file is fixed.

**Write Questions.** Put `.yml` Task files of that Workflow in
`<Host home>/projects/System/schedules/system-dependencies/`. Names determine
order, and [the rule of a Question file](../../packages/schedule/README.md#settings-and-questions)
says which entries count. Names of the form `<topic>--<question>.yml` let one Schedule carry many Topics
whose results go to files ([reports](../../packages/reports/README.md)). At each Firing the Host rereads the files and asks the first name after the
last admitted Question, starting again after the last. New or changed files need
no restart. A Schedule's `round` is written into each Task: its Question files
must not hold `round` themselves. To try a Question by hand, use
`system work submit --workflow research --project System --task <file>`.
For a hand trial that should post on a Round, submit a separate Task file with
that `round` in it.

**A Firing.** The Host waits for the time systemd reports for `at` in the machine's
time zone. It submits with the Schedule's Project, Workflow, tier and number of reports under
`schedule/<name>/<firing>`, storing the whole request before admission. A matching
receipt moves the position. An uncertain answer keeps the request and key, so
sending it again finds the same Work. An uncertain admission is tried again
after a minute. While the last Work, a retry included, is
running, a due Firing is skipped with nothing queued. A failed Work's Question is
asked once more at once under `schedule/<name>/<firing>/retry`, using the same
pinned Task. A failed retry starts nothing further; the next Firing asks the next
Question. Work outcomes and times are checked every second.

The next time is kept in `<Host home>/schedules/<name>.json`. A Host returning
after that time fires once for what it missed, however many times elapsed, and
then asks systemd for its next time. A Schedule first seen waits for its first
time. A changed `at` takes effect live: the stored time is discarded
without a Firing for the earlier expression, and systemd supplies the new time.
A stored time without its expression is discarded too; the position, last Work
and pending request stay. A failed calendar lookup is tried again after a minute.
The waits after calendar or uncertain admission errors are kept in memory, so a
restart tries at once. They do not delay a failed Work's retry or other Schedules.
Adding or removing a Schedule also takes effect live; removal leaves its state file.
System writes only changed state in its home and makes no units. Keep a name's state;
to start over use a new name, since old firing keys still find their Works.

**Read status.** `system host status` gives `schedules`: each name, `nextAt` when
known, `last` with the Work ID, its current status and whether it was a retry, and
a reason when there is one. The reason of a refused Question or admission stands until a Firing is admitted, also
after the file is corrected. A reason never stops the Host serving or the other
Schedules firing. A Firing is not evidence that its Work finished.

Test for the optional `trouble` list to find missed Firings, overruns and repeated
failures. It is absent when empty and survives a Host restart. Each item has a
`kind`, `since` in UTC, a one-line `message` and the related `work`; `count`
applies only to overruns and failing Questions.

| Kind | Meaning and when it ends | What to do |
| --- | --- | --- |
| `overrun` | At least two consecutive due times were skipped while the last Work ran. `since` is the first skipped time; `count` is the number skipped. One skip alone is not trouble. It clears on the next admitted Firing. | Inspect `work` with `system work show --work <id>`; reduce the Question's scope or widen the cadence in settings. |
| `missed` | A Firing's due time passed before the Host started serving, as during Host downtime, and it was made more than one minute late. A delay while it serves, as behind an uncertain admission or across an edit of the settings, is not missed. `since` is its due time; the count of missed times is not given here. It clears when the next on-time Firing is admitted, not on a retry. | Check service logs and Host availability; keep the Host serving at due times. |
| `failing` | A Question's Work and retry failed, or its retry was refused. `count` counts consecutive Questions ending so; `since` is when the streak was first observed. A running retry adds no failure, and neither a successful retry nor a failure in a Project the Schedule no longer names is counted. It clears when a Question's Work succeeds, including its retry. | Inspect `work` and any `reason`; correct the Question or its Project, Workflow or Worker setup. |

Trouble clears, so it does not tell how a past period went. The state file also
records each due time that was missed or skipped and why, for at least 31 days unless there are more than
1,000 entries. `system work report --since <time> --until <time>` shows those of a
period under [`dueTimes`](../../packages/api/README.md#the-schedules-of-the-report): the `gaps`, and
`unreported`, the due times that have neither a Work nor a record. An `unreported` above 0
means that the Host lost a due time without saying so: inspect `unreportedAt` against the
service logs. The [kinds and limits](../../packages/schedule/README.md#the-record-of-due-times)
are in the package's README.

| Reason | What to do |
| --- | --- |
| systemd refuses the expression | Correct `at` in settings; the Host applies it live. Use one systemd calendar expression. |
| The expression never elapses | Choose an expression with a future time in the machine's time zone. |
| `systemd-analyze` cannot run | Install systemd's analysis tool and make it reachable on the Host's PATH. Calendar lookup is tried again. |
| The Question directory is missing | Create the named Project's `schedules/<name>/` directory and add its Questions. |
| The Question directory is empty | Add `.yml` Task files; other extensions are ignored. |
| A `.yml` entry is refused: not a file, not a YAML map, without a title, or with `round` beside the Schedule's | Correct or move the named entry; remove its `round` when the Schedule supplies one. The Schedule's other Questions are asked meanwhile, and the reason stays until a later Firing finds the entry repaired. |
| Admission is refused | Correct the Task, Project, Workflow or Worker availability named in the reason. The position stays, and the next Firing reads the file again. A refused retry is not asked again. |
| An admission has no certain receipt | Keep the state file: the pinned request is sent again under its original key. After the Schedule's `project` changes it is not: a Work already admitted is kept, otherwise the request is dropped. |
| The state file cannot be written | Repair what the reason names, such as the space or the permissions of `<Host home>/schedules/`. Nothing is submitted until then, and writing is tried again every second. |

See the [module boundaries](../architecture/component-boundaries.md) and
[recovery runbook](recovery-and-releases.md).
