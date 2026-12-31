---
id: RES-0019
status: active
date: 2026-12-26
summary: What the release candidate of 2027-01-01 will claim, how it is judged and what is not proven yet, written before its window starts; it holds no result of the candidate.
---

# Release candidate of 1 January 2027

## Question

Does System, from [the first commit of the window](#releases-in-the-window) on, pass gates 1 to 3 of
[Stable release qualification](../requirements/requirements.md#release-gates) and 48 hours of real
use without a blocker, for Development, for Research from sources and for Operations of one named
system, the Schedules of System's own Host? The answer for Operations
[comes after those 48 hours](#the-operations-task).

This record is the scope that gate 1 asks for, decided by the operator. The method is that of the requirement. Every field of the scope is filled before the window starts; **"to come"** marks a result, which exists only once the candidate was tried.

## Scope

| Item of gate 1 | This candidate |
| --- | --- |
| Candidate | `248c30a1fbd474f333c2a889fe24f5cf80ffeb9a`, release 37, installed on all three machines on 2026-12-31 at 11:33 UTC, which serves at the start: the first commit of the window. [Releases may be installed in it](#releases-in-the-window). |
| Use cases | Development, Research from sources, and Operations for one system alone: the unattended Schedules of the Host, by the case `packages/schedule/cases/schedules.yml`, one run, part of the candidate since 2026-12-26. Each with the evidence that [the requirement](../requirements/requirements.md) asks for it, which also says that an Operations result holds only for the system it names. Not Research by analysis. |
| Allowed Workflows | `development`, `research` and `operations` [serve these use cases](../requirements/requirements.md#what-a-result-must-show). `review` and `investigate` serve them too and are used; they are no claim of their own. `attest` is not part. |
| Supported environment | One operator and one Host on Linux, on [three machines](#the-three-machines); [a Host on macOS is not supported yet](../operations/add-a-machine.md#on-a-mac). The cloud is not part. |
| Sandbox | On, for the commands of the Claude Code and Codex Workers and for the Check ([what holds](../architecture/development-phase.md#the-condition)). |
| Observation window | 48 hours for the candidate level, from 2026-12-31T17:00Z, which is 1 January 2027, 00:00 at the operator's place, to 2027-01-02T17:00Z. A release does not start them again. A blocker in the days: the operator judges whether they start again ([the requirement](../requirements/requirements.md#two-levels)). A new start moves the dates; this record keeps its name. The candidate goes on to 7 days, to 2027-01-07T17:00Z, for the stable level, which this record does not claim. The Operations task has [a window of its own](#the-operations-task), which begins no later than the 48 hours and ends before those 7 days do. |
| Sample size | 10 real tasks, [listed before the window starts](#the-ten-tasks). |
| Risks | [Below](#known-risks). The operator agreed to those listed. |
| Pass criteria | Gates 1 to 3, the whole window without a blocker, and each of the 10 tasks judged by the evidence its use case asks for. At least 7 of the 10 must be accepted, as agreed on 2026-12-25. |
| Blockers | Those of [the requirement](../requirements/requirements.md#two-levels), with none added and none taken out. |
| Who approves | The operator accepts the result, for [the exact commit the claim is for](#releases-in-the-window). |
| Installation | [Install the Host](../operations/install.md) |
| Update and way back | [Update and go back](../operations/update.md) |
| Approval | [Record an operator's answer](../operations/work-and-clients.md#record-an-operators-answer) |
| Diagnosis | [When something fails](../operations/when-something-fails.md) and [after a restart](../operations/run-the-host.md#what-a-restart-does-to-running-works) |

The claim is that of a release candidate, not of a stable release. Of unattended operation, which
gate 2 lets a candidate claim only when it was tested, it covers no more than what the case measures
of the Schedules.

### Releases in the window

[What a release in the window needs](../requirements/requirements.md#two-levels): the operator's yes, a passing Check and a rehearsal; the gates it touches are repeated. Each one is added here when it is installed.

| Time installed | Commit | What changed |
| --- | --- | --- |
| 2026-12-31T11:33Z, before the start at 17:00Z | `248c30a1fbd474f333c2a889fe24f5cf80ffeb9a` | The first commit of the window: release 37, on all three machines. New in it: the citation check finds more true quotations of papers of PubMed Central and joins no digits across a superscript, a session on the Host's machine reads the directions and reports of research and hands in what the operator said, and when nobody else is left, an Account that did not write the newest change may review it. |

A claim about the 48 hours is for the commit that serves at 2027-01-02T17:00Z; one about the 7 days, for the commit that serves at 2027-01-07T17:00Z. The operator accepts that exact commit. Every task and measure names the release that served it, each one where there were several.

### The three machines

| Machine | What runs there | Versions |
| --- | --- | --- |
| Linux server | The Host, development, reviews and Checks | Ubuntu 20.04.3, kernel 5.4.0-216, Node 24.22.3, git 2.55.0, bubblewrap 0.4.0, systemd 245 |
| Second Linux machine | Checks, and some development and review Attempts | Ubuntu 26.04.1, kernel 7.0.0-56, git 2.53.0, bubblewrap 0.11.1, systemd 259 |
| Mac, no Host | The website Workers of research, and no other Worker | macOS. After a power cut somebody has to unlock its disk before its Workers go on |

### Workers and their versions

Gate 1 asks for the exact model ID and CLI version of each Worker, and for the date on which a
website was tested. A row whose Worker does not take part says so before the start and
needs nothing else. Where a website gives no exact model ID, its field says that.

| Worker | Takes part | Exact model ID | CLI version, or date tested |
| --- | --- | --- | --- |
| Claude Code | Yes | `claude-opus-5-6` for `frontier`, `claude-sonnet-5-6` for `standard` | 2.1.358 |
| Codex | From 5 January 2027, when its quota returns | `gpt-6.2-sol` for `frontier` and `standard`, `gpt-6-luna` for `economy` | 0.171.0 |
| Gemini website | Yes | The website gives no exact ID | Tested 2026-12-31 |
| ChatGPT website | Yes | The website gives no exact ID; it is asked for `gpt-6-thinking:extended` | Tested 2026-12-31 |
| Muse website | Yes | The website gives no exact ID | Tested 2026-12-31 |
| Antigravity | Only as a stand-by that writes syntheses of public research | `gemini-4-neon-high` | 1.6.6, read on 2026-12-31. This CLI updates itself, last on 2026-12-30, and its updates are not switched off: the version of each Attempt is to be read again at the end of the window |
| Kimi website | No | | |
| DeepSeek website | No | | |

The test of each website Worker is a real Attempt of it that succeeded, on `42097d57685ea0dfbfd4817601e7742e750c313c` or the release before it; both are older than the candidate.

Updates of both CLIs, of Claude Code and Codex, are switched off until the end of 8 January 2027.

## The ten tasks

Each is a real task, listed here before the window starts, so that none is chosen or left out for
its result. A task that fails or is not submitted stays in the list and in the count of 10. A task
that may not be published is described without naming a private project. The 10 divide into
4 of Development, 1 of Operations and 5 of Research from sources.

| Task | Use case | What is asked | Release that served it |
| --- | --- | --- | --- |
| 1 | Development | A bug fix in System. | to come |
| 2 | Development | A change of behaviour in System. | to come |
| 3 | Operations | The run of operations: whether the Schedules of the running Host kept the written limits of their case ([the Operations task](#the-operations-task)). | to come |
| 4 | Development | A change to a document of another project. | to come |
| 5 | Development | A bug fix in another project. | to come |
| 6 | Research from sources | A question for outside sources, for System. | to come |
| 7 | Research from sources | A question for outside sources, for another project. | to come |
| 8 | Research from sources | A question for outside sources, for another project. | to come |
| 9 | Research from sources | A question for outside sources, for another project. | to come |
| 10 | Research from sources | A question for outside sources, for another project. | to come |

Tasks 7 to 10 are for three other projects between them.

Gate 2 also asks for at least one real failure with its repair, hold or recovery. A repair of a
task's own result is such a case and installs nothing; a repair of System is a new
commit, [installed as the requirement says](../requirements/requirements.md#two-levels).

### The Operations task

Task 3 is one Work of the [`operations`](../operations/judge-a-running-system.md)
Workflow on the case `packages/schedule/cases/schedules.yml`.

- **Window:** from 2026-12-31T17:00Z, which is 1 January, 00:00 at the operator's place, to
  2027-01-06T17:00Z: six days.
- **Submitted:** on 7 January at the operator's place, once the window is over, at the commit that
  served at the end of this window. Whoever judges it names each release that served in the window.
- **Accepted:** when the case holds, with every limit measured and met
  ([what a pass is](../requirements/requirements.md#what-a-result-must-show)). The limits are those the case has at the
  first commit of the window; they are in `dev` already, and none is loosened for this run. The Work
  reads them at the commit it is submitted at, so the case and its files are to be unchanged there.
- **What the requirement adds:** an Operations result is measured
  [on releases that are named](../requirements/requirements.md#two-levels). So the installed Host serves the
  first commit of the window before 2026-12-31T17:00Z, also when the 48 hours start later. A run does not
  count for task 3 when the installed Host served in the window a commit that
  [the releases of the window](#releases-in-the-window) do not list; no program compares the two, so
  whoever judges task 3 does.

**The result comes after the first 48 hours, inside the 7 days. A claim about the first 48 hours alone
does not include it:** when it is made, task 3 has no result, and counts among the 10 as not accepted
yet.

The case ran whole on the installed Host three times before, and the claim rests on none of them: `w-9f681ac7ac981143` broke three limits before the case and the Schedules were changed; `w-a5ac63ce6b84c665` met all seven with 439 Questions; `w-8414a9c0eb1d2f45` met all seven with 2 Questions, too few to judge.

## Recovery cases

Gate 3 asks for each of [the cases](../requirements/requirements.md#recovery-cases) on the candidate itself, and again where [a release touches it](#releases-in-the-window), while the tests use stand-ins: to come, for every one, with the commit it was shown on.

Each test is named by the beginning of its title. **"Not shown"** marks a part that no test shows.

| Case | Test, or what would show it |
| --- | --- |
| Stop just before, or just after, the Host records a finished step | `packages/host/tests/work.test.ts`: "a Host killed just before or just after the record of a finished step or of the outcome of the Check …"; between the push and the opening of a pull request, "the Host publishes once the Check passed, repairs once and recovers between push and opening …". A clean stop, not a kill, inside a review or repair step, `packages/work/tests/rounds.test.ts`: "a Host stopped in the review and in the repair goes on …". A Host killed around the record of the outcome of a review or repair step, of an integration or of a publication: not shown |
| Stop while a Check runs | `packages/host/tests/work.test.ts`: "a stop cuts a running Check, which runs again at the next start …" (SIGTERM), and "a command of an Attempt and of a Check that kills by name …" (the Host is killed, and the Check runs again). A Check on another machine, `packages/verification/tests/remote.test.ts`: "an abort stops the Check elsewhere; after a restart the settlement does too …", which stops the runner, not a whole Host. A Host killed under such a Check: not shown |
| Read the records of the previous release | `packages/host/tests/work.test.ts`: "a Host opens the store and the settings of the previous release …", with `packages/host/tests/store.test.ts`, "the store of the previous release holds every type of event …". [What they do not show](../operations/rehearse-a-release.md#remake-the-store-of-the-previous-release) is shown by [opening a copy of the store](../operations/rehearse-a-release.md#open-a-copy-of-the-store) with the candidate |
| Interrupt an update, or make one fail after its switch | `packages/host/tests/update.test.ts`, with stand-ins: "an update that is ended during its boot trial …" and, for a release that does not serve after the switch, "an update that fails before its switch changes nothing …". An update killed after its restart and run again: the test of the next row |
| Go back while a Work is unfinished, then update again: it waits | `packages/host/tests/update.test.ts`: "an update waits for the running Works … and --to goes back, also with a Work unfinished while the Host is stopped …", where a stand-in says that a Work runs. With real releases, the [rehearsed way back](../operations/rehearse-a-release.md#rehearse-the-way-back) reads the records; that the update forward waits there: not shown |
| Move the branch during a release or a merge | A merge, `packages/merge/tests/merge.test.ts`: "what changed after the answer of the gate is not merged, nor joined …", "what changed after the comment or the mark stops the merge …" and "a merge that GitHub clearly refused is told so …" (the head moves); for `dev`, "`dev` that is no longer green after the comment or the mark stops the merge …". A repair whose branch moved, `packages/work/tests/publishing.test.ts`: "publishing renders the pinned Task and inert Worker statements …". `dev` moving to a commit whose check is green after the gate answered: not shown. A release: the move of `main` is made by hand, not shown |
| Lose the answer to a push | `packages/work/tests/publishing.test.ts`: in "a publication records what became of its push and its pull request", "a push of a repair that arrived and never answers ends at the time limit …". For the first push of a Work, a Host killed after it: "the Host publishes once the Check passed …" of the first row. A first push that never answers: not shown. The push of `main` in a release is made by hand: not shown |
| Deliver the same request twice | `packages/work/tests/work.test.ts`: "the same request finds its Work instead of admitting another …" |
| Deliver the same signal twice | For the due time of a Schedule alone: `packages/schedule/tests/schedule.test.ts`, "a due time whose admission a kill cut off is handled once …", and `packages/schedule/tests/faults.test.ts`, "kills, fails and starves scratch Hosts …". Any other signal: not shown |

## Known risks

- **The isolation is not verified in the target environment.** A Claude Code Worker tried reads, writes and connections of [the condition](../architecture/development-phase.md#the-condition) on `42097d57685ea0dfbfd4817601e7742e750c313c`, a commit installed before release 36, on 2026-12-31, and none was reached. This record holds no such trial on the candidate. It was not tried from a Check, no press was sent to the dashboard, and no Codex Worker could try it, because its quota is used up until 5 January 2027. So the sandbox still does not count at gate 3.
- **The sample is small.** Ten tasks of one operator with one Host show nothing about a rate of failure.
- **The Operations run has few Questions**, about 48 in six days at the last pace. Among fewer than 50 that ended, one without a result breaks the limit of 2 percent (`unanswered`); among fewer than 60, three failed first Works break that of 5 percent (`first-failure`). So the result is read with the number of Questions that ended.
- **The Operations run does not measure the recovery of the installed Host.** The case restarts scratch Hosts at once. systemd waits 60 seconds before it starts the installed one again, so a met limit `recovery` may not be cited for it.

## Limits

This record holds no result of the candidate. The Works, Artifacts, Verdicts, incidents, interventions
and costs that gate 4 asks for are to come, and those of the ten tasks only once the window has started.

The claim is justified only when all of these hold:

- every field of the scope was filled before the window started;
- each recovery case was exercised on the candidate, and again after a release that touches it, with nothing lost and nothing done twice. A case
  that is only named as a limit of the result does not justify the claim;
- each of the ten tasks was judged by the evidence its use case asks for, except task 3 in a claim about
  the first 48 hours alone, which says that the result for Operations is to come; at least 7 of the
  10 were accepted, and gate 2 has its real failure with the repair, hold or recovery;
- the window ended without a blocker;
- each task and measure names the release that served it;
- the operator accepted the result for the exact commit the claim is for.
