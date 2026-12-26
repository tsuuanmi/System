# Lean

How a test is written and seen red, and when it earns its place, is
[the skill itself](SKILL.md). This file is the method that decides which tests exist and
what is **surplus**: a file, an export or a branch earns its place by having a caller.
What a claim of done needs is in [`verify`](../verify/SKILL.md).

## 1. Take the table

Take the table of the skill's step 2. Each row with a test is one thing the change makes observable at a
package's seam: a function's result, a row's service, an exit status, a stored record. Use the
[glossary](../../../GLOSSARY.md)'s words. A private helper gets no row: the seam
covers it.

Done when every such row names something a caller or the operator could watch break.

## 2. Give each row one test

Search the package's tests for one that already drives the same seam.

- **One exists: extend it.** Add the assertion or the case there, and rename the
  test when its name no longer says what it proves.
- **None exists: add one test**, in the file that already covers that seam. A new
  test file is for a new seam.

Done when each row names exactly one test, or the reason why it has none. One test can hold several rows.

## 3. Right, then enough

- **Right:** seen red as the skill says. For code that came first, break the
  behaviour (a mutation) and see the test go red.
- **Enough:** break the code of each row once (a wrong constant or branch, an empty return, a missing
  side effect, no check for empty, malformed or unauthorized input, an off-by-one). A mutation no test
  catches is a missing assertion: add it to that row's test.
- **Then stop.** Two tests that go red for the same mutations are one test: keep
  the one at the wider seam and delete the other.

Done when the last column is filled for every row with a test, and no test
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
