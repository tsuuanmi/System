---
id: RES-0018
status: active
date: 2026-12-22
summary: The risk of website Workers, what live turns showed, which websites are not used, and which clients to keep away from
related: ["[[docs/architecture/workers]]", "[[packages/website/README]]"]
---
# Websites for research

Can a Worker spend the quota of a website the Operator already uses, with dependable reading and recovery? The decision and its rules are in [Workers and Accounts](../architecture/workers.md#website-workers). This record authorizes no website.

## Account risk

- [OpenAI's consumer terms](https://openai.com/policies/terms-of-use/) forbid programmatic extraction of output and getting around protective measures.
- Reports in Google's forum describe [suspensions after the use of third-party clients](https://discuss.ai.google.dev/t/i-am-writing-to-appeal-a-recent-403-permission-denied-error/128200) and [restrictions that stayed after the tools were removed](https://discuss.ai.google.dev/t/account-suspended-403-tos-on-antigravity-gemini-cli-appeal-submitted-seeking-escalation/141157). They concern command-line clients, not a measured rate for the website.
- muse.ai's terms do not forbid a user's own automation. They forbid bulk scraping, distilling and hiding it.

That the Operator accepts the risk is no evidence of a provider's permission.

## What live turns showed

Single turns between 2026-12-20 and 2026-12-22, not continuous qualification. System has no row for DeepSeek or Kimi.

| Website | Seen |
| --- | --- |
| Gemini | Answered on three Accounts in `auto`. The response headers need a limit of 128 KiB. A mode asked for can be served as another |
| ChatGPT | Answered on two Accounts with the proof of work alone. The site also asked for a Turnstile and an `so` token, and did not enforce them |
| DeepSeek | Refused without a login. The page is behind a challenge; the API did not challenge |
| Kimi | Answered with search and citations. A free Account has a limit over five hours |
| Qwen, Meta's assistant on the web, Google AI Studio | A challenge or a refusal in place of an answer: blocked |

**The ChatGPT condition.** If the site starts to enforce Turnstile or `so`, the candidate route is a browser that holds the session and supplies tokens. It costs a browser for each Account and reads a screen that redesigns change, so it needs the Operator's decision first.

DeepSeek was also tried behind a gateway that fronts many websites. System had a row of its own for DeepSeek at the time of the trial. With the prompts of five reports, 13 of 32 quotations of the gateway were found on their page, against 14 of 37 by that row in the same mode and 79 of 105 in its mode `think-search`. The gateway was dropped. Five questions are a small sample.

## Websites not used

From the providers' own pages on 2026-12-21; read them again before a trial.

| Website | Its free tier |
| --- | --- |
| [Elicit](https://elicit.com/pricing), [Consensus](https://help.consensus.app/en/articles/10087865-subscription-plans), [SciSpace](https://scispace.com/typeset-pricing/) | Scientific papers: search, and limited reports |
| [Grok](https://x.ai/pricing), [Le Chat](https://mistral.ai/pricing/) | Web search, with limits |
| [NotebookLM](https://support.google.com/gemininotebook/answer/16215270?hl=en) | Answers from up to 50 sources of a notebook; no general Worker |
| [Genspark](https://www.genspark.ai/helpcenter/membership-plans) | 100 credits a day |

## Clients not to use

- [Godde3s/deepseek-free-api](https://github.com/Godde3s/deepseek-free-api), [Godde3s/qwen-free-api](https://github.com/Godde3s/qwen-free-api), [FmcStore/qwen-api](https://github.com/FmcStore/qwen-api) and [Chumdararith-LOU/deepseek_API_proxy](https://github.com/Chumdararith-LOU/deepseek_API_proxy) get around limits with pools of accounts, or answer challenges.
- [Kimi-Free-API](https://github.com/xiaoY233/Kimi-Free-API), [Qwen-Free-API](https://github.com/xiaoY233/Qwen-Free-API) and [DeepSeek-Free-API](https://github.com/xiaoY233/DeepSeek-Free-API) warn that their `LLM-Red-Team` upstreams held malicious code after a supply-chain attack. Use no old upstream image.
- [Gemini-API](https://github.com/HanaokaYuzu/Gemini-API) is AGPL-3.0: read for behaviour only, none of its code is taken.

## Limits

No comparison against a coding agent with web search was made, and no free allowance was measured. Access and quota depend on the Account and the country.
