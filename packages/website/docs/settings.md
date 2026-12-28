---
summary: Every field of the five website rows, its default, and the modes each website takes
covers: [packages/website/src/row.ts]
related: ["[[packages/website/docs/sign-in]]", "[[packages/website/docs/other-machine]]", "[[packages/host/README]]"]
---
# Settings

Part of [website](../README.md). Code: `src/row.ts`, and the `index.ts` of each provider. An operator's `cordis.patch.yml` replaces the whole `config` of a row:

```yaml
- id: gemini-website
  config:
    timeoutMinutes: 15
    accounts:
      - ref: gemini-website/1
        cookiesRef: GEMINI_WEBSITE_COOKIES_1
        capabilities: [brainstorm.idea, brainstorm.synthesis]
        models: { standard: auto }
- id: chatgpt-website
  config:
    accounts:
      - ref: chatgpt-website/1
        cookiesRef: CHATGPT_WEBSITE_COOKIES_1
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/155.0.0.0 Safari/537.36'
- id: deepseek-website
  config:
    accounts:
      - ref: deepseek-website/1
        tokenRef: DEEPSEEK_WEBSITE_TOKEN_1
        models: { standard: search, frontier: think-search }
- id: kimi-website
  config:
    accounts:
      - ref: kimi-website/1
        tokenRef: KIMI_WEBSITE_TOKEN_1
        models: { standard: k28-instant, frontier: 'k28-instant:low' }
- id: muse-website
  config:
    accounts:
      - ref: muse-website/1
        cookiesRef: MUSE_WEBSITE_COOKIES_1
        command: /home/<you>/.local/bin/muse-cli
```

## Of the row

| Field | Default | Meaning |
| --- | --- | --- |
| `accounts` | `[]` | The Accounts, each `ref` once |
| `maxConcurrentAttempts` | 1 | Attempts that each Account runs at once. One more fails as already running |
| `timeoutMinutes` | 15 | Time limit of an Attempt; above 0, at most what a timer of Node holds |

## Of an Account

| Field | Default | Meaning |
| --- | --- | --- |
| `ref` | required | `<row id>/<number>`, from 1. Never give a number to a different Account |
| `cookiesRef` | required | Gemini, ChatGPT, Muse: name of the credential with the complete Cookie header |
| `tokenRef` | required | DeepSeek, Kimi: name of the credential with the token |
| `userAgent` | required | ChatGPT only: the User-Agent of the browser that gave the cookies. Another one fails as `signed-out` |
| `email` | none | The email you sign this Account in with, which [`account list`](sign-in.md#see-whose-login-it-is) compares |
| `capabilities` | `brainstorm.idea`; Gemini also `brainstorm.synthesis` | Steps the Account takes |
| `standby` | none | Capabilities it offers only when no regular Worker is left ([routing](../../work/README.md#routing)), such as `[research.synthesis]` on a second Account. One in both lists is refused |
| `models` | `standard`: the default mode | A mode for each tier: `economy`, `standard`, `frontier`. A mapped tier adds the capability `tier.<tier>` |
| `maxConcurrentAttempts` | that of the row | The limit of this Account. Accounts that share a credential name share the smallest limit |
| `machine` | none | Not Muse: [the machine](other-machine.md) its turns run on, with `name`, `ssh`, `checkout` and `node`, all required |
| `command` | `muse-cli` | Muse only: the executable, else found on the `PATH` of the Host |
| `waitSeconds` | 900 | Muse only, 10 to 3600: how long one send waits for the reply. The [wait for the answer](muse.md#which-reply-is-the-answer) also ends 15 seconds before `timeoutMinutes` |
| `settleSeconds` | 30 | Muse only, 0 to 300: how long the side chat must stay quiet before its answer is taken |

An unknown field, a value that is not allowed and an Account listed twice stop the row with an error that names it. No field changes the address of a website.

## Modes

| Row | Modes | Default |
| --- | --- | --- |
| `gemini-website`, `muse-website` | `auto` | `auto` |
| `chatgpt-website` | `auto`, or the slug of a Chat model with an optional `:min`, `:standard`, `:extended`, `:xhigh`, `:max` or `:ultra` | `auto` |
| `deepseek-website` | `chat`, `think` (DeepThink), `search`, `think-search` (both) | `chat` |
| `kimi-website` | The ID of a Chat model with an optional `:none`, `:low`, `:high` or `:max` | `k28-instant` |

- With `auto` the website chooses. What it reports is recorded, and need not match.
- ChatGPT's picker calls `gpt-6-thinking:extended` High and `gpt-6-thinking:standard` Medium (2026-12-20). `auto:<effort>` is refused, because the picker has no such pair.
- A ChatGPT slug that ends in `-wm` is refused: a Work turn spends the Account's Codex quota.
- A Kimi ID that contains `agent` is refused: it spends the Account's monthly credits. `k28-instant:low` thinks before it answers.

## Research steps

An Account can list `research.investigate` and `research.synthesis` ([the Workflow](../../work/README.md#investigate-and-research), [how to ask](../../../docs/operations/work-and-clients.md#ask-for-research)). Listing them proves nothing: neither that the website searches well, nor that its quotations can be checked. The turns are ordinary Chat turns, not the provider's Deep Research.
