---
summary: How a ChatGPT turn goes, what its proof-of-work is, what is never answered, and which message is the answer
covers: [packages/website/src/providers/chatgpt/index.ts, packages/website/src/providers/chatgpt/http.ts, packages/website/src/providers/chatgpt/protocol.ts]
related: ["[[packages/website/docs/failures]]", "[[docs/research/RES-0013-website-workers]]"]
---
# ChatGPT

Part of [website](../README.md). Code: `src/providers/chatgpt/`. The row does what the web client of `chatgpt.com` does, with the Account's cookies and User-Agent:

1. `GET /api/auth/session` gives the access token, which is redacted like the login.
2. `POST /backend-api/sentinel/chat-requirements` gives a requirements token and a proof-of-work: a seed and a difficulty.
3. The Worker searches the proof (SHA3-512 over a base64 config). The search lets the Host's other work go on and stops with the Attempt. No result after 500,000 tries, or a challenge without a seed or a hex difficulty, is a plain failure before the turn is sent.
4. `POST /backend-api/f/conversation` sends the turn and streams the answer. It is a temporary chat: on 2026-12-20 such a turn stayed out of the conversation list and could not be read again by its ID.

`auto` was `gpt-6` on 2026-12-20.

## Turnstile and `so` are not answered

The website also asks for a Turnstile and an `so` token. This package never computes, solves, forges or replays them. On 2026-12-20 a turn was accepted with the proof-of-work alone ([RES-0013](../../../docs/research/RES-0013-website-workers.md#chatgpt-c0--2026-12-20)), but the website may enforce them at any time. A turn it then refuses for lack of them is `signed-out`. Answering them would need the [browser route](../../../docs/research/RES-0013-website-workers.md#chatgpt) and an amendment of ADR-0006.

## Which message is the answer

- The last assistant message with a text. Thinking messages are none.
- With `[DONE]` at the end of the stream, that message must not have an unfinished status. Without `[DONE]`, it and every assistant message after it must be finished. Otherwise the turn is `overloaded`, whatever text came.
- In a step that [asks for a report](failures.md#when-an-answer-is-no-report): the last message with a quotation line, else the last that is a report. An unfinished one is passed over.
- Citations are written without `utm_source`.

## Where the code comes from

The proof-of-work and the request flow come from [chat2api](https://github.com/lanqian528/chat2api/tree/a63a90cec90dea3fea3e272d22f8c5799de14e30), commit `a63a90cec90dea3fea3e272d22f8c5799de14e30`, under MIT: the [license](../LICENSE.chat2api), and the source at the head of each ported file. The config that is hashed is a small honest array, not chat2api's tables of browser fingerprints: the server checks only the hash.
