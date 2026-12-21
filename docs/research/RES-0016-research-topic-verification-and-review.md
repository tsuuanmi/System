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

How should System check a change, and a report, before a Coordinator relies on it? The questions ask what open-source orchestrators require before a merge and how they loop a repair, how research tools check a report's quotations beyond a word-for-word match, how a test written with a change is shown to fail when the code it covers breaks, and how a report about a repository's code is checked against the code.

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

### 3. How a test written with a change is shown to fail when the code it covers is broken

Find how open-source coding-agent tools, test-generation tools and published methods check that a test written with a change would fail if the changed code were wrong: mutation testing run on the changed lines only, a required failing run before the fix, a reviewing agent asked to break the code, or a score reported for each change. For each, say what is broken and how, what it costs in time, and what is done with a break that no test catches. Name the tool or paper.

- **Decides:** Whether System adds a step that breaks the changed code and looks for a failing test before a pull request reaches the Coordinator, what that step should break (changed lines, changed conditions), and what it does with a break that no test catches.
- **Evidence:** For each method, a quotation from the tool's source or documentation or from the paper that states what is broken and how a break that survives is treated. A method without a public description does not count.

### 4. How a report about a repository's code is checked against the code

Find how open-source code-review agents, tools that answer questions about a repository, and published methods check that a generated statement about a codebase holds: a citation of a file and a line range that is opened again, quoted code matched against the file at a commit, a path or a symbol checked for existence, a second model asked to verify, or a measure of how often such references are wrong. For each, say what is checked mechanically and what is left to the reader. Name the tool or paper.

- **Decides:** Whether System's report on its own repository gets a mechanical check (each quoted passage found at its path in the pinned commit), what else is worth checking (line numbers, that a named symbol exists), and what the check does with a claim that has no quotation.
- **Evidence:** For each method, a quotation from the tool's source or documentation or from the paper that states what is checked and how. A method without a public description does not count.

## Sources and findings

The sources are the pages each report quotes: every quotation is checked against the page it cites before
a result is posted, and a result's last lines say how many were found. A report's `Findings` section
proposes changes; none is a requirement. A finding enters System the way any change does: as a Task
written by a Coordinator, when [the evidence admits it](../requirements/philosophy.md#add-on-evidence).

No finding of this topic has been adopted yet.
