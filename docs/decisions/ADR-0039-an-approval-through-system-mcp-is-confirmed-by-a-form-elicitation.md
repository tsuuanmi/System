---
id: ADR-0039
type: decision
status: accepted
date: 2026-12-10
summary: "An Approval through `system mcp` is confirmed by a standard MCP form elicitation (an `input_required` result) when the client declares `elicitation.form`, and a held Work's MCP task reads `input_required` with the same form; the decision is taken from the person's answer, not from the model's arguments; `anthropic/requiresUserInteraction` stays only for a listed client that declares no elicitation."
related: [ADR-0036, ADR-0037, ADR-0038, ADR-0016, ADR-0011]
---

# An Approval through `system mcp` is confirmed by a form elicitation

Settled by the operator on 2026-12-10 (Intent `37218c624cc8`). This amends decisions 1 and 3 of
[ADR-0036](ADR-0036-an-approval-may-come-through-system-mcp.md) and decision 1 of
[ADR-0038](ADR-0038-account-operations-may-come-through-system-mcp.md).

## Context

- ADR-0036 and ADR-0038 confirm an Approval only through `_meta["anthropic/requiresUserInteraction"]`. That key is
  Claude Code's own; another client may ignore it. `approval.clients` gates on `clientInfo.name`, which the client
  declares about itself.
- MCP 2026-07-28 has a standard way to ask the person inside a call: a server answers `tools/call` (or
  `prompts/get`, `resources/read`) with `resultType: "input_required"` and an `elicitation/create` in
  `inputRequests`; the client retries with `inputResponses` and the echoed `requestState`
  (`basic/patterns/mrtr`, `client/elicitation`). A server must not use a mode the client did not declare, and
  must treat `requestState` as attacker-controlled input. The Tasks extension has the same `input_required` status,
  answered by `tasks/update`.
- `@modelcontextprotocol/server` 2.5.0 has `inputRequired()` and `createRequestStateCodec`.
- Measured on 2026-12-10 with [`scripts/mcp-client-probe.mjs`](../../scripts/mcp-client-probe.mjs) on Claude Code
  2.1.341 ([MCP clients](../operations/mcp-clients.md)):
  - an interactive terminal session in `auto` mode declares `elicitation: {form, url}` on every request, shows the
    form to the person inside a plain `tools/call`, and sends the person's answer (`accept`, `{confirm: true}`);
    the model saw only the tool's final result;
  - `claude -p` declares the same, and answers `cancel` with nobody to ask;
  - in the terminal form a required string enum reads `not set` until picked, and the operator picked it unaided
    in three of three answers; a boolean is toggled by Space, which the form names only while the field has the
    focus, and the operator left it unset or at its default in five tries before finding the key.
  - a `claude remote-control` server-mode session (2.1.336) followed from the Claude desktop app declares
    `elicitation: {form, url}` too, but showed no form: the call waited at its first round with no retry;
  - an interactive `--remote-control` session (2.1.341) followed from the desktop app showed "Waiting for you on
    your computer" and no form. Its `clientInfo` and capabilities are the same as the terminal's, so the server
    cannot tell the two apart.
  The phone app and claude.ai on the web were not measured.

## Decision

1. **The form confirms.** When a request declares `elicitation.form`, each approval tool (`approval.decide`,
   `work.verifyAgain`, `release.approve`, `workers.recheck`, `workers.loginRemote`) answers its first `tools/call`
   with `input_required` and one form-mode elicitation:
   - its message says what is decided: the Work and the step it awaits, the verifier's verdict and the caveats its
     reason names (or the commit, or the Account);
   - `approval.decide` has the fields `decision` (approve or deny, prefilled with the caller's recommendation) and
     `reason` (prefilled, editable); the other tools have `confirm` (a required string enum, yes or no, with no
     default, so the person picks it) and, where the operation takes one, `reason`. No field is a boolean: the
     measured terminal form hides how to change one (amended by the operator, 2026-12-10).
   The Host operation runs only on the retry whose answer is `accept`, with the values the person left in the form.
   `decline` or `cancel` decides nothing and says so in the tool result.
2. **`requestState` is signed and bound.** It is signed with a key the Host keeps (so it survives the `execve`
   replacement), expires after a clock of the clocks table, and names the tool, a digest of its arguments, the
   client and the Work, commit or Account. A retry whose state fails any of these is refused with -32602.
3. **Listing.** A tool is listed when the Operator socket answers, its switch is on, and either the request
   declares `elicitation.form` (and the profile switch `approval.elicitation`, default on, is on) or the client is
   named in `approval.clients`. The Host refuses an `mcp`-channel Approval the policy does not allow, as before, and
   records how it was confirmed: `elicitation` or `client-prompt`.
4. **The client's prompt is the fallback.** `anthropic/requiresUserInteraction` is set only on tools listed to a
   request that declares no `elicitation.form`. The elicitation path ships only after the desktop app and
   `--remote-control` rows of [MCP clients](../operations/mcp-clients.md) are measured to show the form; a session
   kind that answers `cancel` with a person present keeps the client prompt beside the form until it does.
5. **A held Work's task asks too.** When a Work returned as an MCP task is held for an Approval, and the
   `tasks/get` declares `elicitation.form`, the task reads `input_required` with the form of decision 1;
   `tasks/update` with the person's answer is recorded as that Approval, channel `mcp`, confirmed by `elicitation`.
   Without the capability the task stays `working` with its `statusMessage`, as in ADR-0037.

## Considered

- **Keep only the client's prompt:** it rests on one vendor's extension; a client that ignores it approves
  without asking.
- **Both the form and the client's prompt on every call:** two prompts for one decision in Claude Code, where the
  form alone was measured to reach the person.
- **The model's arguments as the decision, the form only as a yes:** the person would confirm a reason they cannot
  change; the form carries both values instead.
- **URL-mode elicitation to a page served by the Host:** the Host would open a port and authenticate callers
  (ADR-0035, Considered).

## Consequences

- An Approval needs no vendor extension on a client that declares elicitation; the boundary that matters is still
  the Operator socket (ADR-0016), and an elicitation a client answers without its person is the same advisory
  boundary ADR-0011 decision 1 accepts.
- The Approval record gains how it was confirmed; a record without it reads as `client-prompt` when its channel is
  `mcp`, and as before otherwise.
- Items: mcpelicit-1 (decisions 1 to 4), mcpelicit-2 (decision 5). Not opened (operator, 2026-12-10): decision 4's
  condition is not met, because a person following a session from the desktop app is not shown the form, and the
  approval tools keep the client's prompt, which reached the person in a desktop app session and, over Remote
  Control, in the desktop app and the phone app. Measure again when Claude Code
  shows a form over Remote Control.
