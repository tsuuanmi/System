---
summary: How an Account is signed in, how much of its quota is read as used, and what an Attempt is recorded to have used
related: ["[[packages/runtime/docs/settings]]", "[[packages/runtime/docs/failures]]", "[[docs/operations/sign-in-an-account]]"]
---
# Accounts and quota

Part of [runtime](../README.md). Code: `src/claude-code.ts`, `src/codex.ts`. An Account is one login of a CLI other than the operator's own. The one Account of [Antigravity](antigravity.md) is the operator's own login.

## Sign in

| Row | Do this once for each Account |
| --- | --- |
| `claude-code` | Run `claude setup-token` for that login. Store the token under the name in `tokenRef`, in `.credentials.yaml` of the Host home, which only its owner may read |
| `claude-code` on macOS with the sandbox on | [A file in `configDir`](confinement-on-macos.md#where-the-login-is) |
| `codex` | Run `CODEX_HOME=<home> codex login --device-auth` |

```yaml
version: 1
refs:
  CLAUDE_CODE_OAUTH_TOKEN_2: <the token>
```

The `credentials` row of the Profile reads this file. The token is read again for each Attempt, so one that was replaced is used by the next. `codex` needs no credentials service: its login is the file `auth.json` in `home`.

## How many at once

Workers that share a login share the smallest `maxConcurrentAttempts`. A login is one `tokenRef`, one `configDir` without it, or one Codex `home`. The operator's own Claude Code login stays at one Attempt, whatever the row says. A quota reading can run beside Attempts when the Account is not full. The [Slots of the Host](../../work/docs/how-a-work-moves.md#what-runs-at-once) bound Attempts too.

## Read the quota

**Claude Code** prints `rate_limit_event` lines with the share used of each window (`five_hour`, `seven_day`) and when it resets. The last one is the reading of an Attempt, also of a failed one. A window that is rejected and gives no share is full.

When [routing](../../work/docs/routing.md) finds what it knows stale, it asks the Worker of an Account. **That costs one small turn** at the economy model, else the standard one, else the row's: `Reply with the single word: ok`, without tools or a kept session, for at most 60 seconds. The Worker on the operator's own login is not asked.

**Codex** is asked through `codex app-server` (`account/rateLimits/read`), for at most 20 seconds. No turn runs and nothing is spent. A window is named by its length: 300 minutes is `five_hour`, 10080 is `seven_day`, any other `<n>_minutes`.

| Answer | Means |
| --- | --- |
| A reading | The windows with the percent used, and when they reset |
| `signed-out` | No login, or the service refused it. Without `auth.json` the Codex CLI is not started |
| `quota` | A limit was met. For Codex only when the error says so, not when it names what was asked |
| Nothing | It could not be read: no CLI, a crash, no answer in time |

### Free resets of a limit

A Codex reading also has `resets`, from `rateLimitResetCredits`. **System only reads them and never uses one.**

`known` names at most 20 that can be used now, the soonest to expire first, with `until` where they expire. `available` is their number as the service counts them, and can be more than `known` names.

## What an Attempt used

`usage` has `durationMs` once the CLI has run, and what the CLI reported:

| Figure | Holds |
| --- | --- |
| `inputTokens` | The input, with what was read from the cache. For Claude Code also what was written to it |
| `cacheReadTokens` | The part read from the cache |
| `outputTokens` | The output |
| `costUsd` | The cost the CLI names. Only Claude Code names one |

**A figure that was not reported is absent, never 0.** `cacheReadTokens` and `costUsd` are absent too when a part of the run, such as one model or turn, did not report them. In [a session gone on in](go-on-in-a-session.md) only what this Attempt added counts, and a figure that cannot be told apart is absent.

A Claude Code run stopped before its result is read from its session file (the last `cost-state` line). Without a usable line, and for a stopped Codex run, only `durationMs` is recorded.

## The publication check

Each Worker gives the secret values of its login to the [publication check](../../work/docs/how-a-work-moves.md), read anew at each call: the token, or every string of at least 20 characters in the login file. Values that are no secret, such as a time or a scope, are left out. **It gives no values, and no error, when the file or the credential cannot be read, and for Claude Code without Accounts.**
