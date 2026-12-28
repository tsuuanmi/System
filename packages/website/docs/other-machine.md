---
summary: Run the turns of a website Account on another machine - set it up, keep it in step, read its failures
covers: [packages/website/src/remote.ts, packages/website/bin/website-machine.ts]
related: ["[[docs/operations/add-a-machine]]", "[[packages/work/README]]", "[[docs/decisions/ADR-0004-authorization-and-isolation]]"]
---
# Turns on another machine

Part of [website](../README.md). An Account of any row but `muse-website` can run its turns on another machine of the operator. The Host sends the text and the login over SSH, and the same provider code runs there.

```yaml
        machine:                          # a field of the Account
          name: studio                    # what a reason calls it
          ssh: system-studio              # user@host, or a name in ~/.ssh/config
          checkout: /path/to/System
          node: /path/to/node/bin/node
```

## Set it up

1. [Add the machine](../../../docs/operations/add-a-machine.md): an SSH login of the Host's user without a password, with a pinned host key.
2. Put the Host's version of Node there and a checkout of the release that the Host runs, with `pnpm install --frozen-lockfile`. It needs no Host, no credential file and no open port but that of SSH.
3. Add `machine` to one Account. Look at `account list` and one turn before you change the next. The row takes the change [live](../../host/docs/settings.md#what-applies-when).

**A login used from another address can be signed out** by its website, so moving an Account, there or back, can cost a new sign-in. No turn moves by itself: remove `machine` to go back.

**Move the checkout with every release**, and install its packages: a change of a provider's code reaches these turns only that way. Turns fail until then only when the release changed `PROTOCOL` in `src/remote.ts`; nothing else tells that a change is missing.

## When it fails

Every case is [`overloaded`](failures.md). The turn never runs in the Host instead, and the text is not sent again. The reason names the machine, and says so when the turn was not sent. When the connection was lost during the turn, whether the website has the text is not known.

## What must stay true

- The login goes only on stdin: in no command line, environment, file or line of stderr. An unexpected error gives exit status 1 and no word, which could quote the login.
- The stream is redacted there before it is cut to what the Host stores, since half a token could not be found after it.
- When the connection ends, also by a cancel or a stopped Host, the program aborts its request, deletes the chat and ends.

## More turns than the limit

An Attempt can end while its turn there goes on: when the connection is lost, on a cancel, or when the Host stops or dies. The Account's next turn can then run beside the old one:

- for at most 15 seconds after a closed connection;
- for up to `timeoutMinutes` and 15 seconds when the network was cut without a word.

Each such Attempt can cost the quota of a turn whose answer is lost ([ADR-0004](../../../docs/decisions/ADR-0004-authorization-and-isolation.md#placement-and-portability)).
