---
summary: How a Kimi turn goes, how its token is used, and how its errors are read
covers: [packages/website/src/providers/kimi/index.ts, packages/website/src/providers/kimi/protocol.ts]
related: ["[[packages/website/docs/failures]]", "[[docs/research/RES-0013-website-workers]]"]
---
# Kimi

Part of [website](../README.md). Code: `src/providers/kimi/`. The row does what the web client of `www.kimi.ai` or `www.kimi.com` does; the audience in the token says which. A turn without a token is refused (401).

1. `RefreshToken` exchanges the stored refresh token for an access token of about 15 minutes, at every turn. The new refresh token that comes with it is not stored, since the old one stayed valid after use. Both are redacted.
2. `ChatService/Chat` sends the prompt as a Connect stream with the website's search tool on. The model decides whether it searches.
3. The turn is complete at `MESSAGE_STATUS_COMPLETED`.
4. `DeleteChat` removes the chat of this turn, whatever the end. A failed delete costs no answer.

The answer is the text blocks of the reply, without thinking. Each `<REF>` citation becomes the addresses of its search results.

`k28-instant` and `k28-instant:low` were run on a free Account on 2026-12-21. A free Account has a limit over five hours beside its monthly credits ([seen live](../../../docs/research/RES-0013-website-workers.md#live-runs-of-the-rows)). Kimi's Deep Research is a separate assistant, which this row does not call.

## Errors

They are read the same way in the stream and in the body of a refused `Chat` call.

| Error | Result |
| --- | --- |
| `unauthenticated` | `signed-out` |
| `resource_exhausted`, or a reason that names a usage or rate limit | `quota` |
| A text that is too long | `too-long` |
| In the stream: `invalid_argument`, `out_of_range`, `unimplemented` | A plain failure: the request is wrong |
| In the stream: any other | `overloaded`, with its code in the reason |
| A refused call that names none of the first three | By its HTTP status |

The shapes of the messages agree with the protocol notes of [kimi-chat](https://github.com/paceyw/kimi-chat) (MIT). No code was taken from it.
