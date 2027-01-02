---
summary: Every setting of the rows claude-code and codex and of their Accounts, with its default
covers: [packages/runtime/src/claude-code.ts, packages/runtime/src/codex.ts]
---
# Settings

The row `antigravity` has [its own](antigravity.md#set-it-up).

An unknown or wrong one stops the row. **A patch replaces the whole config of a row**, so it carries every field the row should have.

**A row that lists no Account has no Worker**: neither row runs on the login that you use yourself. [Add an Account](../../../docs/operations/add-an-account.md).

## Both rows

| Field | Default | Meaning |
| --- | --- | --- |
| `command` | `claude`, `codex` | The CLI |
| `timeoutMinutes` | `60` | A backstop for a hung run |
| `root` | `<tmpdir>/system-attempts` | Where Attempt directories go: a directory of your own, outside the Host home. For Claude Code with the sandbox on [its path must be short](confinement.md#sockets-and-temporary-directories) |
| `sandbox` | `false` | The CLI's own [sandbox](confinement.md) for commands |
| `denyRead` | `[]` | Absolute paths the Worker [may not read](confinement.md#hide-paths-with-denyread) |
| `allowWrite` | `[]` | With the sandbox on: absolute paths commands may write, besides the worktree. Claude Code skips one that does not exist, without a word |
| `allowLocalSockets` | `false` | With the sandbox on: commands may use [Unix sockets](confinement.md#sockets-and-temporary-directories). **Codex then needs `true`**. Refused on macOS |
| `commandHome` | the operator's home, read-only | With the sandbox on: the `HOME` of commands, which they may write. Make it yourself, or the Attempt fails. It may lie [in the Host home](confinement.md#a-commandhome-in-the-host-home) |
| `maxConcurrentAttempts` | `1` | Attempts at once for each Account |
| `accounts` | `[]` | The logins, one Worker each. None: no Worker |

## Only `claude-code`

| Field | Default | Meaning |
| --- | --- | --- |
| `model` | the CLI's | Where an Account maps no model |
| `allowedDomains` | `[]` | With the sandbox on: domains commands may reach. None: no network |
| `allowNestedNamespaces` | `false` | With the sandbox on: commands may make user namespaces, as bubblewrap does. Refused on macOS |
| `machines` | `[]` | [Other machines](other-machines.md) that run Attempts. Refused on macOS |

No field sets the prompt cache: the CLI of the step `review`, and of `review-<number>`, a review after a repair, is started with `CLAUDE_CODE_PROMPT_CACHE_TTL=5m`, which CLI 2.1.242 or later reads, because the turns of a review nearly always follow each other within five minutes and a five-minute cache costs less to write than one of an hour. Every other step keeps the CLI's own default: more than five minutes can pass between two of its turns, as while a long command runs, and a short cache would be lost and written again.

## An Account of either row

| Field | Default | Meaning |
| --- | --- | --- |
| `ref` | required | `claude-code/<number>` or `codex/<number>` |
| `models` | `{}` | The model of the tiers `economy`, `standard` and `frontier`. A step that asks for a tier goes only to a Worker that maps it ([routing](../../work/docs/routing.md)). Without a tier the Worker runs `standard`, else the row's `model`, else the CLI's own |
| `capabilities` | `[develop.implement]` | The steps it may take |
| `standby` | none | Steps it takes only when no regular Worker is left. One that is also in `capabilities` is refused |
| `quotaCeilingPercent` | that of the `work` row | The percent used, 1 to 100, from which it takes no step |
| `maxConcurrentAttempts` | that of the row | For this Account. Above 1 is untried for Codex, whose Attempts would share one login that renews itself |

## Only an Account of `claude-code`

| Field | Default | Meaning |
| --- | --- | --- |
| `tokenRef` | required | The name of the credential with the token. Refused [on macOS with the sandbox on](confinement-on-macos.md) |
| `configDir` | `accounts/<ref>` in the Host home | The CLI's directory for this login. A relative path is taken from `accounts` there |
| `sessionDays` | none | How many days the CLI keeps its session files. **It then deletes older ones for good**: transcripts, logs, file history, shell snapshots, to-do lists and its backups. Not for a `configDir` a person also works in. |
| `machine` | none | The entry of `machines` where its Attempts run, or a list in the order they are tried |

## Only an Account of `codex`

| Field | Default | Meaning |
| --- | --- | --- |
| `home` | `accounts/<ref>` in the Host home | The login's `CODEX_HOME`. A relative path is taken from `accounts` there. It must be writable and stay the same directory: the CLI refreshes `auth.json` there. **Each Attempt deletes the files under its `sessions` that did not change for 30 days**, also a person's old sessions; a `sessions` that is a link is not cleaned |
