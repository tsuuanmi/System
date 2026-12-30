---
summary: What System reuses, builds and leaves out, what a pass of each Workflow shows, and when a release is stable
---
# Requirements

## Reuse order

**Reuse** what does it already; **evaluate** quality, cost and verifiability; **integrate** it behind a stable contract; **build** only what is missing; **replace** a part only when the better one passes the same criteria, with recovery and a way back kept.

## The order of the steps

1. **Question each requirement**: who asked, and what happens without it. Only the Operator drops theirs.
2. **Delete** before adding. Before deleting features, tests, data or protections, ask the Operator one question for them all; a change's [surplus](../../.agents/skills/test/SKILL.md#delete-the-surplus) needs none.
3. **Simplify** only what is left.
4. **Make faster** the longest part, measured first.
5. **Automate last** what was often done by hand.

## Whole tasks first

Split a task only when its parts are independent, need other expertise, access or checks, or measure better.

## Add on evidence

A correction needed twice becomes an instruction, and one broken again a check by a program. A part is added when a named Work failed for want of it, or when it removes an [Operator act](../../GLOSSARY.md). Harm that cannot be undone is prevented first.

## What a result must show

| Work | An accepted result |
| --- | --- |
| Development | A real change that behaves as asked, on the exact version delivered, with a regression check where feasible, evidence that holds for every criterion and its rows of the table of cases, the checks on the candidate and the joined result, no test that both passed and failed on one commit, each refuted review finding counted, and an authorized delivery |
| Operations | One running system. Its limits are merged before the run and measured on the pinned version over the agreed window; injected faults show how it recovers. It holds for that system alone |
| Research from sources | Checked citations, counterevidence and limits, no point of the Task left out, each finding with its quotation, a conclusion other than "cannot tell", a review of what the evidence establishes. A `brainstorm` only proposes and never passes |
| Research by analysis | Versioned code, result and finding, which the approved Host reproduces from pinned inputs that stay in their approved place |

- **One subject:** when it, criteria or environment changes, it is judged again.
- **Pass, fail or no verdict.** Missing, unreadable or unmeasured evidence gives none. A pass needs every condition met, 0 failed or unknown. `succeeded` says that steps ran and is no pass.
- **Nobody judges their own result:** a program does what it can, another Account the rest.
- **Operations** also needs: no command failed; the release that ran is the commit judged; the case and its files are unchanged since the window began; the window is over, long enough, with enough samples; and each injected fault that took effect is listed. No program checks these.

## A stable release

One pinned commit, for the uses and environments that were qualified. None is stable while the [full set of Checks](../architecture/development-phase.md#the-full-set-of-checks) does not count as on.

### Two levels

- **Release candidate:** gates 1 to 3 and 48 hours of real use without an open blocker.
- **Stable:** its last pinned commit, after 7 days in a row of real use without an open blocker, accepted at gate 4. Anything wider than one Operator on one machine needs its own window.

A **fix** makes a new commit: repeat the gates it touches. The Operator decides, on a written assessment, whether the window starts again; the scope record holds decision and reason, and until then it has not passed. A **new feature** makes a new candidate, now [RES-0019](../research/RES-0019-release-candidate-2027-01-03.md).

A **blocker** is a lost record or evidence; an outside effect doubled or not authorized; a stale Verdict taken as current; a Host that does not come back by itself after a stop; a required Check that passes and fails on one commit.

### Release gates

1. **Pin the scope before testing:** candidate, Workflows, environments, window, sample size, risks, pass criteria, blockers, who approves, how to install, update, approve and diagnose, the exact model ID and program version of each Worker, and the date a website was tested. When one changes, qualify again what it affects.
2. **Observe real use:** tasks listed before their results are known, with ordinary successes and at least one real failure with its repair, hold or recovery. Unattended operation is claimed only if tested.
3. **Exercise recovery and safety** by the cases below. The sandbox counts only when no process inside reaches the socket of the machine's container daemon. Record skipped checks.
4. **Review the evidence:** Works, Artifacts, Verdicts, incidents, interventions, costs and unknowns. The Operator accepts the pinned release.

### Recovery cases

After each, records, result and outside effects show nothing lost or done twice. A step cut off may [run once more](../operations/run-the-host.md#what-a-restart-does-to-running-works); a Work failed for it keeps its record.

- Stop the Host just before and just after it records a finished step, and while a Check runs.
- Read the records of the previous release with the new one.
- Interrupt an update, and make one fail after its switch.
- Move the branch while a release or a merge runs, and lose the answer to a push.
- Go back while a Work is unfinished, then update again: it waits until none is.
- Deliver the same request or signal twice.
