---
id: RES-0018
type: research
status: active
date: 2026-12-21
summary: Map free consumer research websites, maintained website-quota clients and whether OmniRoute can replace direct provider adapters without transferring System control.
related: [ADR-0006, RES-0007, RES-0013, architecture/component-boundaries]
---

# Free-first research websites and open-source website-quota clients

## Question

Which web services can add useful research capability to System at no subscription
or API cost, and which are worth qualifying as additional Workers? The requested
starting set is Kimi, Qwen and DeepSeek, preferably without signing in. Claude and
Perplexity are intentionally excluded.
Meta Muse is a future, account-dependent candidate.

## Decision this research informs

Which providers should be tested next, which capabilities they may earn, and
whether an integration belongs in the website-session package or another existing
supported boundary.

## Scope and evidence standard

This is a provider inventory, not an integration or an entitlement claim.

- "Free" means a provider documents a $0 web/app tier or a free usage allowance.
  A limited allowance is not described as unlimited.
- A free chat/search feature is not the same as a free autonomous Deep Research
  agent. The table says which one the provider documents.
- A product page is evidence that a feature exists, not evidence that it is
  available to every account, in every country, or through a supported automation
  interface.
- The provider must be tested with a real free account before System relies on
  its quota, model identity, citations, concurrency or availability.
- The target is consumer website access using the operator's own free allowance
  or an existing website subscription, not a separately billed developer API.
  A website-session client is not automatically provider-authorized.
- [ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers)
  allows website Workers for ChatGPT and Gemini, and since 2026-12-21 for
  DeepSeek and Kimi. This inventory does not authorize any other website.
- Do not solve WAF, JavaScript, Turnstile or attestation challenges, evade limits,
  farm accounts or rotate Accounts to get around a restriction. Stop and report
  the provider unavailable. A normal web-client proof-of-work is distinct from
  defeating an anti-abuse challenge.
- Claude and Perplexity are omitted from this free-first shortlist by request.

The source review was made on 2026-12-21. Free plans, feature names, quotas and
regional access can change; recheck the linked first-party pages before a live
qualification.

## Shortlist

