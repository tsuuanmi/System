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
| Claude Code | 2.1.341 | interactive terminal, trusted checkout, `auto` mode | yes | yes / yes | yes: the form was shown and the answer came back (`accept`, `{confirm: true}`; later `{decision: approve, confirm: true}`), keys sent by a session through tmux | not measured | 2026-12-10 | `scripts/mcp-client-probe.mjs` (ADR-0039) |
| Claude Code | 2.1.341 | `claude -p` | no (`server/discover` offers it) | yes / yes | no: answered `cancel` with nobody to ask | not measured | 2026-12-10 | `scripts/mcp-client-probe.mjs` (ADR-0039) |
| Claude Code | 2.1.341 | interactive `--remote-control`, the form answered at the session's own terminal | yes | yes / yes | yes, at the terminal: the operator picked a string enum (`decision: approve`) unaided and a boolean once shown its key (see below) | yes: Allow, answered from the Claude desktop app and the phone app (`approval.decide`, `release.approve`; the operator, 2026-12-10) | 2026-12-10 | `scripts/mcp-client-probe.mjs` (ADR-0039); `release.approve` by hand |
| Claude Code | 2.1.336 | a `claude remote-control` server-mode session, followed from the Claude desktop app | no (`server/discover` offers it) | yes / yes | no: the app showed only the running call, no form; the call stayed at its first round with no retry | not measured | 2026-12-10 | `scripts/mcp-client-probe.mjs` (ADR-0039) |
| Claude Code | 2.1.341 | interactive `--remote-control`, followed from the Claude desktop app | yes | yes / yes | no: the app showed the running call and a notice "Waiting for you on your computer", no form; no retry came | not measured | 2026-12-10 | `scripts/mcp-client-probe.mjs` (ADR-0039) |

How the terminal form of Claude Code 2.1.341 shows each kind of field (2026-12-10, `probe_confirm`):

- a required string enum reads `not set`; → opens the values and Space picks one. The operator picked it unaided
  (three of three answers), and the form refuses Accept while it is unset;
- a boolean reads `No` or `Yes` (a required one without a default reads `not set`) and Space toggles it, but the
  form names the key only while the field has the focus: the operator left it unset (two tries, not accepted) or at its default (three
  answers) before finding Space, then set it (`{decision: approve, confirm: true}`);
- an answer is `accept` with every field's value, the defaulted ones included.

A client that declares `elicitation.form` does not always show the form: the two desktop app rows above declare it
and leave the call waiting for an answer that only the session's terminal can give, with the same
`clientInfo.name` as the terminal rows.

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
