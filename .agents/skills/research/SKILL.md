---
name: research
description: Use in this repository before answering a question from sources - another project or tool, a library's behaviour, a version, or this repository's own code - and before writing a research record; also before adding, changing or retiring a Schedule or a Question, changing a cadence or sorting a Topic's results. Chooses who researches, which sources count and where the result goes.
---

# Research

Research answers one question from primary sources and says what the answer would
change. It does not establish a requirement or a decision
([Research](../../../docs/research/README.md)).

## 1. Write the question

Write four lines before opening anything: the question in one line, what the
answer decides (the change in the project it could cause), what counts as evidence and
what does not, and which sources to open by name. A category such as "open-source
clients" is not a source: two runs find different projects and disagree.

## 2. Choose the kind and who runs it

| Question about | Kind | Run it |
| --- | --- | --- |
| The outside: a project, a tool, a library, a release | `research`: pages opened on the web | A `research` Work ([who does it and the exceptions](../orchestration/SKILL.md#2-choose-who-does-it)) |
| This repository at a commit | `investigate`: files at a pinned commit | An `investigate` Work ([who does it and the exceptions](../orchestration/SKILL.md#2-choose-who-does-it)) |
| A question asked again on a cadence | `research` | A Schedule: [Schedules and Questions](schedules.md) |

Read [Schedules and Questions](schedules.md) before adding, changing or retiring a
Schedule or a Question, changing a cadence or sorting a Topic's results.

Looking up a fact to carry the Task at hand stays direct: a Worker reads files or
a page in its Work; a Coordinator reads a file to write a Task.

How to submit either Work, its fields and how to read its result:
[Ask for research](../../../docs/operations/work-and-clients.md#ask-for-research).

## 3. Read primary sources

- Open each source this run and cite it with its address and a word-for-word
  passage. A commit is cited by its own page with the full hash, never a branch
  address.
- The project's own documentation, changelog, source and license come first. A
  forum post or a summary does not establish a fact of a release.
- A fact about DSH or Cordis comes from the installed packages, as
  [DSH and Cordis](../../../docs/architecture/dsh-and-cordis.md) says.
- When the question is whether to reuse a project, compare its approach,
  architecture, license and trade-offs with what System needs
  ([Reuse before building](../../../AGENTS.md#reuse-before-building)).
- Keep what a source says apart from what you infer from it, and say what you
  looked for and did not find.

## 4. Put the result where it lasts

| Result | Home |
| --- | --- |
| A finding a later session or decision needs | A research record `docs/research/RES-NNNN-<name>.md` by a pull request: question, sources or method, findings and limits, and what would justify adoption ([profile](../../../docs/governance/documentation.md)). Copy the front matter of the newest record; take the next ID that neither `dev` nor an open pull request holds |
| A decision the finding changes | The ADR of its area, amended in place ([Decisions by functional area](../../../docs/governance/documentation.md#decisions-by-functional-area)), in its own pull request |
| An answer for the operator now | A page the reply links, or the reply itself without a page tool ([Coordinator notes](../../../AGENTS.md#coordinator-notes)) |

Run [`verify`](../verify/SKILL.md) before reporting a finding: each claim rests on a
passage you opened in this run.
