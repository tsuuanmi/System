---
name: test
description: Use before writing code that changes behaviour or fixes a bug, in any repository - an application, a library, a data or analysis pipeline, an automation script. In this repository, also use before adding or changing a test, and before calling a change done, to decide which tests exist and what to delete.
---

# Test first

A test proves something only once you saw it **red**, by an assertion that fails with the message you predicted, because the behaviour is missing. A test that passes at once tests existing behaviour: break that code once to see it red.

No test comes first for prose, comments, a rename or move that existing tests hold, or an exploration you throw away; say each in your report.

## 1. Before you start

- `.agents/project.md`, when there is one, wins over this skill. Else find the commands and the tests in the agent instructions, the README and the CI configuration.
- Run the tests of each module you change and of its callers. Report one already red by name and keep it out of your change.
- Where the code has no tests, first write one that records what it does now.

## 2. List the cases, pick a slice and its seam

Before the first test, write a table of the cases, and keep it up to date. The finished table is part of your report: each row stands in the evidence of the requirement it proves, or of the nearest one.

| Rule or step | Case | Test that holds it | What turned it red: the missing code, or a break of the code |
|---|---|---|---|

- Each rule and step that the change adds or repairs has rows, and so has the existing behaviour at risk.
- Each such step has four more, for what is seen when: it fails or is cancelled halfway; its input is not of the form; there is more than the answer can hold, also as many small items; something else changes the same thing at the same time, arrives out of order or was left by an earlier run.
- Each limit, each number and each "only", "every" and "never" of the task has a row.
- A case that cannot happen, or that no test can hold, has the reason in place of the test.

One behaviour, one test, its code, then the next. The test sits at the narrowest public boundary that shows the behaviour. **Extend** a test that drives that seam; else **add one** to its file.

At the end break the code of each row once: a wrong constant or branch, an empty return, a missing side effect, no check for malformed or unauthorized input, an off-by-one. What no test catches is a missing assertion of that row's test.

An existing test that pins behaviour you changed on purpose is updated or deleted with a line `<path>: <reason>` in your result. Never edit one that pins an invariant you were told to keep, nor weaken one to reach green.

## Delete the surplus

On the diff and what it touched, delete:

- a test that no break turns red, or a skipped one; of two that go red for the same breaks, the one at the narrower seam;
- an export, function, option, config field or branch without a caller (`grep` its name; "for later" is not a caller);
- a file nothing imports, runs or links to;
- a comment or document line that restates another; commented-out code.

The guards of a boundary, such as a sandbox or a permission, stay even where they overlap, each with one test at the widest seam.

## What a test may be

- Real code, files and processes. A fake stands only for what is slow, external, paid or credentialed; it mirrors the full real shape.
- An expected value is a literal, a hand-worked example or a published value, never one computed by the code under test.
- Each test owns its directory, ports and environment, and never touches the real repository, home or service, nor a real credential.
- A missing prerequisite fails the test; a skip happens only behind an explicit, named switch.
- An automation is tested as a dry run, a real run, a second run that changes nothing more, and an interrupted run resumed. A step whose side effect is unknown after a failure stops and reports; it is never retried blindly.
- **A flaky test** is a defect: wait for a condition, pin the clock and the seed, isolate the state. A skip, a sleep or a retry until green hides it. When no cause is found, delete it, write why, and keep a deterministic test of the behaviour.

Done when every row has its test or its reason, and the affected tests, typecheck and lint pass on the final tree.
