---
name: research
description: Use in this repository before answering a question from sources - another project or tool, a library's behaviour, a version, or this repository's own code - and before writing a research record; also before adding, changing or retiring a Schedule or a Question, changing a cadence or sorting a Topic's results.
---

# Research

Research answers one question from primary sources; it decides nothing.

## 1. Write the question

Before opening anything, write the question in one line, the change that the answer could cause, what counts as evidence and
what does not, and the sources to open, by name.

## 2. Choose the kind and who runs it

- The outside: a `research` Work, which opens pages on the web.
- This repository at a commit: an `investigate` Work.
- A question asked again on a cadence, or a Topic's results to sort: first read [Schedules and Questions](schedules.md).

[How to submit either Work and read its result](../../../docs/operations/ask-for-research.md);
[the exceptions](../orchestration/SKILL.md#2-choose-who-does-it). Looking up a fact to carry the Task at hand stays direct.

## 3. Read primary sources

- Open each source this run and cite it with its address and a word-for-word passage; a commit by its own page with the full
  hash, never a branch address.
- The project's own documentation, changelog, source and license come first. A forum post or a summary establishes no fact. A
  fact about [DSH or Cordis](../../../docs/architecture/dsh-and-cordis.md) comes from the installed packages.

- Keep what a source says apart from what you infer, and say what you looked for and did not find.

## 4. Put the result where it lasts

| Result | Home |
| --- | --- |
| A finding a later session or decision needs | A record `docs/research/RES-NNNN-<name>.md` by a pull request: question, sources or method, findings and limits, and what would justify adoption. Copy the front matter of the newest record; take the next ID that neither `dev` nor an open pull request holds |
| A decision the finding changes | The [ADR of its area](../../../docs/governance/documentation.md#decisions-by-functional-area), in its own pull request |
| An answer for the operator now | A [page the reply links](../../../AGENTS.md#coordinator-notes), or the reply itself without a page tool |

Run [`verify`](../verify/SKILL.md) before reporting a finding.
