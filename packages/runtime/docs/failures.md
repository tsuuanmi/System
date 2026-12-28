---
summary: What the reason of a failed Attempt means, which failures send the step to another Worker, and how to sign in again
covers: [packages/runtime/src/vendor-text.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/docs/run-an-attempt]]", "[[packages/runtime/docs/files-that-stay]]"]
---
# Failures

Part of [runtime](../README.md). Code: `src/vendor-text.ts`, the one place where a CLI's own wording is read. What a Worker reports, blocked or done, is never read for this.

## What `unavailable` says

These are not about the Task: [`work`](../../work/docs/routing.md) may give the step to another Worker. What a change step wrote is kept.

| `unavailable` | The reason says | When |
| --- | --- | --- |
| `quota` | `... is out of quota or rate limited` | HTTP 429, or the words of a limit |
| `signed-out` | `... is signed out (<what to do>)`, or which credential or file is missing | HTTP 401, the words of a sign-out, or no login |
| `signed-out`, with `blocked` | `the provider of ... has blocked the Account` | The words say that the account itself is blocked. It [pauses the provider](../../work/docs/accounts.md#when-a-provider-blocks-an-account) |
| `overloaded` | `the Claude API is overloaded or down`, `... is overloaded or down` | HTTP 5xx (529 is "overloaded"), or a connection that failed. The Account rests |
| `too-long` | `the prompt is too long for ...` | A text step of Claude Code or Antigravity. A change step only says so in its reason, because its prompt also grows with its own work |

Any other failure message of a CLI is about the Task and ends the Work, also `the sandbox lacks a toolchain the repository needs` and `... refused the model name`.

## Sign in again

The reason names the act and never a value.

| Login | Do |
| --- | --- |
| An Account with a `tokenRef` | Run `claude setup-token` and store the token under the credential name in the reason |
| An Account with a login file, on macOS | Run `CLAUDE_CONFIG_DIR=<configDir> claude auth login` over SSH |
| The operator's own Claude Code login | Run `claude` and log in. It gets no step until [its rest ends](../../work/docs/routing.md) or the Host restarts; `status` names it ([`signedOutSince`](../../api/README.md)) until an Attempt on it succeeds |
| The same, on macOS with the sandbox on | List an Account in the row: a login in the Keychain does not count there |
| A Codex Account | Run `CODEX_HOME=<home> codex login --device-auth` |
| Antigravity | Run `agy login --no-browser` |

## How Claude Code says why

1. **The HTTP status** decides when it is 429, 401 or 5xx. Below 500, words that say the account is blocked come first.
2. **The failed `result` event** otherwise: its `result`, else its `errors`, else its `subtype`.
3. **A limit met before**: without a status or known words, it is `quota` when the last `rate_limit_event` is `rejected` and the Account does not go on with extra usage. A `subtype` with a cause of its own, such as `error_max_turns`, is none of this.
4. **No `result` event**, as when the CLI refuses to start: the end of stderr, then of the stdout lines that are no JSON.

`errors` and the last two outputs are read only when the CLI printed no turn of the model: after one they can be about the Worker's own commands. These cases ran with the stand-in CLI only.

### A connection that failed

It has no HTTP status, so the beginning of the message decides, such as `Unable to connect to API`, `Connection lost` or `Request timed out`. The list is `CLAUDE_UNCONNECTED`, taken from the program file of 2.1.354. **No failed connection of the real CLI was run**, so it is not known that `API Error: ` stands before each; both forms count. With a 4xx status these words say nothing.

## How Codex says why

Only the failure message of the CLI is read. A `turn.failed` always fails the Attempt; an `error` line only when no `turn.completed` follows it. `overloaded` are the words in `CODEX_OVERLOADED`: a model at capacity, high demand, a cut stream or connection, a request that timed out, and a 5xx after the last retry.

An incomplete response, cut by a content filter or an output limit, is about the Task and ends the Work. The wording of a real usage limit or sign-in message was not seen.

## Before or after the CLI

| The reason says | Do |
| --- | --- |
| `could not prepare the worktree: ... EEXIST` | An [earlier Attempt with this ID](after-a-restart.md#an-id-that-comes-again) left its directory, which can hold the only copy of its work. Nothing was moved and no Worker started. **Take out what you need, then remove it** as that page says |
| `the attempt root ... may be written by other users`, `... belongs to another user` | Do what it says: [the root](run-an-attempt.md#the-root) |
| `the attempt root ... is inside ...` | Set `root` elsewhere |
| `the temporary directory ... has <n> bytes` | [Shorten `root`](sockets-and-temporary-directories.md#temporary-directories) |
| `could not capture the change, its files stay in ...` | [Take the files out](files-that-stay.md) |
| `the change was captured, but keeping it under its refs failed` | The commit is in the result all the same |
| `the change is not whole` | [What was left out](what-a-capture-takes.md) |
| `... exited with status 127`, `not found` | The CLI is missing |
| A status of 128 and more | 128 and the number of the signal that ended the CLI |
