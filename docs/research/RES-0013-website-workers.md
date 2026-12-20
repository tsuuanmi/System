---
id: RES-0013
type: research
status: active
date: 2026-12-20
summary: Qualify Gemini's direct web protocol first for subscription website Workers.
related: [ADR-0001, ADR-0006, RES-0007, architecture/component-boundaries]
---

# Website Workers

## Question

Can a Worker spend the operator's ChatGPT and Gemini website subscription quota
with dependable readback and recovery? [ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md)
records the operator's decision: Gemini's direct web protocol first, then ChatGPT;
Dots later. A browser transport is optional, not planned work: add it later only
if a provider needs a token, a challenge or a feature with no known protocol. Its
[strengths and costs](../../packages/website/README.md#direct-protocol-and-browser-automation)
live in the package README. Paid APIs are outside this investigation.

## Sources and findings

The following protocol evidence was read on 2026-12-20, not measured through a
live System Worker. The [`website` package](../../packages/website/README.md) implements
the HTTP text route against a localhost stand-in. A subsequent live run is recorded
in its [Seen on the live website](../../packages/website/README.md#seen-on-the-live-website) section.

- **[AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0)**,
  revision `51f8b9a823f64e67af7345398c587b745d1f6dc0`, Python,
  [MIT](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/LICENSE).
  Its [session code](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/src/agx_cli.py#L480-L495)
  names `__Secure-1PSID`, `__Secure-3PSID`, `__Secure-1PSIDTS` and
  `__Secure-1PSIDCC`; lines 1687–1705 use `SAPISIDHASH` authorization.
  [Transport](https://github.com/xsser/agx/blob/51f8b9a823f64e67af7345398c587b745d1f6dc0/src/agx_cli.py#L5701-L5766)
  is BG3 GraphQL over WebChannel at
  `https://geminiweb-pa.clients6.google.com/v1/executeGraphqlStream` (also line 329),
  with batchexecute control calls, including the model list (2925–3000).
  It targets the Gemini web Agent, selecting a mode category and thinking level
  (538–546, 3688–3705); streamed items become text, thoughts and a `c_…`
  conversation ID (4476–4500). Errors map 401/403/UNAUTHENTICATED to sign-in
  again and 429/RESOURCE_EXHAUSTED, 1037 and others to a usage limit (4465–4470).
  It has no Deep Research or ChatGPT support. The pinned web build label (327)
  makes website changes a breakage risk. The repository was created 2026-12-12:
  eight days old, with 29 commits at the reading, little maintenance evidence.
- **[HanaokaYuzu/Gemini-API](https://github.com/HanaokaYuzu/Gemini-API)**
  (`gemini_webapi`), Python, AGPL-3.0: StreamGenerate, Deep Research as a chat with
  `deep_research=True`, typed usage-limit, temporarily-blocked and invalid-model
  errors, and cookie rotation. Its README warns that device-bound session
  credentials can shorten cookie life to hours. It is a behaviour reference
  only; none of its code is translated into System.
- **ChatGPT:** [chat2api](https://github.com/lanqian528/chat2api) describes the
  direct client route. `POST /backend-api/conversation` needs a sentinel token,
  proof of work and a Turnstile token. Known clients are archived or stale:
  [revChatGPT](https://github.com/acheong08/ChatGPT) (2023), chat2api (2025-05).
  These client references do not qualify a route; the Coordinator's C0 check
  below supplies the live observation.
- **Account risk:** [OpenAI consumer terms](https://openai.com/policies/terms-of-use/)
  forbid programmatic output extraction and bypassing protective measures.
  Google forum reports describe [403 suspensions after third-party client use](https://discuss.ai.google.dev/t/i-am-writing-to-appeal-a-recent-403-permission-denied-error/128200)
  and [continued restrictions after removing those tools](https://discuss.ai.google.dev/t/account-suspended-403-tos-on-antigravity-gemini-cli-appeal-submitted-seeking-escalation/141157).
  Those concern Antigravity/Gemini CLI, not a measured Gemini website suspension
  rate. The operator accepts possible terms violations and Account restrictions;
  this is not evidence of provider permission.

## ChatGPT C0 — 2026-12-20

Source: the Coordinator's check on two operator Accounts, `chatgpt-website/1`
and `chatgpt-website/2`, using sessions from an earlier website runtime. Node
`fetch` used a Chrome User-Agent. The initial requests sent no question. Both
Accounts returned the same results:

- `GET https://chatgpt.com/api/auth/session`: 200 JSON with an access token.
- `GET /backend-api/models`: 200; the default model was `gpt-6`, and `research`
  was listed.
- `POST /backend-api/sentinel/chat-requirements` with `{}`: 200 with a
  requirements token. It marked `proofofwork` (seed and difficulty), `turnstile`
  (`dx` program) and `so` (`collector_dx` and `snapshot_dx` programs) as required.
- Cloudflare challenged none of these requests.

With the operator's agreement, the Coordinator then sent one question on Account
1, carrying the requirements token and a proof-of-work answer, without Turnstile
or an `so` token. `POST /backend-api/f/conversation` returned 200
`text/event-stream`: 17 events, a conversation ID, model `gpt-6` and the requested
answer. The proof took 4 tries at difficulty `06b51f` (SHA3-512).

Turnstile and `so` were requested but not enforced on that turn. One turn is one
observation, not qualification of a ChatGPT Worker: the site can start enforcing
them at any time. No ChatGPT Worker is implemented in this package.

## Observations of an earlier website runtime

Source: counts from the Attempt records of an earlier website runtime of this
operator, covering 2026-11-08 to 2026-12-08, as summarised on 2026-12-08; the raw
records were not remeasured here.
That runtime used one headed Chrome per Account and read rendered pages on both
websites. Of 500 website Attempts, 474 succeeded, 2 were cancelled and 24 failed:
17 wrote no output block, 2 drifted at model selection, 2 hit the answer clock,
1 failed on an attachment, 1 on sign-out and 1 on a site error.

A send marked attempted before the click was never repeated. With no reattach,
a Host restart re-ran the step in a new chat. The websites reported no quota.
Gemini's deeper modes failed in all 11 trials, so its tiers were set to Auto.
These observations describe that runtime, not AGX or the proposed direct route.

## Limits

The live `auto` run is recorded in the package README’s
[Seen on the live website](../../packages/website/README.md#seen-on-the-live-website)
section. Cookie refresh and recovery remain unqualified. These observations do
not qualify other requested modes. ChatGPT's [C0 check](#chatgpt-c0--2026-12-20)
observed one answer outside a System Worker; it does not establish dependable
execution, recovery or stable token requirements. Unknown website usage stays unknown.
The TypeScript package ports AGX's MIT protocol code with its source, revision
and license retained under [ADR-0001](../decisions/ADR-0001-control-plane-boundaries.md);
there is no Python at run time. Website drift and credential lifetime remain risks.

## Plan

- **M0 — Coordinator, live website:** make one request through the ported route on
  the operator's Account; establish how cookies are obtained and refreshed on
  the Host machine.
- **M1a — one Work:** add the package and one Gemini website row behind the existing
  [`WorkerPort`](../../packages/work/src/ports.ts), off by default, tested against
  a stand-in of the website. Carry it first through `brainstorm`, since `research`
  does not exist yet. Change nothing in `packages/work`. A Host restart mid-answer
  sends the step again in a new conversation. Exercise ADR-0006's send, session
  and unavailability rules.
- **M1b — set aside (operator, 2026-12-20):** website questions go as temporary
  chats, which a Host restart cannot reattach: a temporary ChatGPT turn returned 404
  when read by its ID. The design below holds for a stored turn only. It was to
  keep the conversation ID in the Attempt record so a Host
  restart reattaches instead of sending again. This is the typed gap: `settle`
  ends local processes only, and `WorkerResult` holds no remote ID. This needs a
  durable recovery contract, not an assumption that stopping a process stops the
  website request.
- **M2 — paired trial:** about ten paired questions against a Claude Code Worker
  with web search. Measure accepted answers per Attempt, failures by class and
  operator minutes, including unsuccessful Attempts in the denominator.
- **Later:** Deep Research and Dots.

### ChatGPT

- **C0 — done:** the [2026-12-20 check](#chatgpt-c0--2026-12-20) and one question
  above. This is a feasibility observation, not a qualified Worker.
- **C1 — one Work:** add a `chatgpt-website` row in `packages/website`, accepting
  only `auto` (the website's default model). Keep the same rules as Gemini:
  send once, report unavailable classes, redact credentials and allow one active
  Attempt per Account. Test against a stand-in. Choose code to port by its
  license, as with AGX. Start only after Gemini `auto` has run stably in real Works.
- **C2 — live qualification:** run on both Accounts, then brainstorm ideas beside
  Gemini and Codex.

If Turnstile or `so` become enforced, the proposed route is a hybrid: a browser
holds the session and supplies tokens while HTTP carries the turn. That requires
an [ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers)
amendment first; it is not authorized by the current challenge rule. This is a
condition for considering the optional browser transport, not planned browser work.
