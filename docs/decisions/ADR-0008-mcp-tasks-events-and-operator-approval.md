---
id: ADR-0008
type: decision
status: proposed
date: 2026-12-20
summary: "MCP presents durable Work, complete event pages, and confirmed operator actions."
related: [operations/work-and-clients]
---

# Expose Work through MCP without moving authority

## Context

A client should reconnect to the same Work, see who or what it awaits, and
open its result Artifact and Verdict without relying on its chat history.

## Decision

Use the official MCP SDK and supported protocol and transport for target clients. Publish typed tool input and output and structured success results. Keep authentication, phase, approval and effect enforcement at the Host. Use capability negotiation, not client branding, as a trust boundary. Reconnect or adapter replacement must not replay writes or start a duplicate Work. The [client contract](../../packages/api/README.md#operations) lists the operations that exist.

### Not built

- **Work as a resource and a Task.** Expose Work resources as reads. Use the durable Work ID as the task ID when the client supports Tasks; without Tasks return the normal typed Work record. Task reads reflect Host status, held reason and terminal outcome included. Authorized cancellation targets that same Work and is harmless after it ends.
- **Pages of `work.events`**, by its monotonic sequence. With opt-in pagination, return the longest **complete** event prefix fitting the serialized result budget, with current status and continuation; read on from the last returned sequence while `hasMore` is true, even when Work is terminal. An event too large for an empty page gives an explicit error and a full-record read route, never a skipped or partial event. The Host's ledger and query stay unchanged.
- **Operator actions.** Restrict held-Work approve and deny, requested reverification, release approval and privileged account operations to the authorized operator channel. If supported, a standard MCP form displays the exact Work, subject and commit or Account, the requested operation and caveats. The operator's affirmative answer and reason are authoritative, not the model's arguments. Bind the expiring confirmation to the principal, request, subject and operation; consume it once; reject stale, altered or duplicate state. Decline or cancel is not an Approval. Where the client cannot establish this authorization, use a trusted operator path.
- **Their record.** Record decision, exact scope, authentication channel and confirmation method; never include secret values in prompts, transcripts or tool results. Credential status is metadata-only. Sign-in goes through authorized provider interfaces with the operator in control of secrets.

## Consequences

Verify schema parity and a real-client reconnect with durable Work IDs. Before a part that is not built is added, test it against unprivileged, stale, replayed and altered requests and `cancel`. Measure optional Tasks, subscriptions and elicitation for each client version and session kind: a declared capability does not prove a usable prompt. Record a surface that is unavailable or untested as such, not as equivalent.
