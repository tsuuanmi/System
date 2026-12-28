---
id: RES-0013
status: active
date: 2026-12-20
summary: What was seen of website Workers - account risk, ChatGPT's token requirements, single live runs of the rows and the counts of an earlier runtime.
related: ["[[docs/decisions/ADR-0001-control-plane-boundaries]]", "[[docs/decisions/ADR-0006-replaceable-worker-runtimes]]", "[[docs/architecture/component-boundaries]]"]
---

# Website Workers

## Question

Can a Worker spend the operator's ChatGPT and Gemini website subscription quota with
dependable readback and recovery? The decision is in
[ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers); the rows
that carry it are in the
[`website` package](../../packages/website/README.md).

## Sources

- **Gemini:** [AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0)
  (Python, MIT), whose protocol code the package ports to TypeScript with its source, revision
  and license, and no Python at run time.
  [Gemini-API](https://github.com/HanaokaYuzu/Gemini-API) (AGPL-3.0) is a behaviour
  reference only; none of its code is taken. Its README warns that device-bound session
  credentials can shorten cookie life to hours.
- **Account risk:** [OpenAI consumer terms](https://openai.com/policies/terms-of-use/)
  forbid programmatic output extraction and bypassing protective measures. Google forum
  reports describe [403 suspensions after third-party client use](https://discuss.ai.google.dev/t/i-am-writing-to-appeal-a-recent-403-permission-denied-error/128200)
  and [restrictions that stayed after removing the tools](https://discuss.ai.google.dev/t/account-suspended-403-tos-on-antigravity-gemini-cli-appeal-submitted-seeking-escalation/141157).
  They concern Antigravity and Gemini CLI, not a measured suspension rate of the Gemini
  website. The operator accepts the risk; that is not evidence of provider permission.

## ChatGPT C0 — 2026-12-20

The Coordinator's check on two operator Accounts, with Node `fetch` and a Chrome User-Agent:
the session and model list answered 200, and Cloudflare challenged no request.
`POST /backend-api/sentinel/chat-requirements` marked `proofofwork`, `turnstile` and `so` as
required. One question was then sent on one Account with the requirements token and a
proof-of-work answer, without Turnstile or an `so` token, and was answered.

Turnstile and `so` were requested but not enforced on that turn. One turn is one
observation: the site can start enforcing them at any time.

## Live runs of the rows

Single runs on operator Accounts, not continuous qualification; nothing else was measured
in them.

- **Gemini, 2026-12-20, three Accounts:** each answered and returned a conversation ID.
  Node's default response-header limit rejected the first request
  (`UND_ERR_HEADERS_OVERFLOW`); allowing 128 KiB passed. The prompt of the coding CLIs gave an
  answer wrapped in a JSON block, hence the website's own prompt. Requested `thinking` was
  reported as `MODE_CATEGORY_FLASH_LITE` and `auto` as `MODE_CATEGORY_FAST`; `pro` did not
  complete within 3 minutes. Only `auto` was seen working on all three. Other modes, Deep
  Research included, wait until `auto` is stable and they pass qualification.
- **ChatGPT, 2026-12-20, two Accounts:** each answered in `auto` as `gpt-6` with a conversation
  ID, with the proof-of-work token alone; a later turn ended with a finished message and
  `[DONE]`. Two turns in `gpt-6-thinking` with `thinking_effort: extended` were served as asked
  in 3.6 and 6.6 seconds, with a `reasoning_recap` message before the answer.
- **DeepSeek, 2026-12-21:** `chat` in 4.2 seconds, `think-search` in 11.2 with citations as
  addresses. The session was deleted. `search` in 7.2 as a Work on a scratch Host.
- **Kimi, 2026-12-21:** `k28-instant` in 2.3 seconds, `k28-instant:low` with search in 44 with
  citations as addresses. The chat was deleted. A Work on a scratch Host then failed as `quota`
  before any chat was made (`REASON_SERVER_OVERLOADED_FOR_FREE_USER`): the paywall named a
  five-hour credit limit (`credit_5h_limit`). What a turn spends of it was not measured.

## Observations of an earlier website runtime

Counts from the Attempt records of an earlier website runtime of this operator, covering
2026-11-08 to 2026-12-08; the raw records were not remeasured here. It used one headed
Chrome per Account and read rendered pages on both websites. Of 500 website Attempts, 474
succeeded, 2 were cancelled and 24 failed: 17 wrote no output block, 2 drifted at model
selection, 2 hit the answer clock, 1 failed on an attachment, 1 on sign-out and 1 on a site
error. Gemini's deeper modes failed in all 11 trials. These observations describe that
runtime, not the direct route.

## ChatGPT

If Turnstile or `so` become enforced, the candidate route is a hybrid: a browser holds the
session and supplies tokens while HTTP carries the turn. That needs an
[ADR-0006](../decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers) amendment
first. A browser transport is optional, not planned work: add it only if a provider's route
needs a token, a challenge or a feature with no known protocol, because it costs a browser
per Account and reads completion, mode and errors from a screen that redesigns change.

## Limits

Not done: a paired trial of about ten questions against a Claude Code Worker with web search,
measuring accepted answers per Attempt, failures by class and operator minutes. Website drift
and credential lifetime remain risks.
