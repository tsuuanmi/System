# Lean

Which tests exist, and what is **surplus**: a file, an export or a branch earns its place by having a caller.

## Give each row one test

A row of the [table of cases](SKILL.md#2-list-the-cases-pick-a-slice-and-its-seam) is one thing a caller could watch break at a
package's seam; a private helper gets none. Search the package's tests for one that drives that seam.

**Extend it** when one exists; else **add one**, in the file that covers that seam. A new test file is for a new seam.

## Right, then enough

- **Right:** seen red. For code that came first, break the behaviour and see the test go red.
- **Enough:** break the code of each row once (a wrong constant or branch, an empty return, a missing side effect, no check for
  empty, malformed or unauthorized input, an off-by-one). What no test catches is a missing assertion: add it to that row's
  test.
- **Then stop.** Of two tests that go red for the same breaks, keep the one at the wider seam and delete the other.

## Delete the surplus

On the diff and what it touched:

- a test that no break turns red, or that repeats another; a skipped test;
- an export, function, option, config field or branch without a caller (`grep` its name; "for later" is not a caller);
- a file nothing imports, runs or links to;
- a comment or document line that restates another; commented-out code.

Done when `git status` lists only files the change needs, and every export left is called or is the package's contract.

## What stays

The guards of a boundary stay even where they overlap, each with one test at the widest seam, through the real Host: the Check gating integration, the sandbox of the Worker and of the Check,
one Work per request, and the Host home.
