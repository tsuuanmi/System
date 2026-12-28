---
name: verify
description: Use before claiming work is done, passing, fixed, merged, released, deployed or reproduced, before a commit, push or pull request, before reporting a number or finding, and before trusting a subagent's or worker's report.
---

# Verification before a claim

A claim rests only on **evidence**: something you produced in this turn, on the exact subject, that would have come out differently if the claim were false. A run from before your last edit or an agent's summary is none.

For **somebody else's work**, what a program recorded for the exact subject counts too, such as a Check of the commit, and, for a test that can fail, its row in the writer's [table of cases](../test/SKILL.md), read against the test. Open it, and run only what none of it covers.

## The gate

1. Name the claim and its exact subject: a working tree, a commit, a build, a version, a file.
2. Find its evidence: in `.agents/project.md` first, then in the table below.
3. Run it now, in full, on that subject. Read the exit code and the machine-readable result, not a summary line.
4. State the claim with its evidence, or what the evidence actually shows.

## Claim → evidence

| Claim | Evidence |
|---|---|
| A bug is fixed | The reproducing test: red without the fix, green with it |
| Tests, CI pass | The affected tests, then the project's suite, exit 0 on the current tree after a fresh build; a Worker inside a Work runs only the affected ones. For CI, the run of the exact commit |
| Builds, types, lint, docs | Each command exits 0 with the pinned toolchain; the docs describe each changed behaviour |
| Requirements met | Each requirement of the task, one by one, against its evidence; passing tests are not it |
| Merged | After a fetch, `git merge-base --is-ancestor <commit> origin/<branch>` exits 0 |
| Deployed, live | The running service reports that version, and its health check passes |
| An agent's work is done | Its diff, a reason for each changed test, and for each claim the evidence above or what stands for it |
| A number, a result | A fresh run with pinned versions, data and seed gives it within the stated tolerance |
| A source says X | The passage, read in the source and quoted with its locator |
| An automation works | A dry run, then a real run on a safe target with its outputs checked; a second run changes nothing more |

## The report

Give each claim with its command, run ID or source, and every failure by name, also one you did not cause. Under **Not verified** goes each check you did not run, and why, and each claim without evidence, such as "should pass".
