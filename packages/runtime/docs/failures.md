---
summary: What the reason of a failed Attempt means, which failures send the step to another Worker, and how to sign in again
covers: [packages/runtime/src/vendor-text.ts]
related: ["[[packages/work/README]]", "[[packages/runtime/docs/run-an-attempt]]", "[[packages/runtime/docs/files-that-stay]]"]
---
# Failures

Part of [runtime](../README.md). Code: `src/vendor-text.ts`, the one place where a CLI's own wording is read.

## What `unavailable` says

These are not about the Task: [`work`](../../work/docs/routing.md) may give the step to another Worker. What a change step wrote is kept.

| `unavailable` | When |
| --- | --- |
| `quota` | HTTP 429, or the words of a limit |
| `signed-out` | HTTP 401, the words of a sign-out, or no login. The reason says what to do |
| `signed-out`, with `blocked` | The provider has blocked the Account. It [pauses the provider](../../work/docs/accounts.md#when-a-provider-blocks-an-account) |
| `overloaded` | HTTP 5xx, or a connection that failed. The Account rests |
| `too-long` | The prompt of a text step is too long. Codex has no such answer |

Any other failure message of a CLI ends the Work. So does a refused model name or a program that the sandbox lacks, also where a later line of the same output, and no HTTP status, names a limit, a sign-out or a lost connection.

**So does a wording that `src/vendor-text.ts` does not know**: add it there when a CLI changes its messages.

## Sign in again

The reason names the act and never a value. For an Account, do [what the first sign-in asks](accounts-and-quota.md#sign-in) again. Else:

| Login | Do |
| --- | --- |
| A Claude Code login file on macOS | Run `CLAUDE_CONFIG_DIR=<configDir> claude auth login` over SSH |
| The operator's own Claude Code login | Run `claude` and log in. It gets no step until [its rest ends](../../work/docs/routing.md) or the Host restarts. On macOS with the sandbox on, list an Account instead |
| Antigravity | Run `agy login --no-browser` |

## Before or after the CLI

| The reason says | Do |
| --- | --- |
| `could not prepare the worktree: ... EEXIST` | An [earlier Attempt with this ID](after-a-restart.md#an-id-that-comes-again) left its directory, which can hold the only copy of its work. **Take out what you need, then remove it** |
| `the attempt root ...` | Do what it says, or set [`root`](run-an-attempt.md#the-root) elsewhere |
| `the temporary directory ... has <n> bytes` | [Shorten `root`](sockets-and-temporary-directories.md#temporary-directories) |
| `could not capture the change, its files stay in ...` | [Take the files out](files-that-stay.md) |
| `... status 127` | Install the CLI, or correct `command` |
