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
use without a blocker, for Development?

This record is the scope that gate 1 asks for, decided by the operator. The method is that of the requirement. Every field of the scope is filled before the window starts; **"to come"** marks a result, which exists only once the candidate was tried.

## Scope

| Item of gate 1 | This candidate |
| --- | --- |
| Candidate | `248c30a1fbd474f333c2a889fe24f5cf80ffeb9a`, release 37, installed on all three machines on 2026-12-31 at 11:33 UTC, which serves at the start: the first commit of the window. [Releases may be installed in it](#releases-in-the-window). |
| Use cases | Development alone, with the evidence that [the requirement](../requirements/requirements.md#what-a-result-must-show) asks for it. Research from sources and Operations are not part of the claim. Research goes on being developed in the window, and that development waits for nothing. |
| Allowed Workflows | `development` serves the use case. `review` and `investigate` serve it too and are used; they are no claim of their own. `research`, `operations` and `attest` are not part. |
| Supported environment | One operator and one Host on Linux, with the two Linux machines of [the three](#the-three-machines); [a Host on macOS is not supported yet](../operations/add-a-machine.md#on-a-mac). The cloud is not part. |
| Sandbox | On, for the commands of the Claude Code and Codex Workers and for the Check ([what holds](../architecture/development-phase.md#the-condition)). |
| Observation window | 48 hours for the candidate level, from 2026-12-31T17:00Z, which is 1 January 2027, 00:00 at the operator's place, to 2027-01-02T17:00Z. A release does not start them again. A blocker in the days: the operator judges whether they start again ([the requirement](../requirements/requirements.md#two-levels)). A new start moves the dates; this record keeps its name. The candidate goes on to 7 days, to 2027-01-07T17:00Z, for the stable level, which this record does not claim. |
| Sample size | [10 real Development tasks](#the-ten-tasks): four listed before the window starts, and six that the order of their admission chooses. |
| Risks | [Below](#known-risks). The operator agreed to those listed. |
| Pass criteria | Gates 1 to 3, the whole window without a blocker, and [the mark of the ten tasks](#the-ten-tasks). |
| Blockers | Those of [the requirement](../requirements/requirements.md#two-levels), with none added and none taken out. |
| Who approves | The operator accepts the result, for [the exact commit the claim is for](#releases-in-the-window). |
| Installation | [Install the Host](../operations/install.md) |
| Update and way back | [Update and go back](../operations/update.md) |
| Approval | [Record an operator's answer](../operations/work-and-clients.md#record-an-operators-answer) |
| Diagnosis | [When something fails](../operations/when-something-fails.md) and [after a restart](../operations/run-the-host.md#what-a-restart-does-to-running-works) |

The claim is that of a release candidate, not of a stable release. It claims nothing about unattended operation.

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
| Mac, no Host | Only the website Workers of research, which take no part | macOS |

### Workers and their versions

Gate 1 asks for the exact model ID and CLI version of each Worker, and for the date on which a
website was tested. A row whose Worker does not take part says so before the start and
needs nothing else. Where a website gives no exact model ID, its field says that.

| Worker | Takes part | Exact model ID | CLI version at the start of the window, or date tested |
| --- | --- | --- | --- |
| Claude Code | Yes | `claude-opus-5-6` for `frontier`, `claude-sonnet-5-6` for `standard` | 2.1.358 |
| Codex | From 5 January 2027, when its quota returns | `gpt-6.2-sol` for `frontier` and `standard`, `gpt-6-luna` for `economy` | 0.171.0 |
| Gemini, ChatGPT, Muse, Kimi and DeepSeek websites, and Antigravity | No | | |

Both CLIs, Claude Code and Codex, may be updated during the window. Each change of a version is written here, below the table, with its time; each task keeps the version that ran it; and what the change affects is [qualified again](../requirements/requirements.md#release-gates).

## The ten tasks

Ten Development tasks count. **At least 7 of the 10 must be accepted**, as agreed on 2026-12-25.

| Task | What is asked | Release that served it |
| --- | --- | --- |
| 1 | A bug fix in System. | to come |
| 2 | A change of behaviour in System. | to come |
| 3 | A change to a document of another project. | to come |
| 4 | A bug fix in another project. | to come |
| 5 to 10 | Six more, taken by order. | to come |

- **The six:** the first six other `development` Works for a real change of code, in any repository the operator approved, in the order of their admission from 2026-12-31T17:00Z on. If fewer than six are admitted in the window, each missing task counts as not accepted.
- **Not counted:** a repair, which belongs to its first Work; a change to documents only, task 3 apart; and a Work that the self-repair loop starts.
- **No choice by result:** none is chosen or left out for its result. A task that fails, or is cancelled after it ran, stays in the count, and so does a listed task that is not submitted.
- **Accepted:** the result is what [the requirement](../requirements/requirements.md#what-a-result-must-show) asks of Development; it passes the Check; no important finding is left in a review where its Task asks for one; it took at most two repairs; and it is merged.

A task that may not be published is described without naming a private project.

Gate 2 also asks for at least one real failure with its repair, hold or recovery. A repair of a
task's own result is such a case and installs nothing; a repair of System is a new
commit, [installed as the requirement says](../requirements/requirements.md#two-levels).

## The Operations run

One Work of the [`operations`](../operations/judge-a-running-system.md) Workflow on the case
`packages/schedule/cases/schedules.yml` is made and its result is told. **It does not count**, neither among the ten
tasks nor in the claim: it measures the Schedules of Research, which may change in the window.

- **Window:** from 2026-12-31T17:00Z to 2027-01-06T17:00Z: six days.
- **Submitted:** on 7 January at the operator's place, at the commit that served at the end of this window.
- **Told:** with each release that served in the window and the number of Questions that ended. The limits are those of the case at the first commit of the window, none loosened, and the case and its files are to be unchanged where the Work reads them. The run does not hold when the Host served a commit that [the releases of the window](#releases-in-the-window) do not list; no program compares the two.
- **Read with care:** with about 48 Questions expected, one without a result or three failed first Works break a percent limit. The case restarts scratch Hosts, not the installed one, so a met limit `recovery` says nothing of the installed Host.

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

## Limits

This record holds no result of the candidate. The Works, Artifacts, Verdicts, incidents, interventions
and costs that gate 4 asks for are to come.

The claim is justified only when all of these hold:

- every field of the scope was filled before the window started;
- each recovery case was exercised on the candidate, and again after a release that touches it, with nothing lost and nothing done twice. A case
  that is only named as a limit of the result does not justify the claim;
- the ten tasks were judged and met [their mark](#the-ten-tasks), and gate 2 has its real failure with the repair, hold or recovery;
- the window ended without a blocker;
- each task and measure names the release that served it;
- the operator accepted the result for the exact commit the claim is for.
