---
summary: What System reuses, builds and leaves out, what a pass shows, and when a release is stable
---
# Requirements

## Reuse order

**Reuse** what does it already; **evaluate** quality, cost, verifiability; **integrate** behind a stable contract; **build** only what is missing; **replace** a part only when the better one passes the same task and criteria, with recovery and a way back kept.

## The order of the steps

A plan takes them before its Task is written.

1. **Question each requirement**: who asked, and what happens without it. Only the Operator drops theirs.
2. **Delete** before adding. Before deleting features, tests, data or protections, ask the Operator one question for them all; a change's [surplus](../../.agents/skills/test/SKILL.md#delete-the-surplus) needs none.
3. **Simplify** what is left.
4. **Make faster** the longest part, measured first.
5. **Automate last** what hands often did.

## Whole tasks first

Split a task only for independent parts, other expertise, access or checks, or a measured gain.

## Add on evidence

A correction needed twice becomes an instruction, and one broken again a check by a program. A part is added when a named Work failed for want of it, or it removes an [Operator act](../../GLOSSARY.md). Harm without a way back is prevented first.

## Logic has one home

New logic lives once, in the package that owns it, and is offered as an operation of [the table in `packages/api`](../../packages/api/README.md), so that MCP, the command line, the dashboard and the Schedules all use the same; no program beside the Host is added for what System can hold. The packages of System use `packages/api` as their typed client, and any other program asks the Host through the command line or MCP: where it lacks an operation, that operation is added. An SDK is made only when a program in another repository needs something that neither can give, such as following events as they come or bringing its own Worker, and that need came up twice.

## What a result must show

| Work | An accepted result |
| --- | --- |
| Development | A real change that behaves as asked, on the exact version delivered, with a regression check where feasible, evidence for every criterion, checks of the candidate and the joined result, each new test seen red on the code before, none that both passed and failed on one commit, documents whose commands work and whose rules are right, each refuted review finding counted, and an authorized delivery |
| Operations | One named system, no other. Its limits are merged before the run and measured over the agreed window on the pinned version, or on the [releases of the window](#two-levels), each named; injected faults show how it recovers. |
| Research from sources | Checked citations, counterevidence and limits, no point of the Task left out, each finding with its quotation, a conclusion other than "cannot tell", a review of what the evidence establishes. A `brainstorm` only proposes and never passes |
| Research by analysis | Versioned code, result and finding, which the approved Host reproduces from pinned inputs that stay in their approved place |

- **One subject:** judged again when it, criteria or environment changes.
- **Pass, fail or no verdict.** Missing, unreadable or unmeasured evidence gives none. A pass needs 0 conditions failed or unknown. `succeeded` is no pass.
- **Nobody judges their own result:** a program does, or another Account. One that wrote an older part of a change reviews it only when none that wrote nothing can. The installed release's rule judges a change, not the one it proposes; nothing enforces that.
- **Operations** also needs that no command failed, which a program checks, and what none does: the release that ran is the commit judged, or each one that ran is a named [release of the window](#two-levels); the case and its files are unchanged since the window began; the window is over, long enough, with enough samples; and each injected fault that took effect is listed.

## A stable release

Stable is a judgement that System works effectively, for the uses and environments qualified, not a stop of updates. None is stable while the [full set of Checks](../architecture/development-phase.md#the-full-set-of-checks) does not count as on.

### Two levels

- **Release candidate:** gates 1 to 3 and 48 hours of real use without an open blocker.
- **Stable:** 7 days in a row of real use without an open blocker, accepted at gate 4. Anything wider than one Operator and machine needs its own.

A release, also one with new behaviour, may be installed in a window without starting it again. Each needs the Operator's yes, a passing Check and a [rehearsal](../../.agents/skills/release/SKILL.md#3-rehearse-that-commit), and the gates it touches are repeated. The scope record lists the releases of the window: the one that serves at its start and each one installed in it. Each task and measure names the release that served it, and keeps its result when a later one is installed. A claim is for one exact commit, the one that serves when its window ends, and the Operator accepts that commit.

A **blocker** is a lost record or evidence; an outside effect doubled or not authorized; a stale Verdict taken as current; a Host that does not come back by itself after a stop; a required Check that passes and fails on one commit. When one is found in a window, the Operator decides, on a written assessment, whether the window starts again, and until then it has not passed; the scope record holds why. The scope record now is [RES-0019](../research/RES-0019-release-candidate-2027-01-03.md).

### Release gates

1. **Pin the scope before testing:** candidate (the commit that serves at the start), Workflows, environments, window, sample size, risks, pass criteria, blockers, who approves, how to install, update, approve and diagnose, the exact model ID and program version of each Worker, and the date a website was tested. When one changes, qualify again what it affects.
2. **Observe real use:** tasks listed before their results are known, ordinary successes and at least one real failure with its repair, hold or recovery. Claim unattended operation only if tested.
3. **Exercise recovery and safety** by the cases below. The sandbox counts only when a process inside tried and could not reach the socket of the machine's container daemon. Record skipped checks.
4. **Review the evidence:** Works, Artifacts, Verdicts, incidents, interventions, costs and unknowns. The Operator accepts the exact commit the claim is for.

### Recovery cases

After each, nothing is lost or done twice. A step cut off may [run once more](../operations/run-the-host.md#what-a-restart-does-to-running-works); a Work failed for it keeps its record.

- Stop the Host just before and after it records a finished step, and during a Check.
- Read the previous release's records with the new one.
- Interrupt an update; make one fail after its switch.
- Move the branch during a release or merge; lose the answer to a push.
- Go back while a Work is unfinished, then update again: it waits.
- Deliver the same request or signal twice.
