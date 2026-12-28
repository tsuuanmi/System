---
summary: What evidence makes one release candidate stable
related: ["[[docs/decisions/ADR-0009-development-phase]]", "[[docs/requirements/purpose]]", "[[docs/architecture/system-architecture]]", "[[docs/research/RES-0019-release-candidate-2027-01-03]]"]
---

# Stable release qualification

“Stable” refers to one pinned release candidate and only the use cases and environments actually qualified. Passing unit tests, a mock workflow or an installation check is not enough.

| Use case | Required evidence |
| --- | --- |
| Development | A real bugfix, feature or maintenance change; an appropriate regression or negative check where feasible; required checks on the exact candidate and integrated result; authorized delivery. |
| Engineering | One named running system. Its limits are written and merged before the run, then measured on the pinned version over the agreed window; injected faults show how it recovers. Each limit is met, broken or not measured, and a limit that was not measured is not met. |
| Research from sources | A report with source provenance and checked citations; review of the exact report states what the evidence establishes and what it does not. |
| Research by analysis | Versioned code, result and finding; the approved Host reproduces the result using the pinned inputs. Sensitive inputs stay in their approved location. |

An Engineering result holds only for the system it names, not for another deployment or a production pipeline.

## Two levels

| Level | What it claims |
| --- | --- |
| Release candidate | One pinned commit that passed gates 1 to 3 and 48 hours of real use without an open blocker. |
| Stable | The last pinned commit of the candidate after 7 consecutive days of real use without an open blocker, accepted at gate 4. |

A fix makes a new commit: repeat the gates it touches. Whether the window starts
again depends on the fault: the operator decides it on a written assessment (what
the fault did, what the fix touches), which the scope record holds with the reason,
and until then the window does not count as passed. The claim is for the last pinned
commit, and the scope record names the fixes of the window.
A new feature makes a new candidate, which passes every gate again. The 7 days
are a choice for one operator on one machine, not a figure taken from another
project. A wider environment needs its own window.

The scope record of the candidate of 2027-01-01 is
[RES-0019](../research/RES-0019-release-candidate-2027-01-03.md); its 7 days
begin that day, together with its 48 hours.

A **blocker** is any of these in the qualified workflows:

- a lost record or lost evidence;
- an external effect that was duplicated or not authorized;
- a stale Verdict accepted as current;
- a Host that does not come back by itself after a stop;
- a required Check that passes and fails on the same commit.

## Release gates

1. **Pin scope before testing.** Record the candidate, allowed workflows and supported environments. Agree on observation window, sample size, risks, pass criteria, blockers and who approves; document installation, update, approval and diagnosis. Record the external configuration too: the exact model ID and CLI version of each Worker, not an alias that moves, and for a website that cannot be pinned the date it was tested. When one of them changes, qualify the part it affects again.
2. **Observe real use.** Count admitted qualification tasks before knowing results. Include representative successes and at least one real failure with its repair, hold or recovery. Claim unattended operation only if it was tested within its authorization.
3. **Exercise recovery and safety.** Exercise the [recovery cases](#recovery-cases) on the candidate. A blocker disqualifies it until it is repaired and assessed. The sandbox counts only when a process inside it cannot reach the container daemon of the machine, whose socket gives control of the host. Record skipped checks and limitations of test coverage.
4. **Review the evidence.** Record exact Work, Artifacts and Verdicts, known incidents, interventions, costs and unknowns in a reviewable result. The operator accepts the pinned release, not a moving branch. If only one use case qualifies, name that limit instead of silently broadening the label.

## Recovery cases

After each case, read back the records, the final result and the external
effects: nothing is lost and nothing is done twice. A step that a stop of the
Host cut off, or whose end the Host did not record before it stopped, may
[run again once](../operations/recovery-and-releases.md#recover-safely): a Check on the
same candidate, a [citation step](../../packages/verification/docs/citations.md) or a
[program step](../operations/work-and-clients.md#judge-a-running-system) of an Engineering
Work on the same Worker, a review or repair step inside a `development` Work on any, any other step where another Worker offers it. Where none does, or
where the case does not let its faults run again, the step fails, and a Work that ends failed for it is submitted again.
What counts is that no Work, record, evidence or outside effect is lost, and no Work or
outside effect is doubled: a Work that ends failed this way is not lost, because its
record stays with the evidence it names and gives the reason.

- Stop the Host just before and just after it records a finished step.
- Stop the Host while a Check runs.
- Read the records of the previous release with the new one.
- Interrupt an update, and make one fail.
- Go back to the previous release with `system update --to` while a Work is unfinished, then update again.
  Where the unit runs the Host, the update [waits until no Work is](../operations/setup.md#update-and-go-back) and only
  then switches, so no Work is carried across the switch (`packages/host/tests/update.test.ts`; [which part it
  shows](../research/RES-0019-release-candidate-2027-01-03.md#recovery-cases)).
- Deliver the same request or signal twice.

## The sandbox

This is the sandbox of the Claude Code and Codex Workers' commands and of the Check, not the DSH `sandbox` row.

| For | What holds |
| --- | --- |
| Now | A setting, off by default. The Host that carries this repository's Works runs with it on ([ADR-0009](../decisions/ADR-0009-development-phase.md#decision)). |
| A release candidate | Its scope record says whether it is on; for the candidate of 2027-01-01 it is. It counts as evidence only as gate 3 says. |
| Stable | On, and verified in the target environment by the real runs of [the condition](../architecture/development-phase.md#the-condition). |

## Comparison with a single agent

Ten matched Tasks with three runs on each side are a pilot: they measure how much
results vary. A claim that one side is better needs a sample size calculated from
that variation. Without it, the claim covers only the Tasks that were run.

## What does not qualify

A merge into `dev` is not a release to `main`. No candidate qualifies as stable while the [full set of Checks](../architecture/development-phase.md#the-full-set-of-checks) does not count as on. [Its condition](../architecture/development-phase.md#the-condition) asks for the `verifiers` row and for the sandbox that confines the Workers' commands and the Check, verified in the target environment by real runs, but not for the DSH `sandbox` row; meeting it is not qualification by itself. No candidate is qualified by this document.
