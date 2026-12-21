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

How is System shown to be worth its cost? The questions ask how others measure an agent orchestrator against a single agent on the same tasks (the tasks, the measures and the rule that keeps the comparison fair), how cost and subscription quota are recorded for each unit of work, and how the reliability of agents that run unattended on a schedule is measured.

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

### 2. How agent orchestrators record cost and subscription quota for each unit of work

Find how open-source agent orchestrators, coding-agent command lines and their usage tools record what a unit of work cost: tokens by kind (input, cached, output), a price computed from them, the share of a subscription's rate-limit window that was used, and what they record when the provider reports no usage at all. Say where each number comes from (the provider's response, a local log, an estimate) and how a run on a subscription is compared with a run paid by the token.

- **Decides:** What System records for a Worker that reports no usage (a count of turns in a window, an estimate from the length of the text, nothing), and what one line of cost for a Work and for a scheduled round should hold so that subscription runs and runs paid by the token can be compared.
- **Evidence:** For each tool, a quotation from its documentation or source that states which numbers it records and where they come from. A number described only by a third party does not count.

### 3. How the reliability of agents and jobs that run unattended on a schedule is measured

Find how published reports on coding agents that run without a person, and the documentation of tools that watch scheduled jobs, define reliability: the share of scheduled runs that finish, the classes of failure and how they are told apart (the job, its input, an outside service, a limit), missed and late runs, drift in duration, and how a silent failure is noticed (a heartbeat, a dead man's switch). Name the report or tool for each measure and say how it is computed.

- **Decides:** Which measures System's report keeps for scheduled Works (the share that succeeded, failure classes, missed firings, drift in duration), over which window, and how a missed or silently failed firing reaches the operator.
- **Evidence:** For each measure, a quotation from the report or from the tool's documentation that defines it or states how it is computed. A measure named without a definition does not count.

## Sources and findings

The sources are the pages each report quotes: every quotation is checked against the page it cites before
a result is posted, and a result's last lines say how many were found. A report's `Findings` section
proposes changes; none is a requirement. A finding enters System the way any change does: as a Task
written by a Coordinator, when [the evidence admits it](../requirements/philosophy.md#add-on-evidence).

No finding of this topic has been adopted yet.
