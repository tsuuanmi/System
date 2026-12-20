---
id: RES-0014
type: research
status: active
date: 2026-12-20
summary: The first research round. Six standing questions, each asked by a research Work whose result the Host posts on this record's pull request.
related: [ADR-0010, RES-0005]
---

# Research Round 2026-12-20

## Question

What should System change, judged by sources outside it? Six standing questions are asked in turn, one
research Work each, and asked again when the list starts over. Each says what its answer would decide and
what evidence counts, so a report that did not find the evidence says so.

This record is the branch of a [research round](../operations/work-and-clients.md#follow-research-on-a-round)
([ADR-0010](../decisions/ADR-0010-task-and-pull-request.md)): the pull request that holds it is where the
Host posts the stored result of each of the round's research Works as a comment, with the Artifact IDs that
lead back to the Host's store. The pull request is read for findings and is not merged for them.

## Questions

### 1. How open-source agent orchestrators gate a change before merge and loop a repair

Name at least three maintained open-source tools that let coding agents change a repository and open pull requests. For each, say what must pass before a change is merged (tests, a reviewing agent, a person), what happens after a failed gate or a rejected review (a new attempt, the same branch or a new one, a limit on attempts), and where the tool records that.

- **Decides:** Whether System's review Workflow and its repair Task should change: a reviewing step before the Coordinator reads a pull request, a limit on repairs, or a different record of why a repair was needed.
- **Evidence:** For each tool, a quotation from its documentation or source that states the gate and one that states what follows a failure. A tool described only by a third party does not count.

### 2. What Claude Code and Codex changed for headless runs, usage reporting and resumed sessions

From the release notes or changelogs of the Claude Code command line (Anthropic) and the Codex command line (OpenAI), list the changes of the last 30 days that affect a program that starts them without a terminal: flags and output formats of non-interactive runs, how token usage and cost are reported, how a stored session is resumed, sandbox and permission switches, and anything removed or renamed.

- **Decides:** Whether System's runtime adapters for Claude Code and Codex need a change (a flag that was renamed or removed, a better source of token usage, a supported way to resume a session).
- **Evidence:** A quotation from the tool's own changelog, release notes or documentation for each change, with its version. A change reported only in a forum or a news article does not count.

### 3. What open-source clients of the Gemini and ChatGPT websites changed in their protocol handling

For the maintained open-source projects that send prompts to gemini.google.com or chatgpt.com over the website's own protocol without a browser, list what changed in the last 30 days in how they sign in, keep a session alive, pass the website's bot checks, pick a model, and read the answer stream. Name the commit, release or issue that shows each change.

- **Decides:** Whether System's website Workers for Gemini and ChatGPT need a change to keep working, and which failure to expect next (a rotated cookie, a new request field, a changed stream format).
- **Evidence:** A quotation from a commit, release note, issue or source file of the project for each change. A relative date such as "3 days ago" counts only with the date of this run beside it.

### 4. New versions of Cordis, the DSH plugins, the MCP server SDK and undici, and what they break

For these npm packages, give the latest published version and what changed since the version System pins: @deepseek-ai/cordis (pinned ~4.2.1), the @deepseek-ai/dsh-* plugins (pinned 0.3.0-rc.4), @modelcontextprotocol/server (2.6.0), undici (7.30.5), yaml (2.9.1), zod (~4.6.6). Say for each newer version whether its notes name a breaking change, a security fix or a deprecation.

- **Decides:** Which pinned versions System should raise next, and which raise needs care (a breaking change) or is urgent (a security fix).
- **Evidence:** For each package, the latest version as its registry or release page states it, and a quotation of the note that names a breaking change, a security fix or a deprecation, or the statement that none was found on the pages opened.

### 5. How research tools check a report's quotations against its sources beyond a word-for-word match

Find how open-source research agents and published methods check that a generated report's citations hold: whether the cited page is fetched again, how a quoted passage is matched (exact, normalised, fuzzy, by a model), how a claim without a quotation is treated, and what is measured (citation precision, recall, attribution scores). Name the tool or paper for each method.

- **Decides:** What System's citation check should add after the exact match, if anything: a normalisation that avoids false failures, a second check of entailment by a model, or a measure to report per round.
- **Evidence:** For each method, a quotation from the tool's source or documentation or from the paper that states how the match or the judgment is made. A method without a public description does not count.

### 6. How an agent orchestrator is measured against a single agent on the same tasks

Find published comparisons, benchmarks or method descriptions that measure a multi-step or multi-agent coding system against one agent given the same tasks: which tasks, which outcome counts as solved, what is measured besides the solve rate (cost, time, human actions, repairs), and how the comparison is kept fair (same model, same budget, same inputs).

- **Decides:** How System sets up its own comparison: the number and kind of matched tasks, the measures recorded and the rule that keeps both sides on the same model and budget.
- **Evidence:** For each comparison, a quotation from its own page that states the tasks, the measures and the fairness rule. A summary by a third party does not count.

## Sources and findings

The sources are the pages each report quotes: every quotation is checked against the page it cites before
a result is posted, and a result's last lines say how many were found. A report's `Findings` section
proposes changes; none is a requirement. A finding enters System the way any change does: as a Task
written by a Coordinator, when [the evidence admits it](../requirements/philosophy.md#add-on-evidence).

No finding of this round has been adopted yet.
