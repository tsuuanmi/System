---
summary: Answers a text step through a signed-in website - Gemini, ChatGPT or Muse
covers: [packages/website/src/errors.ts, packages/website/src/answer.ts, packages/website/src/prompt.ts, packages/website/src/transport.ts]
---
# website

Each provider has a row, and each Account listed in it a Worker. The package has no browser, paid API or sign-in.

## How it works

The row reads the Account's login anew, and the provider's code opens a new conversation and sends the prompt once, from the Host or [another machine](docs/other-machine.md). It reads the answer until the website says that the turn is complete, deletes a chat of its own that the website would keep, and no other, and returns the text or the [kind of failure](src/errors.ts).

## Contract

- A text whose send is uncertain is never sent again by the Worker. Only [Gemini's explicit XSRF refusal](docs/providers.md#gemini) is tried once more.
- No login or token is in a result, a reason or a log, and the row writes no email address there. Redacted are the whole credential, each cookie value of 20 characters or more, what the turn learned, and such a value of a JSON field named `token`, `…_token` or `…Token`. **A shorter cookie value is not redacted.**
- The prompt holds the step, the Task, and the earlier texts and evidence that the step reads, and [not the Memory](src/prompt.ts) of the Project. An earlier text that repeats a line of the Memory is sent as it is.
- No security challenge is answered: no Turnstile, `so`, WAF, JavaScript or attestation. Only the proof-of-work of the web client is computed.
- A Worker never chooses, creates or signs in an Account.
- An Account runs at most `maxConcurrentAttempts` Attempts. Only a turn [on another machine](docs/other-machine.md#more-turns-than-the-limit) can outlast its Attempt.
- Only the websites of these three rows are allowed ([why](../../docs/architecture/authority.md#website-workers)).

## Find what you need

| You want to | Read |
| --- | --- |
| List an Account, choose a mode, set a limit | [Settings](docs/settings.md) |
| Copy a login, see whose it is | [Add an Account](../../docs/operations/add-an-account.md) |
| Run an Account's turns from another machine | [Turns on another machine](docs/other-machine.md) |
| Change or repair one provider | [Gemini, ChatGPT](docs/providers.md), [Muse](docs/muse.md) |

## Settings

Three rows, `<provider>-website`. Each registers no Worker until an Account is listed: [Settings](docs/settings.md).
