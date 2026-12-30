---
summary: How an Account is signed in, how much of its quota is read as used, and what an Attempt is recorded to have used
related: ["[[packages/runtime/docs/settings]]", "[[packages/runtime/docs/failures]]", "[[docs/operations/sign-in-an-account]]"]
---
# Accounts and quota

Part of [runtime](../README.md). An Account is one login of a CLI.

## Sign in

| Row | Once for each Account |
| --- | --- |
| `claude-code` | Run `claude setup-token` for that login. Store the token under the name in `tokenRef`, in `.credentials.yaml` of the Host home, which only its owner may read |
| `claude-code` on macOS with the sandbox on | [A file in `configDir`](confinement-on-macos.md#where-the-login-is) |
| `codex` | Run `CODEX_HOME=<home> codex login --device-auth` |

```yaml
version: 1
refs:
  CLAUDE_CODE_OAUTH_TOKEN_2: <the token>
```

A replaced token is used by the next Attempt.

## How many at once

Workers that share a login share the smallest `maxConcurrentAttempts`. The operator's own login stays at one Attempt. The [Slots of the Host](../../work/docs/how-a-work-moves.md#what-runs-at-once) bound Attempts too.

## Read the quota

When [routing](../../work/docs/routing.md) finds what it knows stale, it asks the Worker of an Account.

- **Claude Code: this costs one small turn**, at the economy model where one is mapped. The operator's own login is not asked. Each Attempt also gives a reading.
- **Codex**: no turn runs and nothing is spent.

| Answer | Means |
| --- | --- |
| A reading | The percent used of each window, such as `five_hour` and `seven_day`, and when it resets |
| `signed-out` | No login, or the service refused it |
| `quota` | A limit was met |
| Nothing | It could not be read |

A Codex reading also has `resets`, the free resets of a limit. **System only reads them and never uses one.**

## What an Attempt used

`usage` has `durationMs` and, where the CLI reported them, `inputTokens` (the cache included), `cacheReadTokens`, `outputTokens` and `costUsd` (only Claude Code names a cost).

**A figure that was not reported, or not for every part of the run, is absent, never 0.** A stopped run can have `durationMs` alone.

## The publication check

Each Worker gives the secret values of its login to the [publication check](../../work/docs/publish.md#what-refuses-it), read anew at each call. **It gives no values, and no error, when the file or the credential cannot be read, and for Claude Code without Accounts.**
