---
id: ADR-0008
type: decision
status: proposed
date: 2026-12-20
summary: "MCP presents durable Work, complete event pages, and confirmed operator actions."
related: [operations/work-and-clients, RES-0001, RES-0004]
---

# Expose Work through MCP without moving authority

## Context

A client should reconnect to the same Work, see who or what it awaits, and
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

Not built: the Work and Item resources, Tasks, `work.events` pages, cancellation, and the approve, deny, reverification, release approval and privileged account operations with their forms; the [client contract](../../packages/api/README.md#operations) lists what exists.

## Consequences

Verify schema parity, a real-client reconnect with durable Work IDs, an
authorized cancel, and multiple read pages including terminal and oversize
cases. Negative tests cover unprivileged tool invocation, stale and replayed
forms, untrusted arguments, and `cancel`. Compare supported client behavior
for clean reconnect. Verify that reconnecting never replays a write.

## Changes

- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
- 2026-12-22: named the operations that are not built; no decision changed.
