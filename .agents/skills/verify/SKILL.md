---
name: verify
description: Use before claiming work is done, passing, fixed, merged, released, deployed or reproduced, before a commit, push or pull request, before reporting a number or finding, and before trusting a subagent's or worker's report.
---

# Verification before a claim

A claim rests only on **evidence**: something you produced in this turn, on the exact subject - a working tree, a commit, a version, a file - that would have come out differently if the claim were false. A run from before your last edit or an agent's summary is none.

- **Where it is:** `.agents/project.md`, when there is one, names the evidence of each claim. Read the exit code and the machine-readable result, not a summary line.
- **Somebody else's work:** what a program recorded for the exact subject counts too, such as a Check of the commit, and, for a test that can fail, the writer's word of what turned it red, read against the test. Open it, and run only what none of it covers.
- **A Worker inside a Work** runs only the affected tests, not the project's whole suite.
- **Requirements met** is shown one by one; passing tests are not it.
- **Merged:** after a fetch, `git merge-base --is-ancestor <commit> origin/<branch>` exits 0.
- **A source says X:** the passage, read in the source and quoted with its locator.

Name every failure, also one you did not cause. Say which checks you did not run, and why, and which claims have no evidence.
