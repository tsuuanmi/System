---
summary: How a DeepSeek turn goes, how its proof-of-work and its limits are read, and what becomes of the chat
covers: [packages/website/src/providers/deepseek/index.ts, packages/website/src/providers/deepseek/protocol.ts]
related: ["[[packages/website/docs/failures]]", "[[docs/research/RES-0018-free-research-websites]]"]
---
# DeepSeek

Part of [website](../README.md). Code: `src/providers/deepseek/`. The row does what the web client of `chat.deepseek.com` does. The token goes as `Authorization: Bearer`; without one the website refuses the turn.

1. `POST /api/v0/chat_session/create` opens a chat for this turn alone.
2. `POST /api/v0/chat/create_pow_challenge` gives a proof-of-work.
3. `POST /api/v0/chat/completion` sends the prompt with the proof. The [mode](settings.md#modes) sets the switches DeepThink and Search.
4. `POST /api/v0/chat_session/delete` removes that chat, and only that one, whatever the end. The log has the result; a failed delete costs no answer.

The stream must end with the status `FINISHED`. The answer is its `RESPONSE` fragments, without thinking and search steps. `[reference:N]` becomes the address of the Nth page the turn opened.

## The proof-of-work

`DeepSeekHashV1` is SHA3-256 without the first of its 24 rounds. It is written here from the specification. The website asked for a difficulty of 144,000 on 2026-12-21, about 2 seconds. The search lets the Host's other work go on and stops with the Attempt. Another algorithm, a malformed hash or a difficulty above 300,000 is a plain failure before the turn is sent.

## Errors of its own

- The codes 40002 and 40003 are `signed-out`.
- Another code from 40000 to 49999, such as 40301 for a proof-of-work, names the request as wrong, also under HTTP 200.
- A WAF challenge (`x-amzn-waf-action`) is a plain failure. The page sits behind such challenges; the API did not challenge on 2026-12-21.

## Limits

| The stream says | Result |
| --- | --- |
| "Usage limit reached. Your limit will reset on Dec 24, 2026 at 01:00." | `quota`, with a Quota reading that is full until then. The website names no time zone; Attempts of 2026-12-22 showed UTC+8 |
| The same with a time that is written otherwise, past or over 31 days away | `quota` without a reading |
| "Messages too frequent" | `overloaded`: a turn too soon after others, with no reset. The Account [rests](../../work/docs/accounts.md#how-long-an-account-rests) |

The reported model was `default` in every mode on 2026-12-21, also for the web client's `expert`, which is therefore no mode here.
