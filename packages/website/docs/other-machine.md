---
summary: Run the turns of a website Account on another machine - set it up, keep it in step, read its failures
covers: [packages/website/src/remote.ts, packages/website/bin/website-machine.ts]
related: ["[[docs/operations/add-a-machine]]", "[[packages/work/README]]", "[[docs/decisions/ADR-0004-authorization-and-isolation]]"]
---
# Turns on another machine

Part of [website](../README.md). Code: `src/remote.ts`, `bin/website-machine.ts`. A Gemini, ChatGPT, DeepSeek or Kimi Account can run its turns on another machine of the operator, also a Mac. For each turn the Host sends the text and the login over SSH, and the same provider code runs there. Muse refuses the field: its `command` can name a program that runs it elsewhere.

```yaml
- id: chatgpt-website
  config:
    accounts:
      - ref: chatgpt-website/1
        cookiesRef: CHATGPT_WEBSITE_COOKIES_1
        userAgent: '<the User-Agent of that login>'
        machine:
          name: studio                        # what a reason calls it
          ssh: system-studio                  # user@host, or a name in ~/.ssh/config
          checkout: /Users/system/System      # the checkout of System there
          node: /Users/system/node/bin/node   # the Node there
```

## Set it up

1. [Add the machine](../../../docs/operations/add-a-machine.md): an SSH login of the Host's user without a password, with a pinned host key.
2. Put Node 24 there and a checkout of the release that the Host runs, with `pnpm install --frozen-lockfile`. It needs no Host, no credential file and no open port but that of SSH.
3. Add `machine` to one Account. Look at `account list` and one turn before you change the next. The row takes the change [live](../../host/README.md#edits-while-the-host-serves); a turn that has begun ends where it is.

Take `machine` out, and the next turn runs in the Host again.

**A login used from another address can be signed out** by its website, so moving an Account, there or back, can cost a new sign-in. No website was tried for this. That is why the turns and the [email question](sign-in.md#see-whose-login-it-is) of an Account come from the same machine, and no turn moves by itself.

**Move the checkout with every release**, and install its packages. A change of a provider's code reaches these turns only that way. The turns fail until then only when the release changed `PROTOCOL` in `src/remote.ts`; nothing else tells that a change is missing there.

## When it fails

Every case is [`overloaded`](failures.md). The turn never runs in the Host instead, and the text is not sent again.

| Case | What you see |
| --- | --- |
| The machine is away, speaks another protocol or cannot run the program | A reason that begins `the machine <name>:`. The text was not sent |
| The connection is lost during the turn | Whether the website has the text is not known |
| An unexpected error in the program | Its exit status 1 and no word of the error, which could quote the text or the login |
| An answer over 64 MiB | A reason that says it was too long |

## How a call goes

- Two [calls](../../work/README.md#calls-to-another-machine): `hello` compares the protocol, within 30 seconds; `turn` lasts as long as the turn.
- The login goes only on stdin: in no command line, environment, file or line of stderr. What the turn learned, such as an access token, comes back for the Host to redact.
- The program writes a space every second. When that fails, the connection has ended: it aborts its request, deletes the chat and ends, within 15 seconds in all. A cancel and a stopped Host end the turn this way; the log then lacks the stream.
- The time limit is kept there, so the answer still says how far the turn came. The Host waits 15 seconds more for it, and the program ends by then too.
- Of the stream comes back only what the Host stores of a log: over 256 KiB, the first 64 KiB, a line that counts what was left out, and the end. It is redacted before that cut, since half a token could not be found after it. The text comes back whole; the Host stores none over 256 KiB, wherever the turn ran.

## More turns than the limit

An Attempt can end while its turn there goes on: `failed` when the connection is lost, `cancelled` on a cancel or a stop of the Host, `lost` when the Host died. `settle` then ends only the `ssh` on the Host's machine. The Account's place is free, so its next turn can run beside the old one:

- for at most 15 seconds after a closed connection;
- for up to `timeoutMinutes` and 15 seconds when the network was cut without a word.

Each such Attempt can cost one more turn of the login for that time, and the quota of a turn whose answer is lost. [ADR-0004](../../../docs/decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability) records this exception.
