---
summary: Answers a text step through a signed-in website - Gemini, ChatGPT or Muse
covers: [packages/website/src/errors.ts, packages/website/src/answer.ts, packages/website/src/prompt.ts, packages/website/src/transport.ts]
<<<<<<< HEAD
related: ["[[packages/work/README]]", "[[docs/architecture/workers]]"]
=======
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
---
# website

Gives the Host text Workers that spend the subscription or free quota of a signed-in website. Each provider has a row, and each Account listed in it a Worker. The package has no browser, paid API or sign-in.

## How it works

1. `work` gives a text step to a Worker. A step that changes a repository is refused before any website is asked.
2. The row reads the Account's login anew and builds the prompt.
3. The provider's code opens a new conversation and sends the prompt once, from the Host or [another machine](docs/other-machine.md).
4. It reads the answer until the website says that the turn is complete, and deletes a chat that the website would keep.
5. The row redacts the login and returns the text, or the [kind of failure](src/errors.ts).

## Contract

- A text whose send is uncertain is never sent again by the Worker. Only [Gemini's explicit XSRF refusal](docs/providers.md#gemini) is tried once more.
- No login or token is in a result, a reason or a log, and the row writes no email address there.
- No security challenge is answered: no Turnstile, `so`, WAF, JavaScript or attestation. Only the proof-of-work of the web client is computed.
- A Worker never chooses, creates or signs in an Account.
- An Account runs at most `maxConcurrentAttempts` Attempts. Only a turn [on another machine](docs/other-machine.md#more-turns-than-the-limit) can outlast its Attempt.
- Only the websites of these three rows are allowed ([why](../../docs/architecture/workers.md#website-workers)).

## Find what you need

| You want to | Read |
| --- | --- |
| List an Account, choose a mode, set a limit | [Settings](docs/settings.md) |
| Copy a login, see whose it is | [Sign in](docs/sign-in.md) |
| Run an Account's turns from another machine | [Turns on another machine](docs/other-machine.md) |
| Change or repair one provider | [Gemini, ChatGPT](docs/providers.md), [Muse](docs/muse.md) |

## Settings

Three rows, `<provider>-website`. Each registers no Worker until an Account is listed: [Settings](docs/settings.md).
<<<<<<< HEAD

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/row.ts` | What every row shares | `tests/gemini.test.ts`, `tests/contract.test.ts` |
| `src/prompt.ts`, `src/transport.ts` | The prompt, and how `fetch` is called | `tests/gemini.test.ts` |
| `src/errors.ts` | The kinds of failure | The test of each provider |
| `src/answer.ts` | Which answer is no report | `tests/muse.test.ts` |
| `src/login.ts` | A pasted login: its cookies, and whose it is | `../ui/tests/logins.test.ts` |
| `src/secrets.ts` | What is redacted | `tests/chatgpt.test.ts`, `tests/gemini.test.ts` |
| `src/remote.ts`, `bin/website-machine.ts` | Turns on another machine | `tests/machine.test.ts` |
| `src/providers/` | For each provider a directory | The test named for it |

Test it: `node --test packages/website/tests/*.test.ts packages/host/tests/boot.test.ts`. They use local stand-ins, so a live website may still fail. No scheduled probe tells when a changed website or an expired login stops a Worker.

## Connected

Called by [work](../work/README.md), which owns routing and records, and by the [dashboard](../ui/README.md) to check a login; the [host](../host/README.md) loads the rows. It imports no Host code. The risk to an Account: [website Workers](../../docs/architecture/workers.md#website-workers).
=======
>>>>>>> 04d38eabad5eb2fe03519eed81dac32c589c28cc
