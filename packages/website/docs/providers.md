---
summary: When a Gemini turn is sent again, what ChatGPT asks that is not answered, and where the protocols come from
covers: [packages/website/src/providers/gemini/index.ts, packages/website/src/providers/gemini/http.ts, packages/website/src/providers/gemini/protocol.ts, packages/website/src/providers/chatgpt/index.ts, packages/website/src/providers/chatgpt/http.ts, packages/website/src/providers/chatgpt/protocol.ts]
<<<<<<< HEAD
related: ["[[docs/architecture/workers]]"]
---
# Providers

Part of [website](../README.md).

**Use no old image of the `LLM-Red-Team` clients** under [Kimi-Free-API](https://github.com/xiaoY233/Kimi-Free-API), [Qwen-Free-API](https://github.com/xiaoY233/Qwen-Free-API) and [DeepSeek-Free-API](https://github.com/xiaoY233/DeepSeek-Free-API): their authors warn that it held malicious code after a supply-chain attack.

=======
---
# Providers

>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
## Gemini

**The one retry.** An HTTP 400 that names the XSRF token was refused before the website took the text. The token is refreshed and the same body sent once more.

Ported from [AGX](https://github.com/xsser/agx/tree/51f8b9a823f64e67af7345398c587b745d1f6dc0) (MIT, [license](../LICENSE.agx)).

## ChatGPT

**Turnstile and `so` are not answered.** The website asks for them too; this package never computes, solves, forges or replays them. The website may enforce them at any time: a turn it refuses for that is `signed-out`. Only then is a browser that holds the session a candidate, and it needs the Operator's decision first.

**A blocked account.** An error that says the account is blocked is `signed-out` and [pauses the provider](../../work/docs/routing.md#who-may-take-a-step). The provider is **not** paused when the block is the answer to a call before the turn, which is not read, or comes from a turn on [another machine](other-machine.md), which does not carry it back.

The proof-of-work and the request flow come from [chat2api](https://github.com/lanqian528/chat2api/tree/a63a90cec90dea3fea3e272d22f8c5799de14e30) (MIT, [license](../LICENSE.chat2api)).
