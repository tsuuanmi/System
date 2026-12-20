---
id: RES-0015
type: research
status: active
date: 2026-12-20
summary: A research topic and its round: what changed in the command lines, websites and packages System depends on, and which change needs a change in System.
related: [ADR-0010, RES-0005]
---

# Research Topic: What System Depends On

## Question

What changed in the things System depends on, and which of those changes needs a change in System? The things are the command lines of Claude Code and Codex, the Gemini and ChatGPT websites as their open-source clients see them, and the pinned packages of the stack.

This topic is a watch: its questions are asked again for as long as System depends on these things, and its round stays open.

This record is the branch of a [research round](../operations/work-and-clients.md#follow-research-on-a-round)
([ADR-0010](../decisions/ADR-0010-task-and-pull-request.md)): the pull request that holds it is where the
Host posts the stored result of each research Work on this topic as a comment, with the Artifact IDs that
lead back to the Host's store. Each question says what its answer would decide and what evidence counts, so
a report that did not find the evidence says so. The pull request is read for findings and is not merged for
them.

## Questions

### 1. What Claude Code and Codex changed for headless runs, usage reporting and resumed sessions

From the release notes or changelogs of the Claude Code command line (Anthropic) and the Codex command line (OpenAI), list the changes of the last 30 days that affect a program that starts them without a terminal: flags and output formats of non-interactive runs, how token usage and cost are reported, how a stored session is resumed, sandbox and permission switches, and anything removed or renamed.

- **Decides:** Whether System's runtime adapters for Claude Code and Codex need a change (a flag that was renamed or removed, a better source of token usage, a supported way to resume a session).
- **Evidence:** A quotation from the tool's own changelog, release notes or documentation for each change, with its version. A change reported only in a forum or a news article does not count.

### 2. What open-source clients of the Gemini and ChatGPT websites changed in their protocol handling

For the maintained open-source projects that send prompts to gemini.google.com or chatgpt.com over the website's own protocol without a browser, list what changed in the last 30 days in how they sign in, keep a session alive, pass the website's bot checks, pick a model, and read the answer stream. Name the commit, release or issue that shows each change.

- **Decides:** Whether System's website Workers for Gemini and ChatGPT need a change to keep working, and which failure to expect next (a rotated cookie, a new request field, a changed stream format).
- **Evidence:** A quotation from a commit, release note, issue or source file of the project for each change. A relative date such as "3 days ago" counts only with the date of this run beside it.

### 3. New versions of Cordis, the DSH plugins, the MCP server SDK and undici, and what they break

For these npm packages, give the latest published version and what changed since the version System pins: @deepseek-ai/cordis (pinned ~4.2.1), the @deepseek-ai/dsh-* plugins (pinned 0.3.0-rc.4), @modelcontextprotocol/server (2.6.0), undici (7.30.5), yaml (2.9.1), zod (~4.6.6). Say for each newer version whether its notes name a breaking change, a security fix or a deprecation.

- **Decides:** Which pinned versions System should raise next, and which raise needs care (a breaking change) or is urgent (a security fix).
- **Evidence:** For each package, the latest version as its registry or release page states it, and a quotation of the note that names a breaking change, a security fix or a deprecation, or the statement that none was found on the pages opened.

## Sources and findings

The sources are the pages each report quotes: every quotation is checked against the page it cites before
a result is posted, and a result's last lines say how many were found. A report's `Findings` section
proposes changes; none is a requirement. A finding enters System the way any change does: as a Task
written by a Coordinator, when [the evidence admits it](../requirements/philosophy.md#add-on-evidence).

No finding of this topic has been adopted yet.
