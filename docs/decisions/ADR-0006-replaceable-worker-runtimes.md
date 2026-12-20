---
id: ADR-0006
type: decision
status: proposed
date: 2026-12-20
summary: "Keep provider-specific execution and Account state behind capability contracts."
related: [architecture/component-boundaries, operations/execution-and-portability, RES-0007]
---

# Use one Worker registry for replaceable runtimes

## Context

Runtimes differ in capabilities, availability and capacity. A single registry can expose those differences without exposing credentials or allowing one Attempt to read another's private state.

## Decision

Register eligibility, readiness and capacity through one Worker contract. Runtimes use scoped credential handles and report health and concurrency; the credential service holds secrets and policy grants scope. Sign-in and recheck are explicit optional operations. A Coordinator reports unsupported or unavailable rather than reaching into a runtime's private state.

Prefer supported APIs or SDKs. Use only authorized accounts and provider-supported interfaces. Do not expose full operator or agent homes to an Attempt; record runtime and Account references without storing secrets in results. An optional browser adapter may use only interactions explicitly supported by the provider. Keep its configuration versioned. Stop on authentication restrictions, automation limits or security challenges.

Isolate Attempt outputs. Coordinate changes to shared settings. Reconcile a possibly delivered request before repeating it.

### Failure classes and shadow checks

Record provider unavailability separately from adapter drift or process failure. Retry only confirmed-safe transient failures within policy. Never retry an unknown send blindly or rotate Accounts to work around an automation restriction or lock. Compare any new supported read path against the same authorized results in shadow: completeness, match rate and terminal evidence, not speed alone. Treat an unexplained mismatch as a failure.

Do not use private provider protocols or extract credentials or responses through unsupported interfaces.

## Consequences

Verify provider-neutral mechanics with fixtures and real provider behavior separately with opt-in canaries. Raise concurrency only when measured outcomes support it. An Account or runtime can be replaced without moving the Work ledger.

## Changes

- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
