---
id: ADR-0006
type: decision
status: proposed
date: 2026-12-20
summary: "Keep replaceable CLI and subscription website Workers behind one registry."
related: [architecture/component-boundaries, operations/execution-and-portability, RES-0007, RES-0013, RES-0018]
---

# Use one Worker registry for CLI and website runtimes

## Context

Runtimes differ in capabilities, availability and capacity. A single registry can expose those differences without exposing credentials or allowing one Attempt to read another's private state.

## Decision

Register eligibility, readiness and capacity through one Worker contract. Runtimes use scoped credential handles and report health and concurrency; the credential service holds secrets and policy grants scope. Sign-in and recheck are explicit optional operations. A Coordinator reports unsupported or unavailable rather than reaching into a runtime's private state.

Use only authorized Accounts. Coding Workers use supported CLIs. Do not expose full operator or agent homes to an Attempt; record Runtime and Account references without storing secrets in results. Keep Runtime configuration versioned.

### Website Workers

The operator accepted this section on 2026-12-20: spend the subscription quota of the ChatGPT and Gemini websites through the operator's own Accounts, without paid APIs. Gemini comes first through its own direct web protocol; ChatGPT follows qualification. A browser transport and Dots come later. This is the exception to the restriction on private provider protocols below. The operator accepts that it may be outside provider terms and that an Account may be restricted; the evidence and qualification plan are in [RES-0013](../research/RES-0013-website-workers.md).

On 2026-12-21 the operator extended this section to the free quota of the DeepSeek and Kimi websites, on the same rules and with the same accepted risk. Their evidence is in [RES-0018](../research/RES-0018-free-research-websites.md). A DeepSeek or Kimi Worker deletes the chat it made after its turn, and only that chat.

- Off by default: no Account listed, no Worker. Accounts are named by number, like every other Account.
- An Account runs as many Attempts at once as its row or its own entry allows, one by default. Send a prompt once; never repeat a send whose outcome is unknown.
- On sign-out, a security challenge or a usage limit, report the Worker unavailable. Never solve a security challenge (WAF, JavaScript, Turnstile, attestation) or move to another Account to get around a restriction. A proof-of-work the website's own web client computes is part of its protocol and is answered.
- Session cookies and website tokens are credentials, held like every Account token: never in a result, log or Artifact.
- Record the requested model and mode apart from those the website reports. Usage the website does not report is unknown, never guessed.

The Worker is a TypeScript package with no Python at run time. Port AGX's MIT protocol code, keeping its source, revision and license under [ADR-0001](ADR-0001-control-plane-boundaries.md).

Isolate Attempt outputs. Coordinate changes to shared settings. Reconcile a possibly delivered request before repeating it.

### Failure classes and shadow checks

Record provider unavailability separately from adapter drift or process failure. Retry only confirmed-safe transient failures within policy. Never retry an unknown send blindly or rotate Accounts to work around an automation restriction or lock. Compare any new supported read path against the same authorized results in shadow: completeness, match rate and terminal evidence, not speed alone. Treat an unexplained mismatch as a failure.

Outside the website Worker decision above, do not use private provider protocols or extract credentials or responses through unsupported interfaces.

## Consequences

Verify provider-neutral mechanics with fixtures and real provider behavior separately with opt-in canaries. Raise concurrency only when measured outcomes support it. An Account or runtime can be replaced without moving the Work ledger.

## Changes

- 2026-12-20: allow subscription website Workers through direct web protocols, with explicit session and send rules, because the operator chose to use the website quota already paid for.
- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
- 2026-12-21: extend website Workers to DeepSeek and Kimi, whose free quota the operator chose to use; a web client's own proof-of-work is answered, a security challenge never.
- 2026-12-21: an Account runs as many Attempts at once as its row or its own entry allows (one by default), as the release of 2026-12-21 does; it no longer says one request at a time.
