---
<<<<<<< HEAD
summary: What an answer of the gate rests on that its lines do not say - which review counts, what the run of check covers, what is asked
covers: [packages/gate/src/index.ts, packages/gate/src/changes.ts, packages/gate/src/rule.ts]
related: ["[[packages/gate/docs/what-it-cannot-tell]]", "[[packages/work/README]]"]
---
# What an answer needs

Part of [gate](../README.md). A line `missing:` or `ask:` names what is wrong. This page holds what the lines leave out.

## The review

**Every change needs one review of its head**, however small or large, but one of ordinary documents alone while no review of it named anything or lacks its last line. A document (`*.md`) is ordinary unless it is a skill (`.agents/skills/`, `.claude/`, `packages/mcp/skills/`), stands in the `tests/` of a package, or gives a reason to ask. A review counts when:

- it is a `review` Work that succeeded, or the review step of a `development` Work that a commit of the pull request names;
- its text ends with the [fixed line](../../work/docs/review.md#what-a-program-reads-in-the-text);
- its Account wrote no part of the change. A writer is the Account of every Attempt of a Work that the trailer `Attempt:` of a commit names, but not of a step right after a Check, which reads the change. While this Host does not hold such a Work, the answer is `not-yet`;
- it read the head, or a commit from which only clean merges of `dev`, exactly as git makes them, and edits of ordinary documents lead to it. A renamed file counts by both paths.

**An important finding, or a missing last line, holds the merge until a later review that counts.** Over clean merges of `dev` and edits of ordinary documents the earlier review still counts, and so does its finding: a review closes it only when it read a later edit of documents and was asked for after the earlier one ended. Any other commit makes a new head, which needs a review of its own: the finding is then no longer named, so give it to that review in its `context`.

What a review of any head names is asked, but for the kind `check`, which the review settles. In a line from before version 6 of the Workflow, `check` can mean CI and is asked.

## The run of `check`

It covers the join while the head holds the newest `dev`, or `dev` has since changed no package that the pull request changes and nothing that all packages share. A run tests GitHub's [merge of the head into the base](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) as it was then, also when it is run again. `actions/checkout` writes that merge to the log of the job:
=======
summary: Which commit of dev the check tested
covers: [packages/gate/src/index.ts, packages/gate/src/changes.ts]
---
# What an answer needs

## The commit of `dev` that `check` tested

A run tests GitHub's [merge of the head into the base](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) as it was then, also when a finished run is run again. `actions/checkout` writes that merge to the log of the job:
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8

```text
<time>Z HEAD is now at <commit> Merge <head> into <base>
```

To read `<base>` yourself, look only between the first `##[group]Run actions/checkout@<version>` and the next `##[group]Run `: code of the repository writes the later parts and could forge the line. GitHub removes old logs, and `gh` has to know the flag `--allow-escape-sequences`.

<<<<<<< HEAD
## A repair whose push failed

It holds the merge while the head is the commit it started from. No timer repeats the push: run the command that the line names. When the refusal lasts, submit a new repair, or merge by hand without that commit.

## What is asked

The files are `FILES` and the parts `PARTS` in `src/rule.ts`. A part is a section of a document with those under it, a declaration of a source, or a key of a `package.json`. It counts when its text changes, or when it is added, removed or renamed; the comment above a declaration does not.

- **A script** is asked about. One joins `SCRIPTS` there only while no workflow, `package.json`, other script or source names it, and no test file with a rule of its own imports it.
- **A skipped test** is asked about when a new line begins with the call, as in `test.skip(`. Any other line that names a skip is for the review to count.
=======
When the head does not hold the newest `dev` and the log gives no such commit, the answer is `not-yet`. GitHub removes old logs, and `gh` has to know the flag `--allow-escape-sequences`.
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
