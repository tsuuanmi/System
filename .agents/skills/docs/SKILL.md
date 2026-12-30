---
name: docs
description: Use in this repository when writing, changing, moving or deleting a document, a README or a skill, and when a code change moves a fact a document states.
---

# Documents

The homes, the rules and the format: [Write documents](../../../docs/governance/documentation.md).

## 1. Find the home

`python3 scripts/docs.py trace <file>` lists the pages that describe a source file or are related to a page;
`git grep '^summary:' -- '*.md'` lists what every page answers. For the rest, `grep` the fact's own words. A rule that every
session needs before it starts belongs in [AGENTS.md](../../../AGENTS.md). Where two state the same fact, keep one and link to
it from the other.

## 2. Write

Prefer changing a sentence to adding one, and delete what the change made untrue. Put a new source file into the `covers` of the
page that describes it. The report holds, in a Work in the evidence of the criteria:

- for each new or changed sentence about what the program does, the file and line of the code, or the test, that shows it. One
  with always, never, only, every, all, no or nothing, or an exception, also has the case tried to make it false, and is made
  narrower where one is found or none can be tried;
- for each command a reader pastes, whether you ran it;
- for each name, value or rule that changed, the search for it in documents, skills, scripts, tests and fixtures, and what it
  found.

A new skill is a directory `.agents/skills/<name>/` with a `SKILL.md` whose `description` says when to use it, and a link of the
same name in `.claude/skills/`. `test`, `verify` and [`shared/AGENTS.md`](../../shared/AGENTS.md) reach Workers of every repository: they hold only what
is true in each and may be published, and name nothing of System.

One that Workers are to follow, or a new rule in one, is tried before the merge: the Coordinator
[replays](../../replay/README.md) Tasks whose later findings are known, some unseen while writing it, with the skill, and sees
in each log whether it was opened. One that makes no result better is not added. A corrected fact needs no trial. Of a skill of
a Coordinator, the pull request says it was not tried.

## 3. Check

Run `python3 scripts/docs.py check`, commit, then run `python3 scripts/docs.py impact origin/dev`. Read each page
that `impact` names. If it is still true, waive it on one line of a commit, or as a Worker in the `reason` of your report. A repair does not rewrite the text of the pull request: there the Coordinator adds the line.

```text
Docs-Unchanged: <path> — <why it is still true>
```

Done when every command exits 0 and you opened each link to the web you wrote.
