---
summary: What evidence makes one release candidate stable
related: ["[[docs/requirements/purpose]]", "[[docs/requirements/pass]]", "[[docs/architecture/development-phase]]", "[[docs/research/RES-0019-release-candidate-2027-01-03]]"]
---
# Stable release qualification

"Stable" refers to one pinned release candidate, and only to the uses and environments that were actually qualified. Tests, a run with stand-ins or a working install are not enough.

| Use | Required evidence |
| --- | --- |
| Development | A real bugfix, feature or maintenance change, with a regression check where one is feasible, the checks on the exact candidate and the joined result, and an authorized delivery |
| Engineering | One named running system. Its limits are written and merged before the run, then measured on the pinned version over the agreed window; injected faults show how it recovers. A limit that was not measured is not met. The result holds only for the system it names |
| Research from sources | A report with checked citations, and a review that says what the evidence establishes and what not |
| Research by analysis | Versioned code, result and finding; the approved Host reproduces the result from the pinned inputs, which stay in their approved place |

## Two levels

| Level | What it claims |
| --- | --- |
| Release candidate | One pinned commit passed gates 1 to 3 and 48 hours of real use without an open blocker |
| Stable | The last pinned commit of the candidate, after 7 days in a row of real use without an open blocker, accepted at gate 4 |

A **fix** makes a new commit: repeat the gates it touches. The Operator decides whether the window starts again, on a written assessment of the fault and the fix, and the scope record holds the decision and its reason; until then the window does not count as passed. A **new feature** makes a new candidate. The 7 days are a choice for one Operator on one machine; a wider environment needs its own window. The scope record of the current candidate is [RES-0019](../research/RES-0019-release-candidate-2027-01-03.md).

A **blocker** is any of these in the qualified Workflows:

- a lost record or lost evidence;
- an outside effect that was doubled or not authorized;
- a stale Verdict taken as current;
- a Host that does not come back by itself after a stop;
- a required Check that passes and fails on the same commit.

## Release gates

1. **Pin the scope before testing.** Record the candidate, allowed Workflows, environments, window, sample size, risks, pass criteria, blockers and who approves, and how to install, update, approve and diagnose. Record the exact model ID and program version of each Worker, and the date a website was tested. When one changes, qualify the part it affects again.
2. **Observe real use.** List the tasks before their results are known, with ordinary successes and at least one real failure with its repair, hold or recovery. Claim unattended operation only if it was tested.
3. **Exercise recovery and safety.** Run the [recovery cases](#recovery-cases) on the candidate. The sandbox counts only when a process inside it cannot reach the machine's container daemon, whose socket gives control of the machine. Record skipped checks.
4. **Review the evidence.** Record the exact Works, Artifacts, Verdicts, incidents, interventions, costs and unknowns. The Operator accepts the pinned release, not a moving branch.

## Recovery cases

After each case, read back the records, the final result and the outside effects. Nothing is lost and nothing is done twice. A step that the stop cut off may [run again once](../operations/recovery-and-releases.md#recover-safely), and a Work that ends failed for it is not lost: its record stays, with its evidence and the reason.

- Stop the Host just before and just after it records a finished step.
- Stop the Host while a Check runs.
- Read the records of the previous release with the new one.
- Interrupt an update, and make one fail after its switch.
- Move the branch while a release or a merge runs, and lose the answer to a push.
- Go back to the previous release while a Work is unfinished, then update again. The update [waits until no Work is](../operations/update.md) and only then switches.
- Deliver the same request or signal twice.

## The sandbox

This is the sandbox of the Workers' commands and of the Check, not the framework's `sandbox` row.

| For | What holds |
| --- | --- |
| Now | A setting, off by default. The Host that carries this repository's Works has it on |
| A release candidate | Its scope record says whether it is on. It counts as evidence only as gate 3 says |
| Stable | On, and proven in the target environment by the real runs of [the condition](../architecture/development-phase.md#the-condition) |

## What does not qualify

A merge into `dev` is no release. No candidate is stable while the [full set of Checks](../architecture/development-phase.md#the-full-set-of-checks) does not count as on. Ten matched tasks with three runs a side are a pilot: a claim that one side is better needs a sample size calculated from their variation. Without it the claim covers only the Tasks that were run.
