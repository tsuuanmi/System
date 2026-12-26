---
name: test
description: Use before writing code that changes behaviour or fixes a bug, in any repository - an application, a library, a data or analysis pipeline, an automation script. Test-first - one vertical slice at a time, each test seen red for the predicted reason before the code turns it green. In this repository, also use before adding or changing a test, and before calling a change done, to decide which tests exist and what to delete.
---

# Test first

A test you never saw **red** proves nothing: it may pass on the old code too. So the test comes first, goes red for the reason you predicted, and only then does code turn it **green**.

Scope: any change a test can observe, including a bug fix, a pipeline step, a script and a workflow file. No test comes first for prose and comments, a rename or move that existing tests hold, or an exploration thrown away before the first slice; say each in your report.

Each test is the only one that goes red for some way the behaviour can break: extend a test before adding one, and delete in the same change tests that repeat another and code that nothing uses. Read [lean.md](lean.md) before adding or changing a test, and before calling a change done.

## 0. The project's profile

Read `.agents/project.md` when the repository has one: its commands, where tests live, and its own rules, which win over this skill's defaults. Without it, look in `AGENTS.md` or `CLAUDE.md`, the README, the task runner, the CI configuration and the tests beside the code.

Test names use the words of the project's glossary, and tests respect its decision records.

## 1. Baseline

Start from a clean tree and green tests, so a later red is yours.

1. A Worker stays in the worktree it was given. A session first compares with the fetched upstream branch, isolates a change with the harness's own worktree tool rather than `git worktree add`, and never nests worktrees.
2. Use the toolchain the project pins (`engines`, `.nvmrc`, `.python-version`, a lock file, a container image), not whatever the shell has. Install and build as the project says.
3. Before any code, name the existing tests that the change reaches (of each module you change and of its callers) and run them. A test already red is reported by name and kept out of your change; a flaky one follows **Flaky tests** below.
4. Where the code has no tests, first write one that records what it does now around the change: green now, red when you break that code. The red test of the new behaviour comes after it.

## 2. List the cases, pick a slice and its seam

Before the first test, write a table of the cases, and keep it up to date while you work. The finished table is part of your report: each row stands in the evidence of the requirement it proves, or of the nearest one.

| Rule or step | Case | Test that holds it | What turned it red: the missing code, or a break of the code |
|---|---|---|---|

- Each rule and step that the change adds or repairs has rows, and so has the existing behaviour at risk.
- Ask of each such step what is seen when it fails or is cancelled halfway; when its input is not of the form; when there is more than the answer can hold, also as many small items; and when something else changes the same thing at the same time, arrives out of order or was left by an earlier run. Each of the four is a row.
- Each limit, each number and each "only", "every" and "never" of the task has a row.
- A case that cannot happen, or that no test can hold, has the reason in place of the test.

Only one row at a time becomes a test: writing every test first tests an imagined design.

Work in **vertical slices**: one behaviour, one test, the code for it, then the next. Each teaches the next.

The test sits at a **seam**: the public boundary where the behaviour is observable (a function's return, a CLI's exit code and output, an HTTP response, a file a pipeline writes, a stored record). Prefer the narrowest seam that shows the behaviour, and the project's kind of test there. When the seam is unclear, agree it with the user first.

## 3. Red

1. Before the body, name the production change that would make the test fail. The expected value never comes from the code under test, and only what is outside the system is faked ([the standard](standard.md)). A bug fix starts with a test that reproduces the bug.
2. Run only that test, filtered by name when the runner allows.
3. **Red** means an assertion fails with the message you predicted, because the behaviour is missing. An import, syntax or type error, a missing fixture or a timeout is not red: fix it and run again. A test that passes at once tests existing behaviour: break that code once to see it red, or change it.
4. Fill in the row: the test's name and what turned it red, with the line it failed with. From here on the test is not weakened to reach green.

## 4. Green

1. Write the least code that turns the test green. Unasked behaviour and compatibility shims stay out.
2. Run it again: green, without new warnings.
3. Run the affected tests (the project's command, else those the baseline named and those of any other module you changed), then build, typecheck and lint where the project has them.
4. An existing test that pins behaviour you changed on purpose is updated, with one line `<path>: <reason>` in your result. A test that pins an invariant you were told to keep is never edited to pass.

## 5. Refactor

Only the code this slice touched, staying green after each step. A wider cleanup is its own change. Then the next slice, from **2**.

## Defects and flaky tests

- A bug that escaped the tests ends in a guard proven to block it: a test, type, lint or check that goes red with the fix reverted and green with it restored. Record it.
- **Flaky tests** are defects, fixed before new features. Make the test deterministic at its root cause: wait for a condition, pin the clock and the random seed, give each test its own directory, ports and state. When no root cause can be found, delete the test, write why, record the defect and keep a deterministic test of the behaviour. A skip, a sleep or a retry until green hides the defect.

## Done when

- Every row of the table has a test you saw red for the predicted reason, then green, or the reason why it has none, and the report holds the table.
- The affected tests, build, typecheck and lint pass on the final tree.
- Each existing test you modified or deleted has its one-line reason.
- Each claim you make has a fresh run on the final tree whose exit code you read: [verify](../verify/SKILL.md).
