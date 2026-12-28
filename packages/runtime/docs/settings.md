---
summary: Every setting of the rows claude-code and codex and of their Accounts, with its default
covers: [packages/runtime/src/claude-code.ts, packages/runtime/src/codex.ts]
related: ["[[packages/runtime/docs/accounts-and-quota]]", "[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/antigravity]]"]
---
# Settings

Part of [runtime](../README.md). Code: `src/claude-code.ts`, `src/codex.ts`. The row `antigravity` has [its own](antigravity.md#set-it-up).

```yaml
- id: claude-code
  name: '@system/runtime/claude-code'
  config:
    allowWrite: [/home/me/.local/share/pnpm/store]
    allowedDomains: [registry.npmjs.org]
    accounts:
      - ref: claude-code/2
        tokenRef: CLAUDE_CODE_OAUTH_TOKEN_2
        models: { economy: haiku, standard: sonnet, frontier: opus }
- id: codex
  name: '@system/runtime/codex'
  config:
    accounts:
      - ref: codex/1
        models: { economy: gpt-5-mini }
```

Every field of a row is optional. An unknown or wrong one stops the row and is named. **A patch replaces the whole config of a row**, so it carries every field the row should have.

Without an Account, `claude-code` registers one Worker, `claude-code/1`, on the operator's own login, for the step `develop.implement`. `codex` registers none: it never uses the operator's own login.

## Both rows

| Field | Default | Meaning |
| --- | --- | --- |
| `command` | `claude`, `codex` | The CLI |
| `timeoutMinutes` | `60` | A backstop for a hung run, not a budget. The prompt tells the Worker of it |
| `root` | `<tmpdir>/system-attempts` | Where Attempt directories go: [a directory of your own](run-an-attempt.md#the-root), outside the Host home, so that the Host home can be denied whole. With the sandbox of Claude Code on [its path must be short](sockets-and-temporary-directories.md#temporary-directories) |
| `sandbox` | `false` | The CLI's own [sandbox](confinement.md) for the Worker's commands |
| `denyRead` | `[]` | Absolute paths the Worker may not read: [Hide paths](hide-paths.md) |
| `allowWrite` | `[]` | With the sandbox on: absolute paths commands may write, besides the worktree. A symlink is resolved. Claude Code skips one that does not exist, without a word |
| `allowLocalSockets` | `false` | With the sandbox on: commands may use Unix sockets, and [the directories of the machine's sockets and `/tmp` are hidden](sockets-and-temporary-directories.md). **Codex needs `true`** with the sandbox on. Refused on macOS |
| `commandHome` | the operator's home, read-only | With the sandbox on: the `HOME` of commands, which they may write. Make the directory yourself: without it the Attempt fails and names `commandHome` |
| `maxConcurrentAttempts` | `1` | Attempts at once for each Account, at least 1 |
| `accounts` | `[]` | The logins, one Worker each |

## Only `claude-code`

| Field | Default | Meaning |
| --- | --- | --- |
| `model` | the CLI's | `--model` where an Account maps no model |
| `allowedDomains` | `[]` | With the sandbox on: domains commands may reach. None: no network |
| `allowNestedNamespaces` | `false` | With the sandbox on: commands may make user namespaces, as a bubblewrap of their own does. Refused on macOS |
| `machines` | `[]` | [Other machines](other-machines.md) that run Attempts. Refused on macOS |

## An Account of either row

| Field | Default | Meaning |
| --- | --- | --- |
| `ref` | required | `claude-code/<number>` or `codex/<number>`: how records name the Worker. Listed twice is refused |
| `models` | `{}` | The model of the tiers `economy`, `standard` and `frontier`. Each tier mapped is a capability `tier.<name>`, and a step that asks for a tier goes only to a Worker that has it ([routing](../../work/docs/routing.md)). Without a tier the Worker runs `standard`, else the row's `model` (`claude-code` only), else the CLI's own |
| `capabilities` | `[develop.implement]` | The steps it may take |
| `standby` | none | Steps it takes only when no regular Worker is left for them. One that is also in `capabilities`, the default included, is refused |
| `quotaCeilingPercent` | that of the `work` row | The percent used, 1 to 100, from which it takes no step |
| `maxConcurrentAttempts` | that of the row | Attempts at once for this Account. They share its login directory. **Known limit**: above 1 is untried for Codex, whose login renews its refresh token there |

## Only an Account of `claude-code`

| Field | Default | Meaning |
| --- | --- | --- |
| `tokenRef` | required | The name of the credential with the token. Refused [on macOS with the sandbox on](confinement-on-macos.md#where-the-login-is) |
| `configDir` | `accounts/<ref>` in the Host home | The CLI's directory for this login (`CLAUDE_CONFIG_DIR`). A relative path is taken from `accounts` there |
| `sessionDays` | none | How many days the CLI keeps the files of its sessions, passed as `cleanupPeriodDays`. **It then deletes older ones for good**: transcripts, debug logs, file history, shell snapshots, to-do lists and its backups. Settings, plugins and memory stay. Not for a `configDir` a person also works in. The operator's own login never gets it. Without it System names no such setting; the repository's own settings are read as well |
| `machine` | none | The entry of `machines` where its Attempts run, or a list in the order they are tried |

## Only an Account of `codex`

| Field | Default | Meaning |
| --- | --- | --- |
| `home` | `accounts/<ref>` in the Host home | The login's `CODEX_HOME`, made with mode 0700. A relative path is taken from `accounts` there. It must be writable and stay the same directory: the CLI refreshes `auth.json` and keeps [its sessions](go-on-in-a-session.md#codex) there |
