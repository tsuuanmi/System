---
summary: How a Gemini, ChatGPT, DeepSeek or Kimi turn goes, and which text is the answer
covers: [packages/website/src/providers/gemini/index.ts, packages/website/src/providers/gemini/http.ts, packages/website/src/providers/gemini/protocol.ts, packages/website/src/providers/chatgpt/index.ts, packages/website/src/providers/chatgpt/http.ts, packages/website/src/providers/chatgpt/protocol.ts, packages/website/src/providers/deepseek/index.ts, packages/website/src/providers/deepseek/protocol.ts, packages/website/src/providers/kimi/index.ts, packages/website/src/providers/kimi/protocol.ts]
related: ["[[packages/website/docs/failures]]", "[[docs/research/RES-0018-free-research-websites]]"]
---
# Providers

Part of [website](../README.md). Each row does what the web client of its website does.

| | Chat | Complete when |
| --- | --- | --- |
| Gemini, ChatGPT | Temporary | Phase `COMPLETED`; [ChatGPT](#chatgpt) below |
| DeepSeek, Kimi | Made for the turn and deleted whatever the end. A failed delete costs no answer | Status `FINISHED`; `MESSAGE_STATUS_COMPLETED` |

A proof-of-work (ChatGPT, DeepSeek) that is malformed or too hard is a plain failure before the turn is sent.

## Gemini

1. The signed-in page gives the build label and the query signature. Where it lacks them, the values pinned in `protocol.ts` are used; those age as the website changes.
2. A call gives the XSRF token. An answer that is no token is `signed-out`.
3. The prompt goes out as one GraphQL subscription, whose stream sends snapshots of the answer.

**The one retry.** An HTTP 400 that names the XSRF token was refused before the website took the text. The token is refreshed and the same body sent once more.

**The answer** is the last snapshot with text. Gemini reports some faults as text; the known sentences (`CANNED` in `protocol.ts`) are dropped from its start. In every step, a card with a button beside [a text that is no report](failures.md#when-an-answer-is-no-report) is no answer.

Ported from [AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0) (MIT, [license](../LICENSE.agx)).

## ChatGPT

The session call gives an access token, a second call the proof-of-work, and a third sends the turn.

**Turnstile and `so` are not answered.** The website asks for them too; this package never computes, solves, forges or replays them. The website may enforce them at any time: a turn it refuses for that is `signed-out`.

**The answer** is the last assistant message with a text, thinking left out. In a step that [asks for a report](failures.md#when-an-answer-is-no-report) it is the last message with a quotation line, else the last that is a report. An unfinished answer is `overloaded`.

**A blocked account.** An error that says the account is blocked is `signed-out` and [pauses the provider](../../work/docs/accounts.md#when-a-provider-blocks-an-account). The provider is **not** paused when the block is the answer to a call before the turn, which is not read, or comes from a turn on [another machine](other-machine.md), which does not carry it back.

The proof-of-work and the request flow come from [chat2api](https://github.com/lanqian528/chat2api/tree/a63a90cec90dea3fea3e272d22f8c5799de14e30) (MIT, [license](../LICENSE.chat2api)).

## DeepSeek

The row opens a chat, asks for a proof-of-work and sends the prompt with it. The [mode](settings.md#modes) sets the switches DeepThink and Search. The answer is the `RESPONSE` fragments.

| The website says | Result |
| --- | --- |
| A usage limit | `quota`. With a reset time it can read, taken as UTC+8, a Quota reading that is full until then |
| "Messages too frequent" | `overloaded` |

## Kimi

1. `RefreshToken` exchanges the stored refresh token for a short access token, at every turn. The new refresh token that comes with it is not stored.
2. `Chat` sends the prompt with the website's search tool on.
