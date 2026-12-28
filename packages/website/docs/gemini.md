---
summary: How a Gemini turn goes, which of its texts is the answer, and where the ported code comes from
covers: [packages/website/src/providers/gemini/index.ts, packages/website/src/providers/gemini/http.ts, packages/website/src/providers/gemini/protocol.ts]
related: ["[[packages/website/docs/failures]]", "[[docs/research/RES-0013-website-workers]]"]
---
# Gemini

Part of [website](../README.md). Code: `src/providers/gemini/`.

1. The signed-in page gives the build label and the query signature. Where it lacks them, the values pinned in `protocol.ts` are used; those age as the website changes.
2. A call gives the XSRF token. An answer that is no token (empty, HTML, with a line break, over 512 characters) is `signed-out`.
3. The prompt goes out as one GraphQL subscription in a temporary chat. Whether such a chat can be read again was not checked.
4. The stream sends snapshots of the answer. The turn must end with the phase `COMPLETED`.

**The one retry.** An HTTP 400 that names the XSRF token was refused before the website took the text. The token is refreshed and the same body sent once more. A second refusal is `overloaded`.

## Which text is the answer

- The last snapshot that has text. One that is only the beginning of the text before it counts only when it ends the turn.
- Gemini reports some faults as text, such as "I seem to be encountering an error. Can I try something else for you?". The known sentences (`CANNED` in `protocol.ts`) are dropped from the start of a text. A completed turn whose last text is nothing else has no text. A text that quotes such a sentence is an answer.
- A [card with a button](failures.md#when-an-answer-is-no-report) and a short text is no answer.

## Where the code comes from

Ported from [AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0), commit `51f8b9a823f64e67af7345398c587b745d1f6dc0`, under MIT: the [license](../LICENSE.agx), and the source lines at the head of each ported file. It is AGX's route `chat_http_mode`, not WebChannel; `DEFAULT_PA_HOST` and the SAPISIDHASH authorization belong to its other transport and are not sent.
