---
id: RES-0018
status: active
date: 2026-12-21
summary: Free research websites not yet used, what the live trials of 2026-12-21 and 2026-12-22 showed, and which website clients to keep away from.
related: ["[[docs/decisions/ADR-0006-replaceable-worker-runtimes]]", "[[docs/research/RES-0013-website-workers]]", "[[docs/architecture/component-boundaries]]"]
---

# Free-first research websites

## Question

Which websites can add research capability to System at no subscription or API cost?
[ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers) allows
website Workers for Gemini, ChatGPT, DeepSeek, Kimi and Muse; this record authorizes no other.

## Websites not used

From the providers' own pages, read on 2026-12-21; read them again before a trial.

| Website | What its free tier documents |
| --- | --- |
| [Elicit](https://elicit.com/pricing) | Scientific papers: limited Research Agent and reports, unlimited paper search. |
| [Consensus](https://help.consensus.app/en/articles/10087865-subscription-plans) | Scientific papers: limited Research Agent, search and data extraction. |
| [SciSpace](https://scispace.com/typeset-pricing/) | Scientific papers: search, literature review and paper chat, with limits. |
| [Grok](https://x.ai/pricing) | Real-time web and X search; no free Deep Research shown. |
| [Le Chat](https://mistral.ai/pricing/) | Limited messages and web searches. |
| [NotebookLM](https://support.google.com/gemininotebook/answer/16215270?hl=en) | Answers grounded in up to 50 sources per notebook; a companion, not a general Worker. |
| [Genspark](https://www.genspark.ai/helpcenter/membership-plans) | 100 daily credits; Deep Research only on paid plans. |
| [Qwen](https://qwen.ai/) | Deep Research, without a stated allowance; blocked in the trial below. |

Doubao, Tencent Yuanbao and Z.ai did not document enough to classify.

## Live trial, 2026-12-21

The operator signed in to each website; a turn was then sent from Node over the website's
own web protocol.

| Website | Without signing in | Signed in |
| --- | --- | --- |
| DeepSeek | Refused | Answered in every mode, with cited pages when Search was on. The page sits behind a WAF challenge; the API did not challenge. |
| Kimi | Refused | Chat answered with search and citations. Deep Research is a separate assistant and was not called. |
| Qwen | Not tried | An Alibaba Cloud WAF challenge page in place of the answer: blocked. |
| Meta's assistant (Muse) | Not tried | 403 and a JavaScript challenge. Muse is reached through [`muse-cli`](../../packages/website/README.md#muse) instead, without a browser. |
| Google AI Studio | Not tried | `GenerateContent` answered 403: blocked. |

### Outcome, 2026-12-22

DeepSeek ran behind OmniRoute, a gateway that fronts many websites, from 2026-12-21. The
operator dropped it on 2026-12-22 because it showed no practical gain
([ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md)). Before that, the prompts of
five recent `research` reports were sent through the `deepseek-website` row, and System's
citation check read every answer the same day:

| Route | Turns | Reports | Quotations found on their page | Duration |
| --- | --- | --- | --- | --- |
| OmniRoute, the stored answers | 5 | 5 | 13 of 32 | 9 to 16 s |
| Own row, `search` | 5 | 5 | 14 of 37 | 9 to 15 s |
| Own row, `think-search` | 13 | 8 | 79 of 105 | 65 to 131 s |

Of the 13 `think-search` turns, 3 were refused as too frequent, while the Host's own Schedules
used the website too, and 2 only announced the search. Five questions are a small sample.

## Clients not to use

- [Godde3s/deepseek-free-api](https://github.com/Godde3s/deepseek-free-api),
  [Godde3s/qwen-free-api](https://github.com/Godde3s/qwen-free-api),
  [FmcStore/qwen-api](https://github.com/FmcStore/qwen-api) and
  [Chumdararith-LOU/deepseek_API_proxy](https://github.com/Chumdararith-LOU/deepseek_API_proxy)
  get around limits with pools of accounts or answer WAF challenges.
- [Kimi-Free-API](https://github.com/xiaoY233/Kimi-Free-API),
  [Qwen-Free-API](https://github.com/xiaoY233/Qwen-Free-API) and
  [DeepSeek-Free-API](https://github.com/xiaoY233/DeepSeek-Free-API) are superseded, and warn that
  their `LLM-Red-Team` upstreams contained malicious code after a supply-chain attack. Use no old
  upstream image and copy no bundled artifact unread.

## Limits

DeepSeek's quotations were measured on 2026-12-22, Kimi's were not. No free allowance was
measured, and quotas and access depend on the Account and the country.
