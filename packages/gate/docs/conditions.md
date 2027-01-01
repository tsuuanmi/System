---
summary: What an answer of the gate rests on that its lines do not say - which review counts, what the run of check covers, what is asked
covers: [packages/gate/src/index.ts, packages/gate/src/changes.ts, packages/gate/src/github.ts, packages/gate/src/rule.ts]
---
# What an answer needs

A line `missing:` or `ask:` names what is wrong.

## The review

**The Task of the Work that opened the pull request says [how many reviews](../../../docs/operations/write-a-task.md#how-many-reviews) its head needs**, after later commits too. It is one when this Host holds no such Work, and instead of `none` unless that Work succeeded and opened the pull request itself; while one that asks for `none` runs, the answer is `not-yet`. At `none`, and for ordinary documents alone but at `two`, none is needed while no review named anything or lacks its last line; [the label `late-fault`](#the-label-late-fault) can turn `none` into one. A document (`*.md`) is ordinary unless it is a skill (`.agents/skills/`, `.claude/`, `packages/mcp/skills/`), stands in the `tests/` of a package, or gives a reason to ask. A review counts when:

- it is a `review` Work that succeeded, or the review step of a `development` Work that a commit of the pull request names;
- its text ends with the [fixed line](../../work/workflows/review.yml), and **a finding counts only in exactly the form asked for there**;
- its Account may read the change. Whoever wrote the newest change never reviews it. An Account that wrote an older part reviews only when none that wrote nothing can, now or once it is idle. The gate cannot see who had quota, so it counts a review by the writer of an older part and says so where it answers `merge` or `ask`. [Which change is the newest](../../work/docs/routing.md#who-may-review) is told as the Host tells it, at the head: a clean merge of `dev` is no change, and after any other merge, or a commit without the trailer, no review by a writer counts until a later commit that names an Attempt changes something. Who left a change in the first Work or a repair of it that no commit names wrote the newest change too; while this Host does not hold that first Work, no review by a writer counts. A writer is the Account of every Attempt of a Work that the trailer `Attempt:` of a commit names, but not of a step right after a Check, which reads the change. While this Host does not hold such a Work, the answer is `not-yet`;
- it read the head, or a commit from which only clean merges of `dev`, exactly as git makes them, and edits of ordinary documents lead to it. A renamed file counts by both paths.

**An important finding, or a missing last line, holds the merge until a later review that counts.** Over such merges and edits the finding still counts: a review closes it only when it read a later edit of documents and was asked for after the earlier one ended. Any other commit makes a new head, which needs a review of its own: the finding is then no longer named, so give it to that review in its `context`.

What a review of any head names is asked, but for the kind `check`, which the review settles. In a line from before version 6 of the Workflow, `check` can mean CI and is asked.

### The label `late-fault`

It marks a merged pull request that turned out to have carried an important fault. **While it is on one that was merged into `dev` and whose Task asked for `none`, a further change with `none` that meets it needs one review**, and a `missing:` line names the pull request and where they meet. Whether its Task asked for `none` is told as above, so one whose Work this Host does not hold puts no review back. Two changes meet in:

- a package both change;
- a file that all packages share and one of them changes, when the other changes a package or such a file. These are `SHARED` in `src/rule.ts`;
- any other file outside a package that both change.

Ordinary documents alone still need none. The label is read at each run of the gate for a Task with `none`, unless only ordinary documents change. When the labelled pull requests or their files cannot be read whole, there is no answer; GitHub lists at most 3000 files of one.

Whoever confirms the fault puts the label on. **It comes off only on the operator's word**:

```sh
gh pr edit <number> --add-label late-fault
gh pr edit <number> --remove-label late-fault
```

The repository needs the label once: `gh label create late-fault`.

## The run of `check`

It covers the join while the head holds the newest `dev`, or `dev` has since changed no package that the pull request changes and nothing that all packages share. A run tests the merge of the head into the base as it was then, also when it is run again. `actions/checkout` writes that merge to the log of the job:

```text
<time>Z HEAD is now at <commit> Merge <head> into <base>
```

To read `<base>` yourself, look only between the first `##[group]Run actions/checkout@<version>` and the next `##[group]Run `: code of the repository writes the later parts and could forge the line. `gh` has to know the flag `--allow-escape-sequences`.

## A repair whose push failed

It holds the merge while the head is the commit it started from. No timer repeats the push: run the command that the line names. When the refusal lasts, submit a new repair, or merge by hand without that commit.

## What is asked

The files are `FILES` and the parts `PARTS` in `src/rule.ts`. A part is a section of a document with those under it, a declaration of a source, or a key of a `package.json`. It counts when its text changes, or when it is added, removed or renamed; the comment above a declaration does not.

- **What instructs the reviewer** is asked about whole, in any directory, since a CLI loads it from the commit under review. It is found by its name, in capitals or not:
  - `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `AGENTS.override.md` and `GEMINI.md`;
  - everything in `.claude/`, `.codex/` and `.gemini/`, such as settings, rules and agents, but for their `skills/` and `commands/`;
  - `rules/` and each `*.json` directly in `.agents/`, and everything in a `.claude-plugin/`;
  - the skills `verify` and `frontend-design`, in the `skills/` of any of these directories: their descriptions tell a reviewer to follow them, before trusting a report and when reviewing what a person sees;
  - one of these directories, or its `skills`, that is itself a link.

  Not asked about for this reason are any other skill, and a command: neither a step of a review nor its own description tells a reviewer to follow it, though a CLI shows every reviewer the description. Nor are another document, which a reviewer reads as part of the change, and `.mcp.json`, which the [Runtime](../../runtime/README.md) keeps out. [What such a file leads to](what-it-cannot-tell.md#the-change) is not seen.
- **A script** in `scripts/` is asked about.
- **A skipped test** is asked about when a new line begins with the call, as in `test.skip(`. Any other line that names a skip is for the review to count.
