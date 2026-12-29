---
summary: Every field of the five website rows, its default, and the modes each website takes
covers: [packages/website/src/row.ts]
related: ["[[packages/website/docs/sign-in]]", "[[packages/website/docs/other-machine]]", "[[packages/host/README]]"]
---
# Settings

Part of [website](../README.md). An operator's `cordis.patch.yml` replaces the whole `config` of a row:

```yaml
- id: gemini-website
  config:
    accounts:
      - ref: gemini-website/1
        cookiesRef: GEMINI_WEBSITE_COOKIES_1
        capabilities: [brainstorm.idea, brainstorm.synthesis]
```

## Of the row

| Field | Default | Meaning |
| --- | --- | --- |
| `accounts` | `[]` | The Accounts, each `ref` once |
| `maxConcurrentAttempts` | 1 | Attempts that each Account runs at once |
| `timeoutMinutes` | 15 | Time limit of an Attempt, above 0 |

## Of an Account

| Field | Default | Meaning |
| --- | --- | --- |
| `ref` | required | `<row id>/<number>`, from 1. Never give a number to a different Account |
| `cookiesRef` | required | Gemini, ChatGPT, Muse: name of the credential with the complete Cookie header |
| `tokenRef` | required | DeepSeek, Kimi: name of the credential with the token |
| `userAgent` | required | ChatGPT only: the User-Agent of the browser that gave the cookies. Another one fails as `signed-out` |
| `email` | none | The email you sign this Account in with, which [`account list`](sign-in.md#see-whose-login-it-is) compares |
| `capabilities` | `brainstorm.idea`; Gemini also `brainstorm.synthesis` | Steps the Account takes |
| `standby` | none | Capabilities it offers only when no regular Worker is left ([routing](../../work/docs/routing.md)). One in both lists is refused |
| `models` | `standard`: the default mode | A mode for each tier: `economy`, `standard`, `frontier`. A mapped tier adds the capability `tier.<tier>` |
| `maxConcurrentAttempts` | that of the row | The limit of this Account. Accounts that share a credential name share the smallest limit |
| `machine` | none | Not Muse: [the machine](other-machine.md) its turns run on, with `name`, `ssh`, `checkout` and `node`, all required |
| `command` | `muse-cli` | Muse only: the executable, a path or a name on the `PATH` of the Host |
| `waitSeconds` | 900 | Muse only, 10 to 3600: how long one send [waits for the reply](muse.md#how-long-it-waits) |
| `settleSeconds` | 30 | Muse only, 0 to 300: how long the side chat must stay quiet before its answer is taken |

## Modes

| Row | Modes | Default |
| --- | --- | --- |
| `gemini-website`, `muse-website` | `auto` | `auto` |
| `chatgpt-website` | `auto` (the website chooses), or the slug of a Chat model with an optional `:min`, `:standard`, `:extended`, `:xhigh`, `:max` or `:ultra` | `auto` |
| `deepseek-website` | `chat`, `think` (DeepThink), `search`, `think-search` (both) | `chat` |
| `kimi-website` | The ID of a Chat model with an optional `:none`, `:low`, `:high` or `:max` | `k28-instant` |

- A ChatGPT slug that ends in `-wm` is refused: such a turn spends the Account's Codex quota.
- A Kimi ID that contains `agent` is refused: it spends the Account's monthly credits.

An Account can list the steps of [research](../../../docs/operations/ask-for-research.md). That does not prove that the website searches well or that its quotations can be checked.
