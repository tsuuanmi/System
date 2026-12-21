---
id: RES-0018
type: research
status: active
date: 2026-12-21
summary: Identify free-first web research services for replaceable Workers, while keeping provider features, free access and integration qualification separate.
related: [ADR-0006, RES-0007, RES-0013, architecture/component-boundaries]
---

# Free-first research provider landscape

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
- A website Worker replays the website's own web protocol with an Account the
  operator signed in to, under [ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers),
  as the Gemini and ChatGPT rows do. A proof-of-work the web client itself
  computes is answered; a WAF, JavaScript, Turnstile or attestation challenge is
  not. Limits are not evaded and Accounts are not rotated. A free supported API or
  MCP connector, where one exists, is preferred.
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

Use the existing `WorkerPort` and a `produces: text` Attempt. Keep each adapter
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