| Provider | What the free tier documents | Research class | Priority and caveat |
| --- | --- | --- | --- |
| [Kimi](https://www.kimi.ai/) | Kimi's official Deep Research page says the feature is available on the free plan with a limited monthly allowance. Its help page says usage is measured by token consumption rather than a fixed query count. | **Autonomous multi-step web research.** The provider describes clarification, autonomous execution, source retrieval and cited reports. | **Row `kimi-website`** for its Chat models with search (see [the live trial](#live-trial-2026-12-21)); Deep Research is not called. Its allowance and quotations remain to measure. [Deep Research](https://www.kimi.ai/features/deep-research); [membership overview](https://www.kimi.ai/help/membership/membership-overview). |
| [Qwen](https://qwen.ai/) | Qwen describes its consumer assistant as free and open to use. Its official homepage lists Deep Research as a product feature and describes multi-step internet searches and analytical reports. It does not publish a precise free Deep Research allowance on the page reviewed. | **Autonomous multi-step web research.** A direct fit for a whole research task if the mode is available on the operator's account. | **Blocked.** A signed-in turn met a WAF challenge (see [the live trial](#live-trial-2026-12-21)). The homepage renders in the browser, so its claims were not checked again here. [Qwen](https://qwen.ai/). |
| [DeepSeek](https://chat.deepseek.com/) | The download page describes the consumer assistant as free. The signed-in web chat offers DeepThink and Search as two switches (seen 2026-12-21). | **Web search plus reasoning, not a verified dedicated Deep Research report agent.** The separate API docs describe a multi-step "deep thinking search" tool, but that API feature does not prove the consumer website exposes the same callable interface. | **Row `deepseek-website`** (see [the live trial](#live-trial-2026-12-21)). With Search on it opened pages and cited them; grant `research.investigate` only after the paired trial. [Official download page](https://www.deepseek.com/en/download/); [API Web Tools](https://api-docs.deepseek.com/guides/web_tools/). |
| [Elicit](https://elicit.com/) | The Basic plan is free with limited Research Agent and Research Report usage, unlimited search across more than 138 million papers, paper summaries and chat with papers. The Research Agent is available on all plans and can use the paper corpus and the wider web. | **Scientific-literature research.** Strong for papers, evidence tables and literature review; not a general replacement for broad web search. | **P1 — scientific research.** Test for research questions where peer-reviewed literature is the intended evidence base. [Pricing](https://elicit.com/pricing); [Research Agent workflows](https://support.elicit.com/en/articles/14757543-getting-started-with-elicit-which-workflow-should-i-use). |
| [Consensus](https://consensus.app/) | The Free plan is $0 and includes limited Research Agent, paper search, data extraction and API/MCP usage. Its Research Agent supports multi-step questions and citation-backed answers over scholarly research. | **Scientific-literature research.** Useful for paper discovery, study comparison and evidence-backed answers. | **P1 — scientific research.** Confirm the monthly allowance and whether its output can provide verbatim passages, not only citation metadata. [Plans](https://help.consensus.app/en/articles/10087865-subscription-plans); [Research Agent](https://help.consensus.app/en/articles/12641232-research-agent). |
| [Grok](https://grok.com/) | xAI's Free plan lists real-time web and X search. | **Live web/social search.** A second source-discovery Worker, not a verified free Deep Research agent. | **P1 — search Worker.** Test source diversity, page opening and citation completeness. Do not assume the paid Expert/DeepSearch capability is included in Free. [xAI pricing](https://x.ai/pricing). |
| [Le Chat](https://chat.mistral.ai/) | The Free plan includes limited messages and web searches. Mistral says long-horizon tasks and fuller agent access require Pro. | **General web search and short tasks.** | **P1 — optional search Worker.** Lower priority than Kimi, Qwen and DeepSeek for a free-first research lane. [Pricing](https://mistral.ai/pricing/); [product FAQ](https://mistral.ai/products/vibe/). |
| [NotebookLM](https://notebooklm.google/) | Google documents a Free-user limit of up to 50 sources per notebook and a Fast Research flow that discovers web or Drive sources. The help page also describes using Gemini Deep Research inside NotebookLM, but does not establish that every Deep Research use is free. | **Source-grounded research companion.** Best when System or a person has already selected a bounded set of documents and wants answers grounded in those sources. | **P1 — companion, not a general Worker.** Confirm which research modes the account can use at no cost. [Source discovery and limits](https://support.google.com/gemininotebook/answer/16215270?hl=en). |
| [SciSpace](https://scispace.com/) | SciSpace offers free access with limits and describes research-paper search, literature review, paper chat and multi-paper analysis. | **Scientific-paper discovery and analysis.** | **P2 — specialist candidate.** Verify which agent functions remain available on the free tier and whether outputs expose exact source passages. [Literature review](https://scispace.com/literature-review); [pricing](https://scispace.com/typeset-pricing/). |
| [Genspark](https://www.genspark.ai/) | Free accounts receive 100 daily credits, subject to a lifetime allowance, and have limited access to agents. Free users may run Super Agent tasks on credits, but the documented no-cost weekly Free Quota for Deep Research applies to paid plans, not the Free plan. | **Credit-limited agent platform.** | **Watchlist, not a core free Deep Research choice.** A free account may be useful for a short trial, but Deep Research should not be counted as a dependable free entitlement. [Membership plans](https://www.genspark.ai/helpcenter/membership-plans); [credits guide](https://www.genspark.ai/helpcenter/credits-guide). |

## Live trial, 2026-12-21

The operator signed in to each website in a browser and stored its token or
cookies in the Host home's credentials file; a turn was then sent from Node over
the website's own web protocol, as a website Worker would.

| Website | Without signing in | Signed in | Outcome |
| --- | --- | --- | --- |
| DeepSeek | Refused: code 40002, missing token. | The API took the token, set a proof-of-work the web client also computes, and answered in every mode, with cited pages when Search was on. The page itself sits behind a WAF challenge; the API did not challenge. | Row [`deepseek-website`](../../packages/website/README.md#deepseek). |
| Kimi | Refused: 401, unauthenticated. | A refresh token gave an access token; Chat answered with search and citations. The free Account lists the instant Chat model and agent models that spend monthly credits; Deep Research is a separate assistant. | Row [`kimi-website`](../../packages/website/README.md#kimi), Chat models only. |
| Qwen | Not tried. | A chat was created, but the turn was answered with an Alibaba Cloud WAF challenge page. | Blocked; watchlist. |
| Meta's assistant (Muse) | Not tried. | With the browser's cookies and User-Agent, the website answered 403 and a JavaScript challenge. | Blocked. |
| Google AI Studio | Not tried. | The Google cookies that serve the Gemini row were signed in, but `GenerateContent` answered 403 (`API_KEY_SERVICE_BLOCKED`, then "the caller does not have permission"). The page's client carries a BotGuard attestation; that it is what the call lacks was not verified. | Blocked. |

None of the five answers a turn without an Account, so each Worker needs an
operator-made Account, free where the website allows it. Each new row was run
once through its adapter: DeepSeek in 4.2 seconds (`chat`) and 11.2 seconds
(`think-search`), Kimi in 2.3 seconds (`k28-instant`) and 44 seconds
(`k28-instant:low` with search). Both deleted the chat they created. Through a
scratch Host, a DeepSeek Work answered in 7.2 seconds (`search`); the Kimi Work
was refused as `quota` before any chat was made, the website naming a five-hour
credit limit of the free Account (`credit_5h_limit`). No allowance was measured.

## Future candidate: Meta Muse

[Meta Muse](https://www.meta.ai/) is recorded separately because the operator may have
an account later. Meta describes Muse as a personal agent that can browse the web,
work across connected apps and websites, and continue tasks in the background.
It is free with a usage limit. Meta announced availability in the UK on
2026-11-23 and the EU on 2026-12-07; the subscription help page says availability
is limited by region. Vietnam availability is not established by the sources
reviewed here.

Muse is not a dedicated Deep Research product. It may be valuable as a whole-task
agent or a user-authorized browser/connector workflow. The sources reviewed do not
document a third-party task submission, status, cancellation and result-retrieval
API. Do not create a private-protocol adapter by assumption. When an eligible
operator Account exists, first test the supported product experience, permissions,
audit trail, export/readback and whether a user-mediated handoff is practical.
On 2026-12-21 the web protocol answered a signed-in request with a JavaScript
challenge (see [the live trial](#live-trial-2026-12-21)), so a website Worker is
not possible without a browser.

Sources: [Meta Muse overview](https://ai.meta.com/muse/);
[UK launch](https://about.fb.com/news/2026/11/introducing-muse-in-the-uk-a-personal-ai-agent-you-control/);
[EU launch](https://about.fb.com/news/2026/12/meet-muse-your-personal-ai-agent-now-in-the-eu/);
[regional subscription availability](https://www.meta.com/en-gb/help/subscriptions/1021145227643680/).

## Watchlist requiring better first-party evidence

Doubao, Tencent Yuanbao and Z.ai/GLM are worth revisiting, especially if an
operator already has an eligible account. In this review I did not find enough
current first-party documentation to classify a free consumer Deep Research
mode, its quota and its permitted integration path with confidence. Keep them
as watchlist entries rather than promising a free research Worker.

For each, verify: a public $0 tier; whether the free tier includes multi-step
web research rather than only chat/search; exact quota and regional restrictions;
citation and page-opening behavior; supported API/MCP/connector or permitted
browser use; and stable result readback.

## Open-source clients that reuse consumer website quota

This is the main project inventory for the operator's requirement: use a logged-in
consumer website account and its free allowance or existing subscription, rather
than a separately billed API. A local OpenAI-compatible endpoint is only a
transport adapter; it does not turn a website session into an official API or
grant permission to automate that site.

### Multi-provider gateways

| Project | Website-session providers relevant here | Licence and maintenance evidence | Assessment |
| --- | --- | --- | --- |
| [OmniRoute](https://github.com/cheaper-inference/OmniRoute) | Current release `v3.8.56` lists web-cookie providers for DeepSeek, Gemini, ChatGPT, Kimi and Meta Muse Spark, plus Doubao, HuggingChat, LMArena, Yuanbao, Z.ai and others. The generated provider reference lists 36 web-cookie providers in total; some are subscription-only and are not part of this free-first shortlist. | MIT; release branch commit `4f140e06`, 2026-12-21. Provider reference generated 2026-12-20. | **P0 — strongest landscape/reference project.** Closest match to a shared website-quota gateway. Study provider-specific adapters, credential boundaries, validation and retirement. It is a full gateway with its own routing and persistence, not a System package to embed wholesale. |
| [Chat2API](https://github.com/xiaoY233/Chat2API) | DeepSeek, GLM, Kimi, MiniMax, Qwen and Z.ai consumer web clients; its docs also list Perplexity, which is excluded here. | GPL-3.0; latest main-branch commit observed 2026-05-28. Open PR activity continued later, but those changes were not merged to the default branch at this review. | **P1 — broad historical reference.** Useful provider inventory and model mapping. Main branch is stale relative to the current provider protocols; do not copy code into System without a GPL review. |
| [FreeLLM Gateway](https://github.com/abd84/freellm-gateway) | Gemini, ChatGPT and Kimi web sessions (also Claude, excluded). | MIT; only one public commit, 2026-09-23. | **Watchlist.** Attractive single-endpoint design, but one initial public release is insufficient maintenance evidence. Its README advertises automatic multi-account pooling and rotation on quota/error; do not use that behavior to evade an account limit. |

### Provider-specific clients

| Provider | Project | Licence / latest commit | What it demonstrates | Assessment |
| --- | --- | --- | --- | --- |
| Gemini | [HanaokaYuzu/Gemini-API](https://github.com/HanaokaYuzu/Gemini-API) | AGPL-3.0; 2026-11-10 | Gemini Web session client, streaming, model discovery and a programmatic Deep Research flow. Issue [#359](https://github.com/HanaokaYuzu/Gemini-API/issues/359) records a live free-account Deep Research run using the web-supported Flash model. | **P0 — Deep Research reference.** Strongest evidence found for reusing Gemini website quota for a whole research task. AGPL-3.0 means do not copy or link this code into System without a deliberate licence decision. |
| Gemini | [Nativu5/Gemini-FastAPI](https://github.com/Nativu5/Gemini-FastAPI) | MIT; 2026-12-10 | Local OpenAI-compatible server over Gemini Web sessions, Google Search, persistent conversations and multimodal input. | **P1 — wrapper reference.** Its `pyproject.toml` depends on `gemini-webapi` (AGPL-3.0); the MIT wrapper does not remove the dependency's licence obligations. |
| Gemini | [XD06/gemini-free-api](https://github.com/XD06/gemini-free-api) | MIT; 2026-11-19 | Go implementation of Gemini Web chat with streaming and OpenAI/Claude/Gemini-compatible surfaces. README documents simple tool invocation, image and file input. | **P1 — direct protocol reference.** No Deep Research support was established from its current README. Compare against the existing System Gemini Worker before considering code reuse. |
| DeepSeek | [Tsuev/opencode-deepseek](https://github.com/Tsuev/opencode-deepseek) | MIT; 2026-11-17 | Local OpenAI-compatible bridge to the free DeepSeek web chat for OpenCode agents. | **P1 — reference only.** Its README explicitly warns that automated web-chat traffic can result in account blocks; it does not establish a safe request pattern. |
| DeepSeek | [ForgetMeAI/FreeDeepseekAPI](https://github.com/ForgetMeAI/FreeDeepseekAPI) | MIT; 2026-10-07 | Local proxy using a separately authenticated Chrome profile, with OpenAI-compatible chat and streaming. | **P2 — browser-session reference.** Experimental and subject to private web-client drift. |
| Qwen | [SternI/qwen-web-proxy](https://github.com/SternI/qwen-web-proxy) | MIT; 2026-09-13 | Tampermonkey/browser-page bridge plus a local OpenAI-compatible proxy; README lists Qwen Chat, Deep Search/Thinking and Web Search. | **P2 — browser-owned fallback reference.** Maintenance is quiet since September. It does not establish that the operator's WAF-blocked direct route is now usable. |
| ChatGPT | [WLV-ZEDD/dsh-chatgpt-web](https://github.com/WLV-ZEDD/dsh-chatgpt-web) | MIT; 2026-10-26 | DeepSeek Harness provider using an authenticated local Chrome/Chromium session and browser automation, without OpenAI API credits. | **P1 — browser fallback reference.** Useful if the direct ChatGPT protocol becomes unavailable or a website-only feature requires the real UI; not a Deep Research engine. |

### What the current OmniRoute release actually supports

The [generated provider reference for `release/v3.8.56`](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/docs/reference/PROVIDER_REFERENCE.md)
is the source of truth for its current web-cookie registry:

- **Relevant free/consumer candidates:** `deepseek-web`, `gemini-web`,
  `chatgpt-web`, `kimi-web`, `muse-spark-web`, `doubao-web`,
  `huggingchat`, `lmarena`, `yuanbao-web`, `zai-web` and `notrack-web`.
  Account entitlements, regional access and current free allowances still need
  to be checked on the actual account.
- **Subscription-only entries deliberately excluded:** Claude Web, Perplexity
  Web, Grok Web and other subscription-labelled services.
- **Qwen Web is retired:** `qwen-web` / `qw` are absent from current dispatch
  and listed in [providerRetirement.ts](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/src/shared/constants/providerRetirement.ts).
  Older OmniRoute wiki pages and the June 2026 Qwen Web addition are stale.
- **Muse is present:** `muse-spark-web` is a current provider. Its
  [2026-12-20 changelog](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/changelog.d/fixes/22150-muse-spark-web.md)
  records fixes for long thinking streams and HTTP 401 classification. This
  does not guarantee it will pass the operator's earlier 403/JavaScript challenge.
- **Google AI Studio is not Gemini Web:** no Google AI Studio consumer-session
  provider was found in this registry. `tencent-aistudio-web` is a different
  product (Tencent) and is also retired.

OmniRoute's web-cookie adapters are primarily chat transports. Its quota-aware
fallback is useful for selecting another eligible provider, but must not be used
to rotate accounts to evade one provider's limit. Tool calling is provider-dependent
and often emulated; the registry does not make every provider a native Deep Research agent. The Gemini Deep Research capability documented by
`Gemini-API` is a separate, provider-specific finding.

### Projects not recommended for System

The following were found but should not be adopted as integration templates:

- [Godde3s/deepseek-free-api](https://github.com/Godde3s/deepseek-free-api)
  explicitly advertises a multi-account pool that bypasses rate limits.
- [Godde3s/qwen-free-api](https://github.com/Godde3s/qwen-free-api) and
  [FmcStore/qwen-api](https://github.com/FmcStore/qwen-api) rely on automated
  WAF/captcha handling or disposable-account token pools.
- [Chumdararith-LOU/deepseek_API_proxy](https://github.com/Chumdararith-LOU/deepseek_API_proxy)
  advertises WAF challenge handling and multi-account rotation.
- The standalone [xiaoY233/Kimi-Free-API](https://github.com/xiaoY233/Kimi-Free-API),
  [Qwen-Free-API](https://github.com/xiaoY233/Qwen-Free-API) and
  [DeepSeek-Free-API](https://github.com/xiaoY233/DeepSeek-Free-API) repositories
  say they are superseded by Chat2API. Their READMEs also warn that the original
  `LLM-Red-Team` upstreams contained malicious code following a supply-chain
  attack. Do not use old upstream images or copy unreviewed bundled artifacts.

System's rule remains: use one explicitly configured operator Account, obey its
actual allowance, never rotate Accounts to evade a restriction, and stop on a
WAF, JavaScript, Turnstile or attestation challenge. These projects are research
references, not evidence that a provider permits automated website access.


## OmniRoute as a replaceable external runtime

### Why evaluate it

[OmniRoute](https://github.com/cheaper-inference/OmniRoute) is the strongest
multi-provider candidate found for the operator's exact requirement: reuse
consumer website sessions and their existing free allowance or subscription,
rather than call separately billed developer APIs.

The review pins source to
[release/v3.8.56](https://github.com/cheaper-inference/OmniRoute/tree/release/v3.8.56),
commit 4f140e06286efb7f484da297c689d408fefa5ebd (2026-12-21). It is MIT
licensed. Its generated [Provider Reference](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/docs/reference/PROVIDER_REFERENCE.md)
lists 541 providers overall, including 36 in the Web Cookie category. The 541
count includes paid API, OAuth, local, search, media and other providers; it is
not a count of free website accounts.

The [README of its default branch](https://github.com/cheaper-inference/OmniRoute#readme),
read on 2026-12-21, heads with "~11.8B\* free tokens a month. 541 providers, 78
with free access. 311 distinct free models." Its own notes qualify each figure:

- The 11.8 billion tokens add up every catalog row, ended offers included;
  counting each shared quota once gives about 135 million a month.
- Of the 78 providers with free access, 75 need an API key, 1 needs none, 2 go
  through a tool account and none through a web chat.
- The 311 free models are spread over 369 catalog rows with free access; the
  catalog was audited on 2026-12-16.
- The tiers are the providers' own: "Bring your own provider accounts", each
  with its own limits, availability and terms.

So nearly all of that free access is free developer API tiers, not the website
quota the rows of this inventory spend. A free API tier is a supported interface,
outside ADR-0006's restriction on private protocols, and is a separate candidate:
each needs its own check of terms (notably whether free-tier prompts are used for
training) and its own qualification. None was measured here.

Current Web Cookie entries relevant to free/consumer research include:

- deepseek-web, gemini-web, chatgpt-web, kimi-web, muse-spark-web.
- doubao-web, huggingchat, lmarena, yuanbao-web, notrack-web, t3-web and zai-web.

This is a candidate inventory, not a promise that every provider is free,
available in Vietnam, usable on every account, or permitted for unattended
automation. Some Web Cookie entries are explicitly subscription products
(Claude, Perplexity, Grok, Poe, Blackbox and others) and are not part of the
free-first shortlist. The provider source also marks a number of adapters with
subscriptionRisk; treat that as a warning, not an entitlement or permission.

**Current retirement correction:** qwen-web / qw and
tencent-aistudio-web / tasw are in
[providerRetirement.ts](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/src/shared/constants/providerRetirement.ts).
The current registry does not dispatch Qwen Web or Tencent AI Studio Web.
Older provider tables, wiki entries or tutorials that show Qwen Web are stale.
Gemini Web is not Google AI Studio.

### Could System use OmniRoute instead of implementing each website protocol?

**Yes, as a candidate external execution runtime; not as a replacement for
System's control plane.** OmniRoute exposes an OpenAI-compatible
POST /v1/chat/completions API with SSE streaming and an Anthropic-compatible
surface. Its public contract documents client cancellation propagation,
sanitized errors, a per-request connection pin and request correlation headers.
That gives System a possible thin Worker adapter instead of a new
provider-specific HTTP protocol implementation for every website.

The intended boundary would be:

1. The operator deploys and maintains a local/private OmniRoute instance and
   signs in the allowed website Accounts there.
2. The Host Profile maps a System Account reference to an OmniRoute endpoint,
   one exact provider/model ID and one OmniRoute connection ID.
3. System's Worker sends the existing Work prompt through the OpenAI-compatible
   endpoint, parses the stream, and returns one text Attempt.
4. System continues to own Work admission, Attempt state, send-once policy,
   Artifacts, provenance, citation reconstruction, verification, recovery and
   provider selection.
5. OmniRoute owns only the upstream website transport and its local session
   storage. It must not become a second System scheduler, research ledger or
   workflow engine.

This could allow one generic adapter to reach several OmniRoute Web Cookie
providers. It could also replace the current direct DeepSeek/Kimi/Gemini/ChatGPT
protocol code over time if paired tests show equal or better outcomes. Do not
vendor or copy OmniRoute's full router into System merely to obtain this benefit.

### OmniRoute, AGX and System are different layers

| Project | Primary role | What System could reuse |
| --- | --- | --- |
| [AGX](https://github.com/xsser/agx) | Specialized Gemini Web / Antigravity quota bridge, including MCP and agent-oriented workflows. | A provider-specific Gemini runtime where its native agent behavior is better than a generic chat turn. Keep its account and transport assumptions isolated. |
| [OmniRoute](https://github.com/cheaper-inference/OmniRoute) | General multi-provider gateway, including many Web Cookie transports behind OpenAI/Anthropic-compatible endpoints. | A generic external chat Worker transport for several website providers, if connection isolation and evidence survive qualification. |
| System | Work control plane and research/evidence workflow. | Owns Work, Attempt, Account authorization, Artifacts, provenance, recovery, synthesis and verification. |

OmniRoute is not a replacement for AGX's Gemini-specific agent behavior, and
neither AGX nor OmniRoute replaces System's control plane. They are alternative
or complementary execution runtimes. Choose by measured capability: if a
provider-native research agent is available and materially better, call it as
one whole-task Worker; if only chat/search is available, let the existing System
Research Workflow orchestrate the independent lanes and verify the resulting
evidence. Do not infer Deep Research support from a provider appearing in a
gateway's model catalog.

### Account isolation: a critical caveat

OmniRoute documents x-omniroute-connection as a strict pin for a
single-model request on /v1/chat/completions, /v1/messages and
/v1/responses. Combos ignore this header. More importantly, the pin is
released for **subsequent requests** when the connection is cooling down,
quota-exhausted or quota-policy blocked; those later requests can fall back to
other connections for that provider.

That default behavior does not by itself satisfy System's rule that a Worker
must not move to another Account to get around a usage limit.

For an initial qualification, use all of these constraints:

- Do not use OmniRoute combos, auto-routing, model fallback chains or cross-provider
  fallback for System Attempts.
- Address one explicit provider/model and pass the exact
  x-omniroute-connection for that request.
- Keep only **one connection for that provider in the OmniRoute instance's
  eligible pool**. If multiple Accounts are required, evaluate isolated
  per-Account OmniRoute instances rather than putting sibling Accounts in one
  pool. This is a conservative containment choice, not a claim that per-request
  pinning alone prevents later fallback.
- Treat quota, cooldown, sign-out, challenge and blocked responses as
  terminal for that System Account. Do not re-submit the same Work through a
  different OmniRoute connection.
- A combo or a gateway configuration that silently falls back is disqualified
  unless a future qualification proves a provider/account allowlist is enforced
  for the entire request and all retries.

The [API Reference — Account pinning](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/docs/reference/API_REFERENCE.md#account-pinning-per-request)
documents these semantics. The [Session Sync Extension guide](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/docs/guides/SESSION-SYNC-EXTENSION.md)
also demonstrates priority fallback across website models; System should not
enable that fallback behavior.

### What remains System-owned

| Concern | Owner in the proposed arrangement |
| --- | --- |
| Intent, Work, Attempt and workflow | System |
| Account reference and which Worker may run | System |
| Provider session cookie/token storage | OmniRoute, isolated local data directory |
| Exact connection mapping | System Profile, resolved to OmniRoute connection ID |
| Provider protocol, streaming and session renewal | OmniRoute |
| Retry after unknown send | System policy; never blindly retry |
| Durable recovery and Artifact provenance | System |
| Citation verification and verdict | System |
| Research planning and synthesis | Existing System Research Workflow |

A thin adapter should use the existing Worker contract. It must not expose
OmniRoute management credentials to a Worker prompt or Artifact. The gateway API
key belongs in the Host credential store; connection IDs and model identifiers
are configuration, not secrets. The provider's website credentials remain in
OmniRoute's private data directory, so this introduces a second credential
boundary that must be explicit and operator-managed.

### Account management OmniRoute could take over

The operator noted on 2026-12-21 that OmniRoute could replace part of System's
current Account management, and do it more effectively. Compared with what
[Work's routing](../../packages/work/README.md#routing) and the website rows do
today:

| Concern | System today | OmniRoute, by its documents | Candidate |
| --- | --- | --- | --- |
| Quota of a website Account | No reading: the website rows have no `quota`, so routing keeps them blind; a quota failure makes the Account [rest](../../packages/work/README.md#how-long-an-account-rests). | Usage and limits per connection, and live used and remaining free-tier tokens on its dashboard; for a Web Cookie provider that reports no usage, an estimate of about four characters per token. | A reading from OmniRoute could answer the Worker port's `quota`, where it is the provider's own limit; an estimate stays marked as one, never a reading. |
| State after a failure | `signed-out`, `over` and `resting`, for a rest that doubles at each failure in a row. | Connection cooldown with exponential backoff, circuit breaker, model lockout; banned, expired and out-of-credit as terminal states. | Finer states, mapped onto `over` and `signed-out`. |
| Session renewal | None: a person signs in again and replaces the credential. | Provider protocol and session renewal (see the table above). | Fewer operator interventions, if measured. |
| Choice among Accounts | Work's routing: fewest running Attempts, then a week about to reset, then most headroom. | 22 routing strategies, combos with fallback. | Stays System's: a second chooser would be a second scheduler and could move to another Account to get around a limit ([Account isolation](#account-isolation-a-critical-caveat)). |
| Credential storage | The Host home's credentials file, resolved anew for every Attempt. | Encrypted fields in its SQLite store. | A second credential boundary (see [What remains System-owned](#what-remains-system-owned)). |

"More effectively" is a hypothesis for O2 to measure: operator minutes spent
signing in again and replacing credentials, Attempts that end `signed-out` or
`quota`, and time an Account is taken as full when it is not (for example the
5-hour window against the provider's real reset, such as Kimi's five-hour credit
limit). None of these was measured here.

### Privacy, persistence and observability

OmniRoute stores provider connections and operational state in SQLite (WAL).
Its database guide documents field-level AES-256-GCM encryption for sensitive
credential fields, but explicitly says this is **not whole-database, request-log
or backup encryption**. The call_logs payload artifacts may persist request
and response bodies when logging is enabled. Its STORAGE_ENCRYPTION_KEY
must be managed and backed up with the data directory; losing the key can make
stored credentials unreadable.

For a System integration trial:

- Bind the API and dashboard to loopback/private interfaces; never expose the
  management dashboard or unauthenticated database/Redis sidecars to the LAN.
- Use a dedicated, least-privilege OmniRoute API key. Keep it in System's
  credential service, not in Profile YAML or prompts.
- Set x-omniroute-no-log: true so request/response payloads are omitted from
  OmniRoute call logs; operational metadata still exists.
- Set X-OmniRoute-No-Cache: true so a research Attempt is not silently served
  from semantic cache.
- Set x-omniroute-no-memory: true so OmniRoute does not inject a second
  memory/skills context into a prompt already assembled by System.
- Protect the SQLite data directory, server.env, encryption key and backups.
  Field encryption does not protect logs or backup files.

Sources: [Database Guide](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/docs/ops/DATABASE_GUIDE.md),
[API Reference](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/docs/reference/API_REFERENCE.md),
[Authorization Guide](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/docs/architecture/AUTHZ_GUIDE.md).

### Limits that prevent an immediate replacement decision

- OmniRoute's OpenAI-compatible API is a transport contract, not a guarantee
  that each web provider supports every parameter, tool call, reasoning mode or
  citation format. The provider reference labels tool calling as native,
  emulated or absent.
- A provider appearing in the 36-entry Web Cookie registry does not make it a
  native Deep Research agent. Treat most entries as chat transports unless the
  provider-specific implementation and live behavior prove otherwise.
- OmniRoute's usage guide says some Web Cookie providers do not return token
  usage; OmniRoute estimates tokens using approximately four characters per
  token. This is not the provider's real subscription quota. System must leave
  quota/cost unknown unless the provider reports an authoritative value.
- The generic API documents a five-second Idempotency-Key deduplication window;
  this is not a durable receipt for a Host restart. The separately documented
  Gemini stream replay uses bounded in-memory receipts and has additional
  eligibility limits. System's Work ledger, send-once behavior and recovery
  remain authoritative.
- Cancellation is documented at the client stream boundary. Qualification must
  verify what happens upstream when System aborts; do not assume closing the
  local stream proves the website stopped generating.
- Citation URLs, source titles, exact quotations and search provenance must be
  tested separately for each provider. An OpenAI-compatible response alone is
  not enough for System's citation gate.
- The gateway's private web protocols can break when websites change. Its
  maintenance burden is smaller for System only if OmniRoute itself remains
  maintained and its adapters stay qualified.

Sources: [OpenAI Compatibility](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/docs/reference/OPENAI_COMPATIBILITY.md),
[Usage Quota Guide](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/docs/guides/USAGE_QUOTA_GUIDE.md),
[Provider Reference](https://github.com/cheaper-inference/OmniRoute/blob/release/v3.8.56/docs/reference/PROVIDER_REFERENCE.md).

### Qualification plan before adoption

**O0 — local runtime and account boundary**

- Pin the OmniRoute release/commit and run it as a separate local service.
- Configure one operator-authorized Account per provider pool; use no combos.
- Verify one exact connection ID can be pinned and a quota/429 response does not
  route a later Attempt to another Account.
- Verify the API and management surfaces are reachable only from the Host.
- Confirm provider credentials are encrypted at rest and request bodies are not
  retained in gateway logs.

**O1 — thin Worker adapter**

- Implement only the generic OpenAI-compatible client boundary, not new
  provider-specific web protocols.
- Map System Account ref → OmniRoute base URL + connection ID + explicit
  provider/model.
- Parse SSE to one text result; retain reported provider/model and duration.
- Propagate AbortSignal; never automatically replay an uncertain send.
- Map only proven quota/sign-out states to Worker unavailability. Unknown
  gateway errors remain failed Attempts.
- Keep System prompt, Memory, Workflow, Artifacts and Verifiers unchanged.

**O2 — paired live comparison**

Run the same prompts through the existing direct DeepSeek/Kimi Workers and
OmniRoute for the same provider Account. Compare:

- success/failure and accepted result per Attempt;
- time to first token and total duration;
- citation URL retention, source diversity and exact-quotation gate pass rate;
- requested vs reported model/mode;
- account identity and whether any fallback occurred;
- cancellation behavior and unknown-send behavior;
- provider-reported quota vs estimated/unknown usage;
- Host restart behavior and operator maintenance time;
- the Account-management measures of [the section above](#account-management-omniroute-could-take-over).

**O3 — replace, retain or reject**

If OmniRoute is materially better and passes every System invariant, replace
the corresponding direct adapter with the generic external-runtime Worker and
retire duplicate protocol code after a migration window. If it fails a provider
or invariant, keep that provider's direct Worker only where its separate
qualification and ADR authorization permit it. Do not keep both implementations
indefinitely without a measured reason.

### Current recommendation

**P0 — qualify OmniRoute as an external runtime before adding more direct website
protocol adapters.** Do not yet replace the four current System rows or merge a
new generic adapter based only on documentation. The DeepSeek and Kimi direct rows
remain the current experimental baseline; no research.investigate
capability is granted until O2 passes.

This is consistent with System's philosophy: reuse a maintained tool when it
does the job better, but preserve System's control, evidence and verification.
It does not change ADR-0006, which allows website Workers for ChatGPT and Gemini
and, since 2026-12-21, for DeepSeek and Kimi. A website beyond those four,
OmniRoute-backed or not, needs an ADR-0006 decision before it becomes a Worker.

### Outcome, 2026-12-22

DeepSeek ran behind OmniRoute (`deepseek-v4-pro-search`) from 2026-12-21. The operator
dropped OmniRoute on 2026-12-22 because it showed no practical gain, and System
reaches DeepSeek through its own row again
([ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md)). Before that, the
prompts of five recent `research` reports were sent through the `deepseek-website`
row on the same website, and System's citation check read every answer the same day:

| Route | Turns | Reports | Quotations found on their page | Duration |
| --- | --- | --- | --- | --- |
| OmniRoute, the stored answers | 5 | 5 | 13 of 32 | 9 to 16 s |
| Own row, `search` | 5 | 5 | 14 of 37 | 9 to 15 s |
| Own row, `think-search` | 13 | 8 | 79 of 105 | 65 to 131 s |

Of the 13 `think-search` turns, 3 were refused as too frequent and 2 ended after one
sentence that only announced the search. The turns ran one after another while the
Host's own Schedules used the website, so the refusals measure that load, not the
website's limit, which it does not state. One report of 15 quotations gave no
address for any of them. Five questions are a small sample.

## Fit with System

The existing architecture is sufficient for the first qualification. Do not add
a second scheduler, provider registry, research ledger or orchestration engine.

- A candidate that can independently open public pages and return a report with
  verifiable source URLs may qualify for `research.investigate`.
- `research.synthesis` is optional and should be granted only after a separate
  test shows that the provider can synthesize the two lane reports reliably.
- A provider's own Deep Research mode is one possible implementation of a single
  Worker Attempt. System should not force that agent to expose its internal plan
  or rebuild the same search loop.
- The current `research` Workflow still owns the two independent lanes,
  synthesis, quotation reconstruction and deterministic citation gate. The
  citation gate checks that quoted words occur on the cited page; it does not
  prove that the quotation entails the surrounding claim.
- `packages/website` is for website-session Workers. A provider-supported API,
  MCP connector or other execution boundary should be placed where its lifecycle
  belongs; do not force every provider into this package because it has a website.
- Record the actual provider, model/mode, source URLs, output, duration and
  failure class. Unknown free quota or cost remains unknown, never zero.

## Qualification plan

**M0 — free-account reality check**

Done for Kimi, Qwen and DeepSeek on 2026-12-21, apart from the allowance (see
[the live trial](#live-trial-2026-12-21)). For a later candidate, use an operator-authorized free account and record
the country/region, visible mode, remaining allowance before and after, and
whether the result can be retrieved after completion. No credentials or account
configuration are committed to the repository.

**M1 — one text Worker per qualified provider**

Use the existing `Worker` and a `produces: text` Attempt. Keep each adapter
off until an Account is explicitly configured. Test send-once, cancellation,
timeout, sign-out, quota exhaustion, redaction and source readback against a
stand-in before any live canary. Do not bypass provider challenges or limits.
Done for DeepSeek and Kimi in [`packages/website`](../../packages/website/README.md).

**M2 — paired research trial**

Run the same small set of questions through existing Gemini/ChatGPT website
Workers and the new candidates where permitted. Measure accepted answers per
Attempt, primary-source coverage, exact-quotation pass rate, missing/incorrect
citations, source diversity, failure class, elapsed time, free allowance consumed
and operator minutes. Include failed Attempts in the denominator.

**M3 — adopt, retain or defer**

Only grant `research.investigate` or `research.synthesis` after the corresponding
capability is verified. A website's advertised Deep Research mode, free plan or
successful single demo is not qualification by itself. Revisit Meta Muse when an
eligible account and a supported handoff path exist.

## What this review does not establish

- The DeepSeek row has answered one Work through a scratch System Host and the
  Kimi row none (its free Account was at its five-hour limit); no research
  capability is qualified for either.
- No free allowance has been measured on the operator's accounts; quotas and
  country access remain account-dependent.
- No browser automation path has been qualified for any provider.
- This document does not amend ADR-0006.
