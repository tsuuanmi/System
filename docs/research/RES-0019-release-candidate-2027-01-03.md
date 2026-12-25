---
id: RES-0019
type: research
status: active
date: 2026-12-25
summary: What the release candidate of 2027-01-01 will claim, how it is judged and what is not proven yet, written before its window starts; it holds no result.
related: [requirements/stability, ADR-0009, architecture/component-boundaries, operations/recovery-and-releases]
---

# Release candidate of 1 January 2027

## Question

Does one pinned commit of System pass gates 1 to 3 of
[Stable release qualification](../requirements/stability.md#release-gates) and 48 hours of real
use without a blocker, for Development and for Research from sources?

This record is the scope that gate 1 asks for. The method is that of the stability requirement;
what is here is only what is particular to this candidate. The scope is the operator's decision of
2026-12-25. Two marks tell apart what is missing; neither is a result or a default:

- **"Not recorded"** is a field of the scope that nobody has written down yet. Whoever coordinates the
  candidate fills each one before the window starts. One still open at the start leaves gate 1 unmet.
- **"To come"** is a result, which exists only once the candidate was tried. It may be open at the
  start, and the claim waits for it.

## Scope

| Item of gate 1 | This candidate |
| --- | --- |
| Candidate | One commit. Its hash: not recorded. |
| Use cases | Development and Research from sources, with the evidence that [the requirement](../requirements/stability.md) asks for each. Not Engineering, and not Research by analysis. |
| Allowed Workflows | `development` and `research` [serve these use cases](../requirements/purpose.md#target-outcomes). Whether others, such as `review`, `investigate` or `attest`, belong to the claim: not recorded. |
| Supported environment | One operator and one Host on Linux; [a Host on macOS is not supported yet](../operations/recovery-and-releases.md#what-has-been-tried). The versions of the distribution, kernel, Node, git, bubblewrap and systemd: not recorded. |
| Sandbox | On, for the commands of the Claude Code and Codex Workers and for the Check ([what holds](../requirements/stability.md#the-sandbox)). |
| Observation window | 48 hours, from 1 to 3 January 2027. The hour it starts: not recorded. What a repair repeats, and whether it starts the window again: [the requirement](../requirements/stability.md#two-levels). A new start moves the dates; this record keeps its name. The candidate goes on to 7 days, from 1 to 8 January 2027, for the stable level, which this record does not claim. |
| Sample size | 10 real tasks, [listed before the window starts](#the-ten-tasks). |
| Risks | [Below](#known-risks). That the operator agreed to them: not recorded. |
| Pass criteria | Gates 1 to 3, the whole window without a blocker, and each of the 10 tasks judged by the evidence its use case asks for. How many of the 10 must be accepted: not recorded. |
| Blockers | Those of [the requirement](../requirements/stability.md#two-levels), with none added and none taken out. |
| Who approves | The operator accepts the result, for the pinned commit. |
| Installation | [Install the Host](../operations/setup.md#install-the-host) |
| Update and way back | [Update and go back](../operations/setup.md#update-and-go-back) |
| Approval | [Record an operator's answer](../operations/work-and-clients.md#record-an-operators-answer) |
| Diagnosis | [When something fails](../operations/setup.md#when-something-fails) and [Recover safely](../operations/recovery-and-releases.md#recover-safely) |

The claim is that of a release candidate, not of a stable release. It does not cover unattended
operation, which gate 2 lets a candidate claim only when it was tested.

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
that may not be published is described without naming a private project. How the 10 divide between
the two use cases: not recorded.

| Task | Use case | What is asked |
| --- | --- | --- |
| 1 | not recorded | not recorded |
| 2 | not recorded | not recorded |
| 3 | not recorded | not recorded |
| 4 | not recorded | not recorded |
| 5 | not recorded | not recorded |
| 6 | not recorded | not recorded |
| 7 | not recorded | not recorded |
| 8 | not recorded | not recorded |
| 9 | not recorded | not recorded |
| 10 | not recorded | not recorded |

Gate 2 also asks for at least one real failure with its repair, hold or recovery. A repair of a
task's own result is such a case and leaves the candidate as it is; a repair of System is a new
commit, [treated as the requirement says](../requirements/stability.md#two-levels).

## Recovery cases

Read on 2026-12-25 at commit `2a40e022`: the tests below were read for this record, not run for it.
They use stand-ins for the agent CLIs and the git host, and those of the update also for systemd and
the releases. Gate 3 asks for the cases on the candidate itself: to come, for every case.

The cases are those of [the requirement](../requirements/stability.md#recovery-cases).

| Case | Test, or what would show it |
| --- | --- |
| Stop just before the Host records a finished step | **Not shown.** A test that kills the Host after a Worker has finished and before the outcome is in the record, starts the next Host, and finds the Work whole with one result. The nearest kills the Host while the Worker still runs: `packages/host/tests/work.test.ts`, "a Host killed under a running Attempt settles it, replaces its Account in the same Work and publishes once". |
| Stop just after the Host records a finished step | For the last step, killed after the end of the Work is recorded and before its pull request is opened: `packages/host/tests/work.test.ts`, "the Host publishes from Task and evidence after ending, exposes CLI and MCP, repairs once and recovers between push and opening". For an earlier step: **not shown**. A test that kills the Host between the record of one step and the start of the next. |
| Stop while a Check runs | `packages/host/tests/work.test.ts`: stopped by SIGTERM, "a Check cut by a stop of the Host runs again at the next start that serves, and a boot that does not serve leaves its record as it is"; killed by SIGKILL, "a command of an Attempt and of a Check that kills by name reaches no process of another Attempt, of a running Check or of the Host, and the next Host ends what a killed one left of them and removes the scratch directory of the Check". |
| Read the records of the previous release | `packages/host/tests/work.test.ts`, "a Host opens the store of the previous release: its Works, Attempts, Verdicts and Artifacts read as that release answered, and the Work it left running goes on". [What it does not show](../operations/recovery-and-releases.md#remake-the-store-of-the-previous-release), a store of real size among it, is shown by [opening a copy of the store](../operations/recovery-and-releases.md#open-a-copy-of-the-store) with the candidate: to come. |
| Interrupt an update | `packages/host/tests/update.test.ts`: during the boot trial, "an update that is ended during its boot trial leaves no copy of the settings, and the next one removes what a killed update left but nothing in use"; after the restart, the last part of "an update waits for the running Works, then restarts the Host on the new release; older releases are pruned, --to goes back, and an update that knows no release before, or finds no Host, removes none". |
| Make an update fail | `packages/host/tests/update.test.ts`, "a release that does not boot is not switched to, nor one whose install fails or that refuses the settings, and one that boots but does not serve is switched back from". |
| Go back while a Work is unfinished, then update again | In parts, all in `packages/host/tests/update.test.ts`, "an update waits for the running Works, then restarts the Host on the new release; older releases are pruned, --to goes back, and an update that knows no release before, or finds no Host, removes none": an update forward waits for a running Work, and `--to` goes back with none running. `--to` waiting for a running Work: **not shown**. A run of that test's wait with `--to` would show it. An update to a serving release after going back: **not shown**, because the updates that follow `--to` there go only to releases whose Host never answers. An update after `--to` to a release that serves, with its Host answering from it, would show it. With real releases and records, the [rehearsed way back](../operations/recovery-and-releases.md#rehearse-the-way-back) from the candidate and an update after it: to come. |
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
- **Models and websites change on their side.** A website cannot be pinned, and its result holds for the
  day it was tested.

## Limits

This record holds no result. The Works, Artifacts, Verdicts, incidents, interventions and costs that
gate 4 asks for are to come, and those of the ten tasks only once the window has started.

The claim is justified only when all of these hold:

- every "not recorded" field was filled before the window started;
- each recovery case was exercised on the candidate, the parts marked "not shown" among them, with
  nothing lost and nothing done twice. A case that is only named as a limit of the result does not
  justify the claim;
- each of the ten tasks was judged by the evidence its use case asks for, as many were accepted as the
  pass criteria say, and gate 2 has its real failure with the repair, hold or recovery;
- the window ended without a blocker;
- the operator accepted the result for the pinned commit.
