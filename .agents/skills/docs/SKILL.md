---
name: docs
description: Use in this repository when writing, changing, moving or deleting a document, a README, an ADR or a skill, and when a code change moves a fact a document states. Finds the one home of a fact, orders the documentation checks and says how to waive one.
---

# Documents

Every fact has one home, and the change that moves the fact updates that home. The
rules, the format of a package's README and the fields of a page are in
[Write documents](../../../docs/governance/documentation.md); this is the order to work in.

## 1. Find the home

`python3 scripts/docs.py trace <file>` lists the pages that describe a source file, and for a
page those related to it. `git grep '^summary:' -- '*.md'` lists what every page answers. For the
rest, `grep` the fact's own words across `docs/`, `packages/`, `AGENTS.md` and `.agents/`.

| The text is | Its home |
| --- | --- |
| How a package behaves, its settings and limits | The package's README, or the page in its `docs/` that the README names for it |
| How a person or Coordinator does something | `docs/operations/` |
| A lasting choice and why | The ADR of its area, amended in place with a line under `## Changes` |
| What was found out, with sources | `docs/research/`, by the [`research`](../research/SKILL.md) skill |
| The meaning of a term | [GLOSSARY.md](../../../GLOSSARY.md) |
| The order of steps an agent follows | A skill, which links to the homes above and repeats none of them |
| A rule every session needs before it starts | [AGENTS.md](../../../AGENTS.md) |
| Something true of one machine only | The [project's notes](../../../docs/operations/coordinator-notes.md), the Memory among them, never the repository |

Done when you can name one home. Two that state the same fact is a finding: keep
one and link to it from the other.

## 2. Write

Describe System as it is now: no history of the change, no plan stated as a
feature. Use the glossary's words. Prefer changing a sentence to adding one, and delete
what the change made untrue. A new source file goes into the `covers` of the page that describes it. The report holds, in a Work in the evidence of the criteria:

- for each new or changed sentence about what the program does, the file and line of the code, or the test, that shows it; a sentence that says what always, never, only, every, all, no or nothing does, or names an exception, also has the case that was tried to make it false, and is made narrower where one is found or none can be tried;
- for each command a reader pastes, that you ran it, or that it was not run;
- for each name, value or rule that changed, the search for it in documents, skills, scripts, tests and fixtures, and what it found.

A new skill is a directory `.agents/skills/<name>/` with a `SKILL.md`, a link of
the same name in `.claude/skills/` and a row in
[which skill when](../../README.md#which-skill-when).
A new skill, or a new rule in one, that Workers are to follow is tried. Before the merge the
Coordinator replays recorded Tasks whose later findings are known (as in
[the replay set](../../replay/README.md)), some unseen while writing it, each on a commit
made of the Task's base commit and the skill, and reads each log for whether it was opened.
One that makes no result better is not added. A correction of a fact needs no trial. For a
skill of a Coordinator, the pull request says it was not tried.

## 3. Check

Commit, then run the [documentation checks](../../../docs/governance/documentation.md#check-a-change)
against `origin/dev`. `pnpm check` runs `check`; CI also runs `impact`, on every pull request.

`impact` names a page that covers a file you changed and that you did not touch.
Read that page. If it is still true, waive it with a trailer in a commit:

```text
Docs-Unchanged: <path> — <why it is still true>
```

It stands on one line. In a Work the Host writes the commit, so a Worker puts the line in the `reason` of
its report instead: the pull request then has it in its text, which `impact` in CI reads too.

The checker follows each relative link and heading in every Markdown file. Open yourself each
link to the web you wrote.

Done when every command exits 0 and each link you wrote opens what it names.
