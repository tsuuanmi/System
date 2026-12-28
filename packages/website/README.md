---
summary: Answers a text step through a signed-in website - Gemini, ChatGPT, DeepSeek, Kimi or Muse
covers: []
related: ["[[packages/work/README]]", "[[docs/decisions/ADR-0006-replaceable-worker-runtimes]]", "[[docs/research/RES-0013-website-workers]]"]
---
# website

Gives the Host text Workers that spend the subscription or free quota of a signed-in website: Gemini, ChatGPT, DeepSeek, Kimi and Muse. There is one row for each provider, and one Worker for each Account listed in it. The package sends the turn and reads the text back. It has no repository, worktree, browser, paid API or sign-in; `work` owns routing and the records of Attempts.

## How it works

1. `work` gives a text step to a Worker. A step that changes a repository is refused before any website is asked.
2. The row reads the Account's login anew and builds the prompt.
3. The provider's code opens a new conversation and sends the prompt once: with Node's `fetch`, or for Muse with the `muse-cli` command. For an Account with a `machine`, that code runs [on the other machine](docs/other-machine.md).
4. It reads the stream until the website says that the turn is complete.
5. A chat that the website would keep is deleted. Gemini and ChatGPT turns are temporary chats.
6. The row redacts the login and returns the text, or the [kind of failure](docs/failures.md), which tells `work` whether another Worker may take the step.

## Contract

- A text whose send is uncertain is never sent again by the Worker. Only Gemini's explicit XSRF refusal is tried once more.
- No login or token is in a result, a reason or a log, and the row writes no email address there.
- No security challenge is answered: no Turnstile, `so`, WAF, JavaScript or attestation. Only the proof-of-work of the web client is computed.
- Accounts are listed by the operator. A Worker never chooses, creates or signs in one.
- An Account runs at most `maxConcurrentAttempts` Attempts. Only a turn [on another machine](docs/other-machine.md#more-turns-than-the-limit) can outlast its Attempt.
- What the website does not report, such as tokens or cost, is not guessed.
- Only the websites of these five rows are allowed ([ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers)).

## Find what you need

| You want to | Read |
| --- | --- |
| List an Account, choose a mode, set a limit | [Settings](docs/settings.md) |
| Copy a login, see whose it is, find one used twice | [Sign in](docs/sign-in.md) |
| Know what is sent, recorded and left behind | [Run a turn](docs/run-a-turn.md) |
| See why an Attempt failed and what happens next | [Failures](docs/failures.md) |
| Run an Account's turns from another machine | [Turns on another machine](docs/other-machine.md) |
| Change or repair one provider | [Gemini](docs/gemini.md), [ChatGPT](docs/chatgpt.md), [DeepSeek](docs/deepseek.md), [Kimi](docs/kimi.md), [Muse](docs/muse.md) |

## Settings

Rows `gemini-website`, `chatgpt-website`, `deepseek-website`, `kimi-website` and `muse-website`. Each mounts with no Accounts and registers no Worker until one is listed. All fields, defaults and modes: [Settings](docs/settings.md).

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `src/row.ts` | What every row shares: settings, the limit on Attempts, redaction, the record | `tests/gemini.test.ts`, `tests/contract.test.ts` |
| `src/prompt.ts`, `src/transport.ts` | The prompt, and how `fetch` is called | `tests/gemini.test.ts` |
| `src/errors.ts` | The kinds of failure | The test of each provider |
| `src/answer.ts` | Which answer is no report | `tests/muse.test.ts` |
| `src/secrets.ts` | What is redacted | `tests/chatgpt.test.ts`, `tests/gemini.test.ts` |
| `src/remote.ts`, `bin/website-machine.ts` | Turns on another machine | `tests/machine.test.ts` |
| `src/providers/gemini/` | Its `index.ts` is the row, `http.ts` the calls, `protocol.ts` what needs no network | `tests/gemini.test.ts` |
| `src/providers/chatgpt/` | The same three files | `tests/chatgpt.test.ts` |
| `src/providers/deepseek/` | `index.ts` with the calls, `protocol.ts` | `tests/deepseek.test.ts` |
| `src/providers/kimi/` | `index.ts` with the calls, `protocol.ts` | `tests/kimi.test.ts` |
| `src/providers/muse/` | `index.ts`: the row, `muse-cli` and the private home | `tests/muse.test.ts` |

Test it: `node --test packages/website/tests/*.test.ts`, and `node --test packages/host/tests/boot.test.ts`, which mounts every row. The tests use localhost stand-ins for the websites, for `muse-cli` and for `ssh`. They contact no website, so they do not show that a live one still works.

## Connected

Called by [work](../work/README.md), through its `Worker` port; the [host](../host/README.md) loads the rows. It is layer 2 and imports no Host code. Why websites, and on which rules: [ADR-0006](../../docs/decisions/ADR-0006-replaceable-worker-runtimes.md#website-workers). Account risk and live runs: [RES-0013](../../docs/research/RES-0013-website-workers.md). Other research websites, clients not to use and the dropped trial of OmniRoute: [RES-0018](../../docs/research/RES-0018-free-research-websites.md). Code comes from AGX ([Gemini](docs/gemini.md#where-the-code-comes-from)) and chat2api ([ChatGPT](docs/chatgpt.md#where-the-code-comes-from)), both MIT.
