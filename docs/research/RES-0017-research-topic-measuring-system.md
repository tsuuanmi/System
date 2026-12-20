---
id: RES-0017
type: research
status: active
date: 2026-12-20
summary: A research topic and its round: how an agent orchestrator is measured against a single agent on the same tasks.
related: [ADR-0010, RES-0005]
---

# Research Topic: Measuring System

## Question

How is System shown to be worth its cost? The question asks how others measure an agent orchestrator against a single agent on the same tasks: the tasks, the measures and the rule that keeps the comparison fair.

This topic serves a decision: its questions are asked until System's own comparison is set up, and then its round is closed.

This record is the branch of a [research round](../operations/work-and-clients.md#follow-research-on-a-round)
([ADR-0010](../decisions/ADR-0010-task-and-pull-request.md)): the pull request that holds it is where the
Host posts the stored result of each research Work on this topic as a comment, with the Artifact IDs that
lead back to the Host's store. Each question says what its answer would decide and what evidence counts, so
a report that did not find the evidence says so. The pull request is read for findings and is not merged for
them.

## Questions

### 1. How an agent orchestrator is measured against a single agent on the same tasks

Find published comparisons, benchmarks or method descriptions that measure a multi-step or multi-agent coding system against one agent given the same tasks: which tasks, which outcome counts as solved, what is measured besides the solve rate (cost, time, human actions, repairs), and how the comparison is kept fair (same model, same budget, same inputs).

- **Decides:** How System sets up its own comparison: the number and kind of matched tasks, the measures recorded and the rule that keeps both sides on the same model and budget.
- **Evidence:** For each comparison, a quotation from its own page that states the tasks, the measures and the fairness rule. A summary by a third party does not count.

## Sources and findings

The sources are the pages each report quotes: every quotation is checked against the page it cites before
a result is posted, and a result's last lines say how many were found. A report's `Findings` section
proposes changes; none is a requirement. A finding enters System the way any change does: as a Task
written by a Coordinator, when [the evidence admits it](../requirements/philosophy.md#add-on-evidence).

No finding of this topic has been adopted yet.
