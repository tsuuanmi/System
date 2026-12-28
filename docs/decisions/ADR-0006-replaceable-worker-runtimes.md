---
id: ADR-0006
status: accepted
date: 2026-12-28
summary: "Keep every kind of Worker (CLI, website, API) behind one contract, with System choosing the Account."
related: ["[[docs/architecture/component-boundaries]]", "[[docs/operations/execution-and-portability]]", "[[docs/research/RES-0013-website-workers]]", "[[docs/research/RES-0018-free-research-websites]]"]
---

# Use one Worker registry for every kind of Worker

## Context

Runtimes differ in capabilities, availability and capacity. A single registry can expose those differences without exposing credentials or allowing one Attempt to read another's private state.

## Decision

Register eligibility, readiness and capacity through one Worker contract. Runtimes use scoped credential handles and report health and concurrency; the credential service holds secrets, except that an Account signed in by its CLI keeps a login file in its own directory, and policy grants scope. A Coordinator reports unsupported or unavailable rather than reaching into a runtime's private state.

Use only authorized Accounts. Coding Workers use supported CLIs. Do not expose full operator or agent homes to an Attempt; record Runtime and Account references without storing secrets in results. Keep Runtime configuration versioned. Not built: the Host records no version of its settings, and the record of an Attempt names none; the operator can [keep the Host home under version control](../operations/setup.md#keep-the-host-home-under-version-control).

### Website Workers

The operator accepted this section on 2026-12-20: spend the subscription quota of the ChatGPT and Gemini websites through the operator's own Accounts, without paid APIs. Each is reached through its own direct web protocol; a browser transport is optional and not planned. This is the exception to the restriction on private provider protocols below. The operator accepts that it may be outside provider terms and that an Account may be restricted; the evidence is in [RES-0013](../research/RES-0013-website-workers.md).

On 2026-12-21 the operator extended this section to the free quota of the DeepSeek and Kimi websites, on the same rules and with the same accepted risk. Their evidence is in [RES-0018](../research/RES-0018-free-research-websites.md). A DeepSeek or Kimi Worker deletes the chat it made after its turn, and only that chat.

The same day the operator added the free quota of [muse.ai](https://muse.ai/), on the same rules. Its terms do not forbid a user's own automated use; they forbid bulk scraping, distilling Muse and hiding automation. Its Account connects no apps. A Muse Worker opens a side chat for its turn and deletes it after, and never touches the main chat.

- Off by default: no Account listed, no Worker. Accounts are named by number, like every other Account.
- An Account runs as many Attempts at once as its row or its own entry allows, one by default.
- Within an Attempt a prompt is sent once. The one exception is Gemini's explicit refusal of the XSRF token, before it takes the turn: the same request then goes once more with a new token.
- A step whose turn gave no answer may go to another Worker, or outside a pool once more to the same one when it is back, even when the website may have accepted the turn, because a website step only writes a text. The same holds after a usage limit. After a sign-out, a text too long or the first stop of the Host during the step it may go only to another Worker, after a text too long to one of another Provider. The rules are in [Routing](../../packages/work/README.md#routing).
- A sign-out, a usage limit and a challenge that a row reads as a sign-out report the Worker unavailable. Gemini, ChatGPT, DeepSeek and Kimi read a login or challenge page in place of an answer so, the last three also a Cloudflare challenge, and ChatGPT a refusal for want of a Turnstile or `so` token. muse-cli names no challenge, so the Muse row reads only a refused login so.
- The WAF challenge of DeepSeek is a plain failure, and so is a proof-of-work a row cannot answer: it ends the Work, or in a pool its lane while enough reports can still come.
- After an unavailable Worker, Work's routing may give the step to another of the operator's registered Accounts, in the open and recorded. System and its Workers never create or obtain an Account themselves, and never move to another Account unseen. Which website Accounts are listed in the settings is the operator's own decision, whatever the origin of an Account, and at the operator's own risk: it may end at any time, and another person may still be able to open it (operator, 2026-12-28). An Account to which another person may still have access gets only Tasks that hold nothing private, and no kind of work may depend on such an Account alone. Not built: System checks neither of these two limits. System's own code never solves a security challenge (WAF, JavaScript, Turnstile, attestation). A proof-of-work the website's own web client computes is part of its protocol and is answered.
- Session cookies and website tokens are credentials, held like every Account token: never in a result, log or Artifact.
- Record the requested model and mode apart from those the website reports. Usage the website does not report is unknown, never guessed.

System's Worker code is TypeScript with no Python of its own. Port AGX's MIT protocol code, keeping its source, revision and license under [ADR-0001](ADR-0001-control-plane-boundaries.md). A client the operator installs, such as the muse-cli command (MIT) that speaks muse.ai's protocol, runs as a process, as a coding CLI does: System takes none of its code.

Isolate Attempt outputs. Coordinate changes to shared settings. Give a step out again only when its earlier Attempt has ended or is known to have stopped. The one exception is a turn of a website row on another machine, which [ADR-0004](ADR-0004-authorization-and-isolation.md#placement-and-portability) records.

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

Record provider unavailability separately from adapter drift or process failure. Retry only confirmed-safe transient failures within policy. A step whose send has an unknown outcome is given out again only as [Website Workers](#website-workers) says, in the open and recorded. When a provider says that it has blocked an Account, no other Account of that provider gets a step until that one holds another login, works or is out of the settings, as [Work's routing](../../packages/work/README.md#when-a-provider-blocks-an-account) says (operator, 2026-12-24). Never move to another Account unseen, or work around a limit, a lock or an automation restriction. Compare any new supported read path against the same authorized results in shadow: completeness, match rate and terminal evidence, not speed alone. Treat an unexplained mismatch as a failure. Not built: this comparison; no code or test makes it.

Outside the website Worker decision above, do not use private provider protocols or extract credentials or responses through unsupported interfaces.

## Consequences

Verify provider-neutral mechanics with fixtures and real provider behavior separately with opt-in canaries. Raise concurrency only when measured outcomes support it. An Account or runtime can be replaced without moving the Work ledger.

## Changes

- 2026-12-20: allow subscription website Workers through direct web protocols, because the operator chose to use the website quota already paid for.
- 2026-12-21: extend website Workers to DeepSeek, Kimi and muse.ai, whose free quota the operator chose to use; a web client's own proof-of-work is answered, a security challenge never.
- 2026-12-21: an Account runs as many Attempts at once as its row or its own entry allows, one by default.
- 2026-12-21: one contract for every kind of Worker, on free tiers and subscriptions only; System chooses the Account, and only an unseen move to another one is forbidden.
- 2026-12-22: no Gateway: the operator dropped OmniRoute, which showed no practical gain, and DeepSeek is reached through its own row.
- 2026-12-24: a website step whose turn gave no answer may be given out again, because it only writes a text; and the WAF challenge of DeepSeek is a plain failure, not an unavailable Worker.
- 2026-12-24: a block of one Account pauses its provider, because the same use can get the next Account blocked too.
- 2026-12-24: the operator accepted this record.
- 2026-12-25: versions of the Runtime configuration and the shadow comparison of a new read path are marked not built, because neither exists in the code.
- 2026-12-28: the operator decides which website Accounts are listed, whatever their origin, and accepts the risk; System and its Workers still never create or obtain one, and an Account that another person may still open is limited to Tasks that hold nothing private.
