---
id: ADR-0006
type: decision
status: proposed
date: 2026-12-20
summary: "Keep every kind of Worker (CLI, website, API, Gateway) behind one contract, with System choosing the Account."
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
- On sign-out, a security challenge or a usage limit, report the Worker unavailable. Work's routing may then give the step to another of the operator's registered Accounts, in the open and recorded. Never let a Worker or a Gateway move to another Account unseen, or create or buy Accounts to get around a limit. System's own code never solves a security challenge (WAF, JavaScript, Turnstile, attestation). A proof-of-work the website's own web client computes is part of its protocol and is answered. A Gateway is the one exception, in [Who chooses the Account](#who-chooses-the-account).
- Session cookies and website tokens are credentials, held like every Account token: never in a result, log or Artifact.
- Record the requested model and mode apart from those the website reports. Usage the website does not report is unknown, never guessed.

System's Worker code is TypeScript with no Python of its own. Port AGX's MIT protocol code, keeping its source, revision and license under [ADR-0001](ADR-0001-control-plane-boundaries.md). A client the operator installs, such as the muse-cli command (MIT) that speaks muse.ai's protocol, runs as a process, as a coding CLI does: System takes none of its code.

Isolate Attempt outputs. Coordinate changes to shared settings. Reconcile a possibly delivered request before repeating it.

### Any kind of Worker

The operator decided on 2026-12-21 that System works with any kind of Worker through one contract, whatever reaches the model: a CLI login, a website session, an API or a Gateway.

- One contract inside System, the `Worker` of `packages/work`. A Worker outside System joins through one row per external protocol. The first is the `openai-compatible` row (a streamed chat), whose Accounts each name their endpoint: a Gateway such as OmniRoute, or a Provider's own API.
- Any Worker can take a text step. A step that changes a repository needs a Runtime with a worktree.
- A Worker declares the Provider that really answers; one that declares none is named by its ref's prefix. A Gateway is not a Provider: a Gateway that fronts several Providers gives as many, and one Provider reached two ways counts once, so steps that must go to different Providers rest on the declared Provider.
- Free tiers and subscriptions only, each free tier's terms checked before its Account is listed, notably whether its prompts are used for training. A paid API is used only under a budget the operator sets; none is set.
- A website Provider may be reached through a Gateway instead of a row of its own (operator, 2026-12-21), so that System keeps no second copy of a protocol a Gateway already maintains. A direct row is replaced only when a paired trial shows the Gateway's route at least as good.

### Who chooses the Account

System chooses the Provider, model, tier and Account of every step, as Work's routing does. A Gateway carries the turn and can report on its Accounts; it does not choose.

- One System Account is one pinned Gateway connection. No combo, model fallback or move to another connection is used. A Gateway holds one eligible connection per Provider, or each Account has a Gateway instance of its own.
- Only what a Provider itself reports, a limit and its reset, is a Quota reading. A Gateway's estimate is logged and never routed on. Its cooldown, banned and expired states map onto `over` and `signed-out`.
- A Gateway keeps its Accounts' credentials in its own store: a second credential boundary, accepted when it listens on loopback only, every request asks it to keep no log, cache or memory, and its key and data directory are protected like the credentials file. System holds only the Gateway's own key.
- A Gateway the operator chose as well maintained may meet a website's challenge in its own way, as OmniRoute's DeepSeek connection does with the website's WAF cookies. The operator accepted this on 2026-12-21, so that System reuses that project instead of rebuilding it. System does not patch, extend or copy that handling, and its own code still solves no challenge. A Gateway's disguise of its traffic, such as OmniRoute's TLS stealth, stays off.

Conditional, not taken: a Gateway may choose among the operator's own Accounts of one Provider that System names, if a paired trial shows that it (1) moves to another connection only before the turn is sent, (2) reports which connection answered, recorded as the Attempt's Account (an Attempt records only its Worker today: recording an Account apart from it changes the stored Work record, released only with a readback by the older release), and (3) knows an Account's state better than Work's routing does. System still chooses the Provider, model, tier, the independence of a Work's lanes and the concurrency of the Accounts it names. A Gateway never chooses the Provider. The evidence goes to [RES-0018](../research/RES-0018-free-research-websites.md#omniroute-as-a-replaceable-external-runtime).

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
