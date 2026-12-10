---
type: operations
status: active
reviewed: 2026-12-10
summary: What each MCP client and session kind offers `system mcp` (Tasks, elicitation, the per-call prompt), measured.
related: [ADR-0035, ADR-0036, ADR-0037, ADR-0039]
---

# MCP clients

Part of the [runbook](runbook.md). The one home of what a client does with `system mcp`; the README, the
guides and the instructions point here. Decisions keep their facts at decision time
([ADR-0035](../decisions/ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md),
[ADR-0036](../decisions/ADR-0036-an-approval-may-come-through-system-mcp.md),
[ADR-0037](../decisions/ADR-0037-a-submitted-work-is-an-mcp-task.md)).

| Client | Version | Session kind | Offers Tasks on `tools/call` | Declares elicitation (form / url) | Answers a form elicitation in a plain `tools/call` | Shows the `requiresUserInteraction` prompt | Date | How measured |
|---|---|---|---|---|---|---|---|---|
| Claude Code | 2.1.337 | interactive terminal, trusted checkout | yes | not measured | not measured | not measured | 2026-12-10 | `scripts/mcp-client-probe.mjs` (ADR-0035) |
| Claude Code | 2.1.337 | `claude -p` | no (`server/discover` offers it) | not measured | not measured | no: denied with nobody to answer (documented) | 2026-12-10 | `scripts/mcp-client-probe.mjs` (ADR-0035); ADR-0036 for the prompt, from the documentation |
| Claude Code | 2.1.336 | desktop app session (bridge) | no: `work_submit` returned the Work record | not measured | not measured | yes: Deny and Allow once, in `auto` mode | 2026-12-10 | `work_submit` with `run: false` (ADR-0035); `approval.decide` by hand (ADR-0036) |
| Claude Code | 2.1.341 | interactive `--remote-control` in tmux | yes: `work_submit` became a background task | not measured | not measured | not measured | 2026-12-10 | `work_submit` by hand (ADR-0035) |
| Claude Code | 2.1.341 | interactive terminal, trusted checkout, `auto` mode | yes | yes / yes | yes: the person saw the form and the answer came back (`accept`, `{confirm: true}`) | not measured | 2026-12-10 | `scripts/mcp-client-probe.mjs` (ADR-0039) |
| Claude Code | 2.1.341 | `claude -p` | no (`server/discover` offers it) | yes / yes | no: answered `cancel` with nobody to ask | not measured | 2026-12-10 | `scripts/mcp-client-probe.mjs` (ADR-0039) |

Claude Code's documentation says MCP tasks need 2.1.304 or later and that Anthropic turns them on for each kind of
session; `anthropic/requiresUserInteraction` is its own extension, and another client may ignore it (ADR-0036).

## Measuring a row

Start [`scripts/mcp-client-probe.mjs`](../../scripts/mcp-client-probe.mjs) from the client under test
(`claude mcp add client-probe -- node scripts/mcp-client-probe.mjs --log /tmp/client-probe.jsonl`), ask the session to
call `probe` and then `probe_confirm`, and read the log. To leave the client's configuration as it is, give the
server for one session only (`claude --strict-mcp-config --mcp-config <file>`). Each line carries the client name and version and the
protocol version. "Offers Tasks" is `tasks` on the `tools/call` line (and on `server/discover`); "Declares elicitation"
is `elicitation.form` and `elicitation.url`; whether the client answers a form elicitation inside a plain `tools/call`
is the second `probe_confirm` line, whose `inputResponse` holds the `action` (accept, decline, cancel) and the content.
No second line means the client did not answer.

Add a row when a client or version is measured; "not measured" is not "no".
