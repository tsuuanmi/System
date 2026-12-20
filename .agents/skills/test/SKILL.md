---
name: test
description: Use before writing code that changes behaviour or fixes a bug, in any repository - an application, a library, a data or analysis pipeline, an automation script. Test-first - one vertical slice at a time, each test seen red for the predicted reason before the code turns it green.
---

# Test first

A test you never saw **red** proves nothing: it may pass on the old code too. So each behaviour gets its test first, the test goes red for the reason you predicted, and only then does code turn it **green**.

Scope: any change a test can observe, including a bug fix, a pipeline step, a script and a workflow file. A change to prose or comments only needs no test; it goes straight to [verify](../verify/SKILL.md).

## 0. The project's profile

Read `.agents/project.md` when the repository has one: its commands (setup, build, one test, the affected tests, the full checks), where tests live, and its own rules. Its rules win over this skill's defaults.

Without one, find the same facts in the repository's files: `AGENTS.md`/`CLAUDE.md`, the README, the task runner (`package.json` scripts, `Makefile`, `justfile`, `pyproject.toml`, `tox.ini`, `noxfile.py`, `Cargo.toml`), the CI configuration (`.github/workflows/`, `.gitlab-ci.yml`, `.system/checks.yaml`) and the existing tests next to the code you change. Say which commands you inferred. When you finish, offer `/craft:setup` to record them.

Read the project's glossary and decision records (`GLOSSARY.md`, ADRs) for the area you change, when it has them, so test names use the domain's words and respect its decisions.

## 1. Baseline

Start from a clean tree and green tests, so a later red is yours.

1. Know your workspace: a linked worktree has `git rev-parse --git-dir` different from `git rev-parse --git-common-dir` (outside a submodule). To isolate a change, prefer the harness's own worktree tool over `git worktree add`, and never nest a worktree in another. Fetch and compare with the upstream branch: a checkout often lags it.
2. Use the toolchain the project pins (`engines`, `.nvmrc`, `.python-version`, `rust-toolchain.toml`, a lock file, a container image), not whatever the shell has.
3. Install and build as the profile says.
4. Run the tests you are about to touch. A test already red here is reported by name and kept out of your change; a flaky one follows **Flaky tests** below.

## 2. Pick the slice and its seam

Work in **vertical slices**: one behaviour, one test, the code for it, then the next. Writing every test first tests an imagined design; each slice is a **tracer bullet** that teaches the next.

The test sits at a **seam**: the public boundary where the behaviour is observable (a function's return, a CLI's exit code and output, an HTTP response, a file a pipeline writes, a stored record). Prefer the narrowest seam that shows the behaviour, and the project's existing kind of test there. When the seam itself is unclear, or a change spans several, agree the seams with the user before writing tests.

## 3. Red

1. Before writing the body, name the production change that would make the test fail ([the standard](standard.md)). A bug fix starts with a test that reproduces the bug.
2. Run only that test (the profile's "one test" command, filtered by name when the runner allows).
3. **Red** means an assertion fails with the message you predicted, because the behaviour is missing. An import error, a syntax or type error, a typo, a missing fixture or a timeout is not red: fix it and run again. A test that passes already is testing what holds: change it, or report that the behaviour already exists.

## 4. Green

1. Write the least code that turns the test green. Options for later, unasked behaviour and compatibility shims stay out.
2. Run the test again: green, with no new warnings.
3. Run what the change reaches: the affected tests (the profile's command, else the test files of every module you changed and of their callers), then build, typecheck and lint where the project has them.
4. An existing test that pins behaviour you changed on purpose is updated, with one line `<path>: <reason>` in your result. A test that pins an invariant you were told to keep is never edited to pass.

## 5. Refactor

Only the code this slice touched, staying green after each step. A wider cleanup is its own change.

Then the next slice, from **2**.

## Defects and flaky tests

- A bug that escaped the tests ends in a guard proven to block it: a test, type, lint or check that goes red with the fix reverted and green with it restored. Record it where the project records defects.
- **Flaky tests** are defects, fixed before new features. Find the root cause and make the test deterministic: wait for a condition or for progress, pin the clock and the random seed, give each test its own directory, ports and state. When no root cause can be found, delete the test, write why, record the defect and keep a deterministic test of the behaviour it guarded. A skip, a sleep or a retry until green hides the defect.

## Done when

- Every behaviour the change adds or fixes has a test you saw red for the predicted reason, then green.
- The affected tests, build, typecheck and lint pass on the final tree.
- Each existing test you modified or deleted has its one-line reason.
- Then make no claim yet: run [verify](../verify/SKILL.md).
