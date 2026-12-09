---
name: item-line
description: Use before writing or rewriting an Item (a file `.system/items/<id>.yaml`, or a line of a not yet migrated STATUS.md) that System carries out (any repository), before a task_new or work_submit, and before a Critique's finding becomes an Item. It is the caller's half of ADR-0029, the judgement no parser can check. It grants no permission to submit, merge or release.
---

# Write an Item line a Worker can trust

A Worker builds what the line says, and the checks confirm the code matches the line. Nothing checks that the line is
true. Since 2026-12-07 almost every Escaped defect started in a line written by the calling session. Each rule below
names the defect that taught it.

## Before you write

1. **Fetch first.** Run `git fetch origin <integration branch>` and read files with `git show origin/<branch>:<path>`.
   Take Item state from `system status`, not the checkout's `.system/items/`.
2. **Follow the call from the real entry.** Start at the CLI command, the Host operation handler or the MCP tool, and
   follow the call down to the function you name. The function alone is not enough: a handler can replace or ignore
   what you change (carrybase-1 changed `newTask`, and the handler never reached that branch).
3. **Read why code exists before removing it.** Run `git log -S '<text>'` and read the commit and the run it cites.
   "Only the stand-ins throw it" was wrong: real Chrome throws it too (webtext-1).
4. **Pick an unused ID.** It must appear neither in `git log -S '<id>' -- .system/items STATUS.md` nor in
   `system work list --json`. An old Work keeps the ID (flaky-3).

## The line

- **Anchor every claim about the code.** Write it as `` `path`: "verbatim excerpt" ``, copied from the file at the
  integration branch's tip. A claim you cannot anchor is a guess, so check it or drop it. Write a file the Item
  creates as `new path`.
- **Describe the behaviour and its cases, not a mechanism you have not thought through.** Before you prescribe one,
  check:
  - two processes doing it at once (webchrome-1);
  - each answer or error code by name, not "another answer" (updwait-1);
  - what the release before did in the case you change (weblock-1).
- **A public format keeps N-1.** A config file, a UI map, a stored record, a schema or CLI output keeps what the
  previous release accepted. "No code reads it" is the wrong test for a key of a public format (webdead-2).
- **Say when a rule guesses structure from text.** Prefer the structured data the source offers. Two rules in a row
  that guessed where a block stands from text alone each needed a fix (webfence-3, webfence-4).
- **Done when names a test that goes red first through the real entry:** the CLI, a Host, the MCP front or a
  sandboxed Attempt. A test of the function alone does not count, because a stand-in proves the stand-in (sbxpre-1,
  updwait-1). Name it under the repository's `entryTests`, or write `(entry: none — <reason>)`.
- **Name every test that pins the behaviour you change.** Search for the assertion, not only the fixture (webab-1).
- **Keep tests enough, not redundant.** When a package is reworked, prune the tests another test already covers; keep
  one per behaviour.
- **One Item fits one Worker attempt (about an hour).** Split a Done when with independent parts.
- **End the line with its markers:** `(intent: <12 hex>)`, `(after: <id>)` and `(workflow: <name>)` when not
  `develop`.

## Tasks without an Item

- Pass `ref: origin/<integration branch>`. Without it the Task starts from the checkout's HEAD, which can be days old.
- A change that is already finished fails with "no change" when its commit is the base. Base the Task on the
  integration branch and tell the Worker to restore the finished commit's tree.

## Code habits that escaped before

- Count Chrome, Xvfb or scripts by program name or pid, never by a pattern over command lines: the pattern matches its
  own shell.
- In the System repository, build with Node 24 before a push. After moving files, clean `packages/*/lib`, because
  stale outputs hide failures.
- A docs waiver that must reach `system update`'s release check is a commit trailer
  (`Docs-Unchanged: <path> — <reason>`). The PR body does not reach it.
