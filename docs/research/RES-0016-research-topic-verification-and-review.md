---
id: RES-0016
type: research
status: active
date: 2026-12-20
summary: A research topic and its round: how other tools gate a change and loop a repair, and how research tools check a quotation beyond a word-for-word match.
related: [ADR-0010, RES-0005]
---

# Research Topic: Verification and Review

## Question

How should System check a change, and a report, before a Coordinator relies on it? The questions ask what open-source orchestrators require before a merge and how they loop a repair, and how research tools check a report's quotations beyond a word-for-word match.

This topic serves decisions: its questions are asked until the decisions they name are taken, and then its round is closed.

This record is the branch of a [research round](../operations/work-and-clients.md#follow-research-on-a-round)
([ADR-0010](../decisions/ADR-0010-task-and-pull-request.md)): the pull request that holds it is where the
Host posts the stored result of each research Work on this topic as a comment, with the Artifact IDs that
lead back to the Host's store. Each question says what its answer would decide and what evidence counts, so
a report that did not find the evidence says so. The pull request is read for findings and is not merged for
them.

## Questions

### 1. How open-source agent orchestrators gate a change before merge and loop a repair

Name at least three maintained open-source tools that let coding agents change a repository and open pull requests. For each, say what must pass before a change is merged (tests, a reviewing agent, a person), what happens after a failed gate or a rejected review (a new attempt, the same branch or a new one, a limit on attempts), and where the tool records that.

- **Decides:** Whether System's review Workflow and its repair Task should change: a reviewing step before the Coordinator reads a pull request, a limit on repairs, or a different record of why a repair was needed.
- **Evidence:** For each tool, a quotation from its documentation or source that states the gate and one that states what follows a failure. A tool described only by a third party does not count.

### 2. How research tools check a report's quotations against its sources beyond a word-for-word match

Find how open-source research agents and published methods check that a generated report's citations hold: whether the cited page is fetched again, how a quoted passage is matched (exact, normalised, fuzzy, by a model), how a claim without a quotation is treated, and what is measured (citation precision, recall, attribution scores). Name the tool or paper for each method.

- **Decides:** What System's citation check should add after the exact match, if anything: a normalisation that avoids false failures, a second check of entailment by a model, or a measure to report per round.
- **Evidence:** For each method, a quotation from the tool's source or documentation or from the paper that states how the match or the judgment is made. A method without a public description does not count.

## Sources and findings

The sources are the pages each report quotes: every quotation is checked against the page it cites before
a result is posted, and a result's last lines say how many were found. A report's `Findings` section
proposes changes; none is a requirement. A finding enters System the way any change does: as a Task
written by a Coordinator, when [the evidence admits it](../requirements/philosophy.md#add-on-evidence).

No finding of this topic has been adopted yet.
