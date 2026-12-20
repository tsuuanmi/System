---
name: lean
description: Use in this repository before adding or changing a test, and before calling a change done. It decides which tests a change needs, which existing test to extend instead of adding one, and what to delete - tests that repeat another, and files and logic nothing uses.
---

# Lean

A test earns its place by being the one test that goes **red** for some way the
behaviour can break. A file, an export or a branch earns its place by having a
caller. The rest is **surplus**, and surplus is deleted in the same change.

How a test is written and seen red is the [`test`](../test/SKILL.md) skill. This skill decides which
tests exist, and [`verify`](../verify/SKILL.md) decides what a claim of done needs.

## 1. List the behaviours

Write one line for each thing the change makes observable at a package's seam:
a function's result, a row's service, an exit status, a stored record. Use the
[glossary](../../../GLOSSARY.md)'s words. A private helper gets no line: the seam
covers it.

Done when every line names something a caller or the operator could watch break.

## 2. Give each behaviour one test

Search the package's tests for one that already drives the same seam.

- **One exists: extend it.** Add the assertion or the case there, and rename the
  test when its name no longer says what it proves.
- **None exists: add one test**, in the file that already covers that seam. A new
  test file is for a new seam.

Done when each line maps to exactly one test.

## 3. Right, then enough

- **Right:** the test went red for the reason you predicted before the code
  existed. For code that came first, break the behaviour (a mutation) and see
  the test go red.
- **Enough:** break each behaviour on the list once. A mutation no test catches
  is a missing assertion: add it to that behaviour's test.
- **Then stop.** Two tests that go red for the same mutations are one test: keep
  the one at the wider seam and delete the other.

Done when every behaviour has a mutation that turns its test red, and no test
is left that only repeats another.

## 4. Delete the surplus

On the diff and on what it touched, before the change is called done:

| Surplus | How to find it |
| --- | --- |
| A test no mutation turns red, or one that repeats another at a narrower seam | Step 3 |
| An export, function, option, config field or branch without a caller | `grep` its name across `packages/`; "for later" is not a caller |
| A file nothing imports, runs or links to: a fixture, a scratch script, a placeholder | `git status`, then `grep` its name |
| A comment or a document line that restates the code or another document's fact | Read the diff |

Delete it; git keeps the history. A commented-out block or a skipped test is
still surplus.

Done when `git status` lists only files the change needs, and every export left
is called or is the package's contract.

## What stays

The guards of a boundary stay even where they overlap: the Check gating
integration, the sandbox of the Worker and of the Check while its code is there, one Work per request,
and the Host home. One test each at the widest seam, through the real Host.
