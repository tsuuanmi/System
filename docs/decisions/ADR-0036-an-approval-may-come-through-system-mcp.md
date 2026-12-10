---
id: ADR-0036
type: decision
status: superseded-in-part
date: 2026-12-10
summary: "An Approval (a held Work's decision, a verify step asked again, a release approved) may come through `system mcp` from an interactive Claude Code session, each call confirmed by the client's own per-call prompt (`anthropic/requiresUserInteraction`); the tools exist only where the Operator socket is reachable, each kind has a profile switch (on by default), a profile list names the clients that see them (`claude-code` by default), and every Approval records its channel."
related: [ADR-0011, ADR-0016, ADR-0035]
---

# An Approval may come through `system mcp`

Status: superseded in part. Decisions not listed here still stand.

| Decision | Replaced or amended by |
|---|---|
| 1 (the tools carry `anthropic/requiresUserInteraction`) | amended by [ADR-0039](ADR-0039-an-approval-through-system-mcp-is-confirmed-by-a-form-elicitation.md): a form elicitation confirms when the client declares it; the key stays for a listed client without elicitation |
| 3 (a list of client names) | amended by [ADR-0039](ADR-0039-an-approval-through-system-mcp-is-confirmed-by-a-form-elicitation.md): a client that declares `elicitation.form` sees the tools too, behind the switch `approval.elicitation` |

Settled by the operator on 2026-12-10 (Intent `43966055b9d0`). This replaces part of decision 2 and part of decision 3 of
[ADR-0011](ADR-0011-human-caller-needs-a-terminal.md).

## Context

[ADR-0011](ADR-0011-human-caller-needs-a-terminal.md) makes a caller human only when stdin is a terminal, and asks for a
typed confirmation before `system approve`, `deny`, `release approve` and a verify step asked again. Its decision 1 says
that within one OS user this boundary is advisory: an agent can allocate a pseudo-terminal.

[ADR-0016](ADR-0016-the-gate-is-enforced-by-reachability.md) enforces the boundary that matters. The operations of the
Operator's Authority (`approval.decide`, `work.verifyAgain`, `release.approve`) are served only on the Operator socket,
and no Sandbox binds it. A CLI Worker and the Scheduled session cannot reach it, whatever they run. Only the operator's
interactive session, which runs outside every Sandbox, reaches it, and there the terminal check stays advisory.

The operator wants fewer terminal commands, and a rule that can be widened.

Claude Code's MCP documentation, read on 2026-12-10 for Claude Code 2.1.337, describes the tool metadata
`_meta["anthropic/requiresUserInteraction"]: true`:
- Claude Code shows that tool's permission prompt on every call, even in `acceptEdits`, `auto` and `bypassPermissions`.
- It offers no "don't ask again" for it, and allow rules do not skip the prompt.
- In `dontAsk` mode, or a `-p` run with nothing to answer the prompt, it denies the call.

The metadata is Claude Code's own extension, not part of MCP. Another client may ignore it.

## Decision

1. **The tools.** `system mcp` serves an Approval of each kind as a tool:
   - the decision on held Works (approve or deny, several Works in one call, like the CLI);
   - a verify step asked again;
   - a release approved at a commit.

   Each tool carries `_meta["anthropic/requiresUserInteraction"]: true`. Each call is sent on the Operator socket as a
   human caller.
2. **Only where the Operator socket is reachable.** `system mcp` lists these tools only when the Operator socket answers.
   A process inside a Sandbox therefore never sees them, and the guarantee of ADR-0016 is unchanged.
3. **Config-first.** The profile has:
   - a switch for each kind (held Work, verify again, release approve), all on by default;
   - a list of client names that see the tools, `claude-code` by default.

   The client's name is its own claim (`clientInfo`), so the list guards against a mistake, not an attack. The Host
   refuses an MCP Approval of a kind that is switched off, or from a client not listed, whatever the server listed.
4. **The channel is recorded.** Every Approval records how it came: `terminal`, or `mcp` with the client's name and
   version. An Approval recorded before this decision has no channel, reads as before, and counts as `terminal`.
5. **The terminal path stays.** `system approve`, `deny`, `release approve` and `work retry --step` keep their typed
   confirmation at a terminal.

## Considered

- **Keep the terminal as the only channel:** the operator chose to widen the rule. The terminal check guarded nothing
  that ADR-0016 does not already enforce better.
- **MCP elicitation through `input_required`:** this is the protocol's own way to ask the person. Claude Code documents
  it only inside its MCP Tasks flow, and System serves no MCP tasks (ADR-0035).
  Note: System now serves them ([ADR-0037](ADR-0037-a-submitted-work-is-an-mcp-task.md)).
- **The server checks that a person confirmed:** a stdio server cannot see the client's prompt. Any process that can run
  `system mcp` outside a Sandbox can write a `tools/call` to it. That is the same advisory boundary ADR-0011 decision 1
  already accepts.

## Consequences

- An interactive session approves through a prompt the operator answers, with no terminal.
  Measured on 2026-12-10: a desktop app session (bridge, Claude Code 2.1.336, `auto` mode) showed the prompt for
  `approval.decide`, with Deny and Allow once only, and the call reached the Host after the operator allowed it.
- A client that ignores `anthropic/requiresUserInteraction` would approve without asking. The client list exists for
  that reason; widening it is the operator's choice.
- The record schema gains an optional field for the channel, which a revert does not undo.
