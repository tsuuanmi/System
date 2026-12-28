---
id: RES-0019
status: active
date: 2026-12-26
summary: What the release candidate of 2027-01-01 will claim, how it is judged and what is not proven yet, written before its window starts; it holds no result of the candidate.
related: ["[[docs/requirements/stability]]", "[[docs/requirements/pass]]", "[[docs/decisions/ADR-0009-development-phase]]", "[[docs/architecture/component-boundaries]]", "[[docs/operations/recovery-and-releases]]"]
---

# Release candidate of 1 January 2027

## Question

Does one pinned commit of System pass gates 1 to 3 of
[Stable release qualification](../requirements/stability.md#release-gates) and 48 hours of real
use without a blocker, for Development, for Research from sources and for Engineering of one named
system, the Schedules of System's own Host? The answer for Engineering
[comes after those 48 hours](#the-engineering-task).

This record is the scope that gate 1 asks for. The method is that of the stability requirement;
what is here is only what is particular to this candidate. The scope is the operator's decision of
2026-12-25, and of 2026-12-26 for Engineering and for how the ten tasks divide. Two marks tell apart
what is missing; neither is a result or a default:

- **"Not recorded"** is a field of the scope that nobody has written down yet. Whoever coordinates the
  candidate fills each one before the window starts. One still open at the start leaves gate 1 unmet.
- **"To come"** is a result, which exists only once the candidate was tried. It may be open at the
  start, and the claim waits for it.

## Scope

| Item of gate 1 | This candidate |
| --- | --- |
| Candidate | One commit. Its hash: not recorded. |
| Use cases | Development, Research from sources, and Engineering for one system alone: the unattended Schedules of the Host, by the case `packages/schedule/cases/schedules.yml`. Each with the evidence that [the requirement](../requirements/stability.md) asks for it, which also says that an Engineering result holds only for the system it names. Not Research by analysis. |
| Allowed Workflows | `development`, `research` and `engineering` [serve these use cases](../requirements/purpose.md#target-outcomes). Whether others, such as `review`, `investigate` or `attest`, belong to the claim: not recorded. |
| Supported environment | One operator and one Host on Linux; [a Host on macOS is not supported yet](../operations/recovery-and-releases.md#what-has-been-tried). The versions of the distribution, kernel, Node, git, bubblewrap and systemd: not recorded. |
| Sandbox | On, for the commands of the Claude Code and Codex Workers and for the Check ([what holds](../requirements/stability.md#the-sandbox)). |
| Observation window | 48 hours, from 1 to 3 January 2027. The hour it starts: not recorded. What a repair repeats, and whether it starts the window again: [the requirement](../requirements/stability.md#two-levels). A new start moves the dates; this record keeps its name. The candidate goes on to 7 days, from 1 to 8 January 2027, for the stable level, which this record does not claim. The Engineering task has [a window of its own](#the-engineering-task), which begins no later than the 48 hours and ends before those 7 days do. |
| Sample size | 10 real tasks, [listed before the window starts](#the-ten-tasks). |
| Risks | [Below](#known-risks). That the operator agreed to them: not recorded. |
| Pass criteria | Gates 1 to 3, the whole window without a blocker, and each of the 10 tasks judged by the evidence its use case asks for. At least 7 of the 10 must be accepted, as agreed on 2026-12-25. |
| Blockers | Those of [the requirement](../requirements/stability.md#two-levels), with none added and none taken out. |
| Who approves | The operator accepts the result, for the pinned commit. |
| Installation | [Install the Host](../operations/setup.md#install-the-host) |
| Update and way back | [Update and go back](../operations/setup.md#update-and-go-back) |
| Approval | [Record an operator's answer](../operations/work-and-clients.md#record-an-operators-answer) |
| Diagnosis | [When something fails](../operations/setup.md#when-something-fails) and [Recover safely](../operations/recovery-and-releases.md#recover-safely) |

The claim is that of a release candidate, not of a stable release. Of unattended operation, which
gate 2 lets a candidate claim only when it was tested, it covers no more than what the case measures
of the Schedules.

### Workers and their versions

Gate 1 asks for the exact model ID and CLI version of each Worker, and for the date on which a
website was tested, which is to come. A row whose Worker does not take part says so before the start and
needs nothing else. Where a website gives no exact model ID, its field says that.

| Worker | Takes part | Exact model ID | CLI version, or date tested |
| --- | --- | --- | --- |
| Claude Code | not recorded | not recorded | not recorded |
| Codex | not recorded | not recorded | not recorded |
| Gemini website | not recorded | not recorded | to come |
| ChatGPT website | not recorded | not recorded | to come |
| DeepSeek website | not recorded | not recorded | to come |
| Kimi website | not recorded | not recorded | to come |
| Muse website | not recorded | not recorded | to come |

## The ten tasks

Each is a real task, listed here before the window starts, so that none is chosen or left out for
its result. A task that fails or is not submitted stays in the list and in the count of 10. A task
that may not be published is described without naming a private project. The 10 divide into
4 of Development, 1 of Engineering and 5 of Research from sources.

| Task | Use case | What is asked |
| --- | --- | --- |
| 1 | Development | not recorded |
| 2 | Development | not recorded |
| 3 | Development | not recorded |
| 4 | Development | not recorded |
| 5 | Engineering | Whether the Schedules of the Host keep the seven limits of their case: [the Engineering task](#the-engineering-task). |
| 6 | Research from sources | not recorded |
| 7 | Research from sources | not recorded |
| 8 | Research from sources | not recorded |
| 9 | Research from sources | not recorded |
| 10 | Research from sources | not recorded |

Gate 2 also asks for at least one real failure with its repair, hold or recovery. A repair of a
task's own result is such a case and leaves the candidate as it is; a repair of System is a new
commit, [treated as the requirement says](../requirements/stability.md#two-levels).

### The Engineering task

Task 5 is one Work of the [`engineering`](../operations/work-and-clients.md#judge-a-running-system)
Workflow on the case `packages/schedule/cases/schedules.yml`.

- **Window:** from 2026-12-31T17:00Z, which is 1 January, 00:00 at the operator's place, to
  2027-01-06T17:00Z: six days.
- **Submitted:** on 7 January at the operator's place, once the window is over, at the commit of the
  candidate. When a repair makes a new commit inside the window, what the run still counts for is
  decided [as the requirement says](../requirements/stability.md#two-levels).
- **Accepted:** when the case holds, with every limit measured and met
  ([what a pass is](../requirements/pass.md#engineering)). The limits are those the case has at the
  commit of the candidate, where the Work reads them; they are in `dev` already, and none is loosened
  for this run.
- **What the requirement adds:** an Engineering result is measured
  [on the pinned version](../requirements/stability.md). So the candidate is pinned, and the installed
  Host serves it, before 2026-12-31T17:00Z, also when the 48 hours start later. A run does not count for
  task 5 when the commit that the installed Host served in the window is another than the commit of the
  candidate, a repair as above excepted; no program compares these two, so whoever judges task 5 does.

**The result comes after the first 48 hours, inside the 7 days. A claim about the first 48 hours alone
does not include it:** when it is made, task 5 has no result, and counts among the 10 as not accepted
yet.

The case ran whole on the installed Host three times before. None of these runs is a result of the
candidate, and the claim does not rest on them. The figures of each stand in the result of its Work.

- `w-9f681ac7ac981143`, 2026-12-22T14:00Z to 2026-12-23T13:30Z, over three releases: three limits broken
  (`unanswered` 5.6 percent, `first-failure` 6.1 percent, `growth` 1.42 GB a day), three met, and
  `unreported` not measured, because no record of due times existed when the window began. The case
  limited `growth` to 1 GB a day throughout that window, first as `cases/schedules.yml` and from commit
  `a16c0ec8` at its present path; commit `5223ea43`, 2026-12-23T14:12Z, after the window, made it 5.
- `w-a5ac63ce6b84c665`, 2026-12-23T13:20Z to 2026-12-24T03:50Z, at commit `63ba2b6`: all seven met, with
  439 Questions.
- `w-8414a9c0eb1d2f45`, 2026-12-25T18:00Z to 2026-12-26T00:00Z, at commit `bbd9a50d`: all seven met, with
  2 Questions, which is too few to judge.

## Recovery cases

Read on 2026-12-25 at commit `2a40e022`: the tests below were read for this record, not run for it.
They use stand-ins for the agent CLIs and the git host, and those of the update also for systemd and
the releases. The test of a kill just before or just after the record of a finished step, and the parts of
the update's test on `--to` that waits and on the update after it, are of 2026-12-26 and were run when they
were written. Gate 3 asks for the cases on the candidate itself: to come, for every case.

The cases are those of [the requirement](../requirements/stability.md#recovery-cases).

| Case | Test, or what would show it |
| --- | --- |
| Stop just before the Host records a finished step | `packages/host/tests/work.test.ts`, "a Host killed just before or just after the record of a finished step ends the Work once with one pull request, and only a step without its outcome runs again": killed by SIGKILL when the Worker of the change step had finished, right before the write of its outcome. The next Host records that Attempt as lost with its change, a second Account goes on from that change, and the Work ends with one result and one pull request. |
| Stop just after the Host records a finished step | Both in `packages/host/tests/work.test.ts`. After the change step, killed by SIGKILL once its outcome is recorded and before the Check starts: "a Host killed just before or just after the record of a finished step ends the Work once with one pull request, and only a step without its outcome runs again"; the change step does not run again. After the Check, killed once the commit is pushed and before its pull request is opened: "the Host publishes from Task and evidence once the Check passed, exposes CLI and MCP, repairs once and recovers between push and opening; a review by another Account reads the pull request at its head and stands in the one comment of the Host". |
| Stop while a Check runs | `packages/host/tests/work.test.ts`: stopped by SIGTERM, "a home has one Host: a second one does not start, and SIGTERM stops the first so that the next can, and carries on a Work whose git the same stop killed; a stop answers a waiting caller and cuts a Check, which runs again at the next start that serves, while a boot that does not serve leaves its record as it is; a stop that cannot finish ends at its limit"; killed by SIGKILL, "a command of an Attempt and of a Check that kills by name reaches no process of another Attempt, of a running Check or of the Host, and the next Host ends what a killed one left of them and removes the scratch directory of the Check". |
| Read the records of the previous release | `packages/host/tests/work.test.ts`, "a Host opens the store of the previous release: its Works, Attempts, Verdicts and Artifacts read as that release answered, and the Work it left running goes on". [What it does not show](../operations/recovery-and-releases.md#remake-the-store-of-the-previous-release), a store of real size among it, is shown by [opening a copy of the store](../operations/recovery-and-releases.md#open-a-copy-of-the-store) with the candidate: to come. |
| Interrupt an update | `packages/host/tests/update.test.ts`: during the boot trial, "an update that is ended during its boot trial leaves no copy of the settings, and the next one removes what a killed update left but nothing in use"; after the restart, the last part of "an update waits for the running Works, then restarts the Host on the new release; older releases are pruned, --to goes back, waits alike and is followed by an update forward, and an update that knows no release before, or finds no Host, removes none". |
| Make an update fail | `packages/host/tests/update.test.ts`, "an update that fails before its switch changes nothing: a silent Host, an install that fails, a release that does not boot or refuses the settings, a systemd that cannot be asked; one whose release does not serve, or whose unit starts another, goes back to the release the Host ran, not the one current names". |
| Go back while a Work is unfinished, then update again | `packages/host/tests/update.test.ts`, "an update waits for the running Works, then restarts the Host on the new release; older releases are pruned, --to goes back, waits alike and is followed by an update forward, and an update that knows no release before, or finds no Host, removes none": an update forward waits for a running Work, and so does `--to`, which switches and restarts the Host only once none runs. An update after `--to` goes to the newer release, and the Host answers from it. With real releases and records, the [rehearsed way back](../operations/recovery-and-releases.md#rehearse-the-way-back) from the candidate and an update after it: to come. |
| Deliver the same request twice | `packages/work/tests/work.test.ts`, "the same request finds its Work instead of admitting another, and one key cannot stand for two requests". |
| Deliver the same signal twice | For the due time of a Schedule, in parts. `packages/schedule/tests/schedule.test.ts` runs no Host: a stand-in takes the requests. There the same request arrives again, with its key, in "an uncertain admission resumes its saved request and key after restart; a refused retry is attempted only once"; the stand-in had made no Work for the earlier ones, so this does not show that a second arrival makes no second Work. In "a due time whose admission a kill cut off is handled once, whatever its request is answered" the first request never arrives. With scratch Hosts and stand-in Workers, `packages/schedule/tests/faults.test.ts`, "kills, fails and starves scratch Hosts, gives both limits a value with its source and leaves nothing behind", kills a Host that had admitted the Work of a due time and held back the receipt; the next Host has the request still pending, and no Firing is lost or carried out twice. |

## Known risks

- **The sandbox is no full wall.** With it on, a Worker's command can still read most of the disk, and
  the Check reaches the network unless its row closes it
  ([what stays reachable](../operations/setup.md#turn-the-sandbox-on-or-off)). So the tasks stay in
  approved workspaces that hold nothing sensitive.
- **The isolation is not verified in the target environment.** The runs that
  [the condition](../architecture/component-boundaries.md#full-checks-condition) asks for, the
  container daemon's socket among them, are to come. Until then the sandbox does not count at gate 3.
- **The Check leaves tests out**, the run of the real `claude` among them
  ([which](../architecture/component-boundaries.md#full-set-of-checks)).
- **The sample is small.** Ten tasks of one operator on one machine show nothing about a rate of failure.
- **The Engineering run has few Questions.** The report of `w-8414a9c0eb1d2f45` counts from its pace 48
  in six days and 56 in seven, as arithmetic and no forecast. The pace was higher in
  `w-a5ac63ce6b84c665`. What breaks a limit depends on how many Questions ended, at any pace. Among fewer
  than 50 that ended, one without a result breaks the limit of 2 percent (`unanswered`), and among fewer
  than 100, two do. Among fewer than 60, three failed first Works break that of 5 percent
  (`first-failure`). So one or two bad Questions can cost task 5 its acceptance, and limits that are met
  say little about a rate. The result is read with the number of Questions that ended, which the source
  of each percentage gives.
- **The Engineering run does not measure the recovery of the installed Host.** The case kills scratch
  Hosts and starts them again at once: 1.407 seconds in `w-8414a9c0eb1d2f45`, the longest of three
  kills. After a crash or a kill, systemd waits 60 seconds before it starts the installed Host again
  (`RestartSec` in `packages/host/src/unit.ts`), and the boot comes on top. So the real recovery takes
  longer than the 60 seconds that the limit `recovery` allows. A met limit does not show otherwise: it
  holds for a scratch Host started at once, and the result may not be cited for the installed one.
- **Models and websites change on their side.** A website cannot be pinned, and its result holds for the
  day it was tested.

## Limits

This record holds no result of the candidate. The Works, Artifacts, Verdicts, incidents, interventions
and costs that gate 4 asks for are to come, and those of the ten tasks only once the window has started.

The claim is justified only when all of these hold:

- every "not recorded" field was filled before the window started;
- each recovery case was exercised on the candidate, with nothing lost and nothing done twice. A case
  that is only named as a limit of the result does not justify the claim;
- each of the ten tasks was judged by the evidence its use case asks for, except task 5 in a claim about
  the first 48 hours alone, which says that the result for Engineering is to come; at least 7 of the
  10 were accepted, and gate 2 has its real failure with the repair, hold or recovery;
- the window ended without a blocker;
- the operator accepted the result for the pinned commit.
