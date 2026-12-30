---
name: test
description: Use before writing code that changes behaviour or fixes a bug, in any repository - an application, a library, a data or analysis pipeline, an automation script. In this repository, also use before adding or changing a test, and before calling a change done, to decide which tests exist and what to delete.
---

# Test first

A test you never saw **red** proves nothing. So it comes first, goes red for the reason you predicted, and only then does code turn it **green**.

Scope: any change a test can observe, also a script or a workflow file. No test comes first for prose and comments, a rename or move that existing tests hold, or an exploration thrown away before the first slice; say each in your report.

## 0. The project's profile

Test names use the words of the project's glossary, and tests respect its recorded decisions. Read `.agents/project.md` when there is one: its rules win over this skill. Else look for the commands and the tests in the agent instructions, the README and the CI configuration.

## 1. Baseline

1. A Worker stays in the worktree it was given. A session compares with the fetched upstream branch, isolates a change with the harness's own worktree tool, not `git worktree add`, and never nests worktrees.
2. Start from a clean tree, with the toolchain the project pins.
3. Name and run the tests of each module you change and of its callers. Report one already red by name and keep it out of your change.
4. Where the code has no tests, first write one that records what it does now, and see it red when you break that code.

## 2. List the cases, pick a slice and its seam

Before the first test, write a table of the cases, and keep it up to date. The finished table is part of your report: each row stands in the evidence of the requirement it proves, or of the nearest one.

| Rule or step | Case | Test that holds it | What turned it red: the missing code, or a break of the code |
|---|---|---|---|

- Each rule and step that the change adds or repairs has rows, and so has the existing behaviour at risk.
- Each such step has four more, for what is seen when: it fails or is cancelled halfway; its input is not of the form; there is more than the answer can hold, also as many small items; something else changes the same thing at the same time, arrives out of order or was left by an earlier run.
- Each limit, each number and each "only", "every" and "never" of the task has a row.
- A case that cannot happen, or that no test can hold, has the reason in place of the test.

Work in **vertical slices**: one behaviour, one test, its code, then the next; never every test first.

The test sits at a **seam**, the public boundary where the behaviour is observable: the narrowest that shows it. When it is unclear, agree it with the user first. A private helper gets no test. **Extend** a test that drives the seam; else **add one** to the file of that seam. A new test file is for a new seam.

## 3. Red

1. Name the production change that would make the test fail: a bug, not only a decision (a constant, the wording of a message, a private shape). For a script, config or document, run its consumer and assert the effect. A bug fix starts with a test that reproduces the bug.
2. Run only that test. **Red** means an assertion fails with the message you predicted, because the behaviour is missing. An import, syntax or type error, a missing fixture or a timeout is not red: fix it and run again. A test that passes at once tests existing behaviour: break that code once to see it red, or change the test.
3. Fill in the row. From here on the test is not weakened to reach green.

## 4. Green

1. Write the least code that turns the test green, without unasked behaviour, compatibility shims or new warnings.
2. Run the affected tests, then build, typecheck and lint where the project has them.
3. Update an existing test that pins behaviour you changed on purpose. Each one updated or deleted has a line `<path>: <reason>` in your result. Never edit one that pins an invariant you were told to keep.

## 5. Refactor

Only the code this slice touched.

Then break the code of each row once: a wrong constant or branch, an empty return, a missing side effect, no check for empty, malformed or unauthorized input, an off-by-one. What no test catches is a missing assertion: add it to that row's test, then stop.

## Delete the surplus

A file, an export or a branch earns its place by having a caller. On the diff and what it touched, delete:

- a test that no break turns red, or a skipped one; of two that go red for the same breaks, the one at the narrower seam;
- an export, function, option, config field or branch without a caller (`grep` its name; "for later" is not a caller);
- a file nothing imports, runs or links to;
- a comment or document line that restates another; commented-out code.

The guards of a boundary, such as a sandbox or a permission, stay even where they overlap, each with one test at the widest seam.

## Exercise the real thing

- Run real code through its seam, with real files and processes, and observe the result where a caller would. Rewrite at the seam a test that breaks on a refactor.
- An expected value is a literal, a hand-worked example, the specification or a published value, never one computed by the code under test or the same formula.
- A fake stands only for what is slow, external, paid or credentialed: a network API, email, the clock, randomness. Pass it in, keep one shared copy, mirror the full real shape, and assert nothing about the fake itself.
- When arguments, call order or count are the contract (a payment, an external API), assert them; give success, error and malformed input their own fixture.
- A method that only tests call lives in the test helpers.
- Assert exit codes, JSON, structured fields and files, not a tool's human-readable text.
- Each test owns its directory, ports, environment and state, and never touches the real repository, home or service, nor a real credential.
- Wait for a condition, not for a duration; pin the clock and the random seed.
- A missing prerequisite fails the test; a skip happens only behind an explicit, named switch.
- For automation, test the dry run, the real run, a second run that changes nothing more, and an interrupted run resumed. A step whose side effect is unknown after a failure (a payment, a push) is tested to stop and report, never to retry blindly.

## Defects and flaky tests

- A bug that escaped the tests is recorded, and ends in a guard that goes red with the fix reverted.
- **Flaky tests** are defects, fixed before new features, at their root cause: wait for a condition, pin the clock and the seed, isolate the state. When none can be found, delete the test, write why, record the defect and keep a deterministic test of the behaviour. A skip, a sleep or a retry until green hides the defect.

## Done when

Every row has its test or its reason, step 4.2 passes on the final tree, `git status` lists only files the change needs, and each claim is [verified](../verify/SKILL.md).
