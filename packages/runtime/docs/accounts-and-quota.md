---
summary: How an Account is signed in, and when the publication check gets none of its secrets
related: ["[[packages/runtime/docs/settings]]", "[[packages/runtime/docs/failures]]", "[[docs/operations/sign-in-an-account]]"]
---
# Accounts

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

## The publication check

Each Worker gives the secret values of its login to the [publication check](../../work/docs/publish.md#what-refuses-it), read anew at each call. **It gives no values, and no error, when the file or the credential cannot be read, and for Claude Code without Accounts.**
