---
id: ADR-0038
type: decision
status: superseded-in-part
date: 2026-12-10
summary: "A browser Account's recheck and remote sign-in may come through `system mcp` as tools the client confirms at every call, in the shape of ADR-0036; `workers.loginWait` and `credentials.status` become caller operations with no confirmation; storing a secret and signing in with cookies stay at a terminal because their values would pass through the model."
related: [ADR-0036, ADR-0016, ADR-0011]
---

# A browser Account's recheck and remote sign-in may come through `system mcp`

Status: superseded in part. Decisions not listed here still stand.

| Decision | Replaced or amended by |
|---|---|
| 1 (confirmed tools) | amended by [ADR-0039](ADR-0039-an-approval-through-system-mcp-is-confirmed-by-a-form-elicitation.md): confirmed by a form elicitation when the client declares it |

Settled by the operator on 2026-12-10 (Intent `7bdf7d929384`). It extends [ADR-0036](ADR-0036-an-approval-may-come-through-system-mcp.md)
from Approvals to the Operator's operations on browser Accounts.

## Context

After ADR-0036 the operator still types these Operator operations at a terminal:
- `workers.recheck`, the only way out of `needs-sign-in` and `challenged`;
- `workers.loginRemote` and `workers.loginWait`, a sign-in through a viewer the operator tunnels to over SSH;
- `workers.login`, from a cookie file or a window on the Host's display;
- `credentials.status` and `credentials.set`.

The operator works from the Claude desktop app. On 2026-12-10 a desktop app session (Claude Code 2.1.336, `auto` mode)
showed the per-call prompt of an ADR-0036 tool, so that channel can confirm a call.

A prompt confirms the call; it does not keep the call's arguments out of the model's context or the transcript.

## Decision

1. **Confirmed tools.** `system mcp` serves `workers.recheck` and `workers.loginRemote` as ADR-0036 serves an Approval:
   - listed only where the Operator socket answers;
   - `_meta["anthropic/requiresUserInteraction"]: true` on each;
   - one profile switch for the two (on by default) and the clients of `approval.clients`;
   - each call is sent on the Operator socket as a human caller with channel `mcp`, and the Host refuses it when the
     switch is off or the client is not listed.
2. **Caller operations.** `workers.loginWait` and `credentials.status` become caller operations:
   - `loginWait` only waits for, or ends, a sign-in that `loginRemote` started. An agent that ends one loses a sign-in and
     gains no authority.
   - `credentials.status` says whether a name is configured and from where, never a value.
3. **Kept at a terminal.** `credentials.set` and `workers.login` with cookies carry a secret, which would pass through the
   model's context and the transcript. `workers.login` without cookies opens a window on the Host's display, which a
   remote operator does not see.

## Considered

- **Every Operator operation as a confirmed tool:** a confirmation does not keep a secret out of the transcript.
- **Confirm `loginWait` too:** two prompts for one sign-in, and the second guards nothing.

## Consequences

- A rechecked Account and a remote sign-in need no terminal: the operator still opens the viewer through an SSH tunnel.
- `credentials.status` and `workers.loginWait` reach any caller session. A Worker still reaches no Host operation.
