---
id: ADR-0008
type: decision
status: proposed
date: 2026-12-19
summary: "MCP presents durable Work, complete event pages, and confirmed operator actions."
related: [operations/work-and-clients, RES-0001, RES-0004]
---

# Expose Work through MCP without moving authority

## Context

A caller should reconnect to the same Work, see who or what it awaits, and
open its result Artifact and Verdict without relying on its chat history.

## Decision

- Use the official MCP SDK and supported protocol/transport for target
  clients. Publish typed tool input/output and structured success results.
  Keep authentication, phase, approval and effect enforcement at the Host.
  Use capability negotiation, not client branding as a trust boundary.
- Expose Work and Item resources as reads. Use the same durable Work ID as
  the task ID when the requesting client supports Tasks; without Tasks
  return the normal typed Work record. Task reads reflect Host status
  including held reason and terminal outcome. Authorized cancellation
  targets that same Work and is harmless after it ends. Reconnect or
  adapter replacement must not replay writes or start a duplicate Work.
- Page `work.events` by its monotonic sequence. With opt-in pagination,
  return the longest **complete** event prefix fitting the serialized
  result budget; report current status and continuation. Read again
  from the last returned sequence while `hasMore` is true, even when
  Work is terminal. An unread event too large for an empty page produces
  an explicit error and a full-record read route, not a skipped event or
  a partial structured event. Leave the Host's ledger/query unchanged.
- Restrict held-Work approve/deny, requested reverification, release
  approval, and privileged account operations to the authorized operator
  channel. If supported, a standard MCP form displays the exact Work,
  subject/commit or Account, the requested operation, and caveats. The
  operator's affirmative answer and reason are authoritative, not the
  model's arguments. Bind the expiring confirmation to the principal,
  request, subject and operation; consume it once; reject stale, altered
  or duplicate state. Decline or cancel is not an Approval. If this
  authorization cannot be established in the client, use a trusted
  operator path instead.
- Record decision, exact scope, authentication channel and confirmation
  method; never include secret values in prompts, transcripts, or tool
  results. Credential status is metadata-only. Sign-in must be through
  authorized provider interfaces with the operator in control of secrets.

## Consequences and acceptance

Verify schema parity, a real-client reconnect with durable Work IDs, an
authorized cancel, and multiple read pages including terminal and oversize
cases. Negative tests cover unprivileged tool invocation, stale and replayed
forms, untrusted arguments, and `cancel`. Compare supported client behavior
for clean reconnect rather than committing to v1's exec mechanism or replay
shim.

## Historical evidence

V1 ADR-0034 chose the 2026-07-28 protocol and official SDK v2; ADR-0035
superseded its front-process replay and resource subscriptions, and ADR-0037
replaced that ADR's no-Tasks policy with opt-in Tasks. ADR-0036 and ADR-0038
were amended by ADR-0039 for form elicitation. ADR-0045's accepted temporary
prompt waiver is historical, **not adopted** here. ADR-0054 remained proposed
as an ADR; the pinned v1 MCP README describes a 32 KiB implementation, not
an independent compatibility result for v2.

[ADR-0034 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0034-mcp-is-the-2026-07-28-era-on-sdk-v2.md),
[ADR-0035 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0035-system-mcp-replaces-itself-and-serves-no-resource-subscriptions.md),
[ADR-0036 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0036-an-approval-may-come-through-system-mcp.md),
[ADR-0037 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0037-a-submitted-work-is-an-mcp-task.md),
[ADR-0038 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0038-account-operations-may-come-through-system-mcp.md),
[ADR-0039 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0039-an-approval-through-system-mcp-is-confirmed-by-a-form-elicitation.md),
[ADR-0045 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0045-approvals-through-mcp-may-skip-the-prompt.md),
[ADR-0054 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0054-mcp-can-page-complete-work-events.md).
