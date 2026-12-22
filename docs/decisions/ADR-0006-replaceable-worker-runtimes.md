---
id: ADR-0006
type: decision
status: proposed
date: 2026-12-20
summary: "Keep every kind of Worker (CLI, website, API) behind one contract, with System choosing the Account."
related: [architecture/component-boundaries, operations/execution-and-portability, RES-0007, RES-0013, RES-0018]
---

# Use one Worker registry for every kind of Worker

## Context

Runtimes differ in capabilities, availability and capacity. A single registry can expose those differences without exposing credentials or allowing one Attempt to read another's private state.

## Decision

Register eligibility, readiness and capacity through one Worker contract. Runtimes use scoped credential handles and report health and concurrency; the credential service holds secrets and policy grants scope. Sign-in and recheck are explicit optional operations. A Coordinator reports unsupported or unavailable rather than reaching into a runtime's private state.

Use only authorized Accounts. Coding Workers use supported CLIs. Do not expose full operator or agent homes to an Attempt; record Runtime and Account references without storing secrets in results. Keep Runtime configuration versioned.

### Website Workers

The operator accepted this section on 2026-12-20: spend the subscription quota of the ChatGPT and Gemini websites through the operator's own Accounts, without paid APIs. Gemini comes first through its own direct web protocol; ChatGPT follows qualification. A browser transport and Dots come later. This is the exception to the restriction on private provider protocols below. The operator accepts that it may be outside provider terms and that an Account may be restricted; the evidence and qualification plan are in [RES-0013](../research/RES-0013-website-workers.md).

On 2026-12-21 the operator extended this section to the free quota of the DeepSeek and Kimi websites, on the same rules and with the same accepted risk. Their evidence is in [RES-0018](../research/RES-0018-free-research-websites.md). A DeepSeek or Kimi Worker deletes the chat it made after its turn, and only that chat.

The same day the operator added the free quota of [muse.ai](https://muse.ai/), on the same rules. Its terms do not forbid a user's own automated use; they forbid bulk scraping, distilling Muse and hiding automation. Its Account connects no apps. A Muse Worker opens a side chat for its turn and deletes it after, and never touches the main chat.

- Off by default: no Account listed, no Worker. Accounts are named by number, like every other Account.
- An Account runs as many Attempts at once as its row or its own entry allows, one by default. Send a prompt once; never repeat a send whose outcome is unknown.
- On sign-out, a security challenge or a usage limit, report the Worker unavailable. Work's routing may then give the step to another of the operator's registered Accounts, in the open and recorded. Never let a Worker move to another Account unseen, or create or buy Accounts to get around a limit. System's own code never solves a security challenge (WAF, JavaScript, Turnstile, attestation). A proof-of-work the website's own web client computes is part of its protocol and is answered.
- Session cookies and website tokens are credentials, held like every Account token: never in a result, log or Artifact.
- Record the requested model and mode apart from those the website reports. Usage the website does not report is unknown, never guessed.

System's Worker code is TypeScript with no Python of its own. Port AGX's MIT protocol code, keeping its source, revision and license under [ADR-0001](ADR-0001-control-plane-boundaries.md). A client the operator installs, such as the muse-cli command (MIT) that speaks muse.ai's protocol, runs as a process, as a coding CLI does: System takes none of its code.

Isolate Attempt outputs. Coordinate changes to shared settings. Reconcile a possibly delivered request before repeating it.

### Any kind of Worker

The operator decided on 2026-12-21 that System works with any kind of Worker through one contract, whatever reaches the model: a CLI login, a website session or an API.

- One contract inside System, the `Worker` of `packages/work`. A Worker outside System joins through one row per external protocol.
- Any Worker can take a text step. A step that changes a repository needs a Runtime with a worktree.
- The part of a Worker's ref before the slash names the Provider that answers it, so steps that must go to different Providers rest on the ref.
- Free tiers and subscriptions only, each free tier's terms checked before its Account is listed, notably whether its prompts are used for training. A paid API is used only under a budget the operator sets; none is set.
- No Gateway: a service that fronts several Providers, such as OmniRoute, carries no Worker's turn (operator, 2026-12-22). Each website Provider has a row of its own that speaks its protocol. The trial of one Provider behind OmniRoute showed no practical gain over its own row ([RES-0018](../research/RES-0018-free-research-websites.md#outcome-2026-12-22)).

### Who chooses the Account

System chooses the Provider, model, tier and Account of every step, as Work's routing does. Only what a Provider itself reports, a limit and its reset, is a Quota reading.

### Failure classes and shadow checks

Record provider unavailability separately from adapter drift or process failure. Retry only confirmed-safe transient failures within policy. Never retry an unknown send blindly, through the same Account or another, or move to another Account unseen to work around an automation restriction or lock. Compare any new supported read path against the same authorized results in shadow: completeness, match rate and terminal evidence, not speed alone. Treat an unexplained mismatch as a failure.

Outside the website Worker decision above, do not use private provider protocols or extract credentials or responses through unsupported interfaces.

## Consequences

Verify provider-neutral mechanics with fixtures and real provider behavior separately with opt-in canaries. Raise concurrency only when measured outcomes support it. An Account or runtime can be replaced without moving the Work ledger.

## Changes

- 2026-12-20: allow subscription website Workers through direct web protocols, with explicit session and send rules, because the operator chose to use the website quota already paid for.
- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
- 2026-12-21: extend website Workers to DeepSeek and Kimi, whose free quota the operator chose to use; a web client's own proof-of-work is answered, a security challenge never.
- 2026-12-21: an Account runs as many Attempts at once as its row or its own entry allows (one by default), as the release of 2026-12-21 does; it no longer says one request at a time.
- 2026-12-21: one contract for every kind of Worker (CLI, website, API, Gateway); a Worker declares its Provider; free tiers and subscriptions only, a paid API under a budget the operator sets. System chooses the Account and a Gateway carries the turn on a pinned connection; a Gateway choosing among one Provider's Accounts waits on a paired trial. Moving a step to another registered Account is routing's open choice; an unseen move is not.
- 2026-12-21: add muse.ai, reached through the operator's muse-cli; a Gateway the operator chose may meet a website's challenge in its own way (OmniRoute's DeepSeek WAF cookies), while System's own code still solves none and a Gateway's traffic disguise stays off.
- 2026-12-22: no Gateway. The operator dropped OmniRoute, which showed no practical gain, and DeepSeek is reached through its own row again; the rules for a Gateway, the `openai-compatible` row and the Provider a Worker declares are gone with it. This replaces what the two entries of 2026-12-21 above say of a Gateway.
