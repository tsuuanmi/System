---
summary: How the row codex runs the Codex CLI, what its sandbox is, and how the operator's personal skills are kept out
covers: [packages/runtime/src/codex.ts]
related: ["[[packages/runtime/docs/settings]]", "[[packages/runtime/docs/go-on-in-a-session]]", "[[packages/runtime/docs/hide-paths]]"]
---
# Codex

Part of [runtime](../README.md). The row runs `codex exec` with the prompt on stdin, one Worker for each Account, and never uses the operator's own Codex login. An Account without `auth.json` in its `home` is `signed-out`. To move an Account nothing but that file is needed.

## The sandbox

| `sandbox` | What the CLI gets |
| --- | --- |
| `false` | `-s danger-full-access`: a command has the operator's own access |
| `true` | A permission profile that extends `:workspace` and [hides paths](confinement.md#with-sandbox-true) |

With `true`:

- **It needs `allowLocalSockets: true`, but on macOS**, where that is refused.
- Commands reach no domain. There is no `allowedDomains`.
- Commands cannot commit. The capture does not need it.
- The CLI's program must not be [in a hidden path](hide-paths.md#why-the-codex-row-is-refused).

## Personal skills

The CLI offers the skills in `~/.agents/skills` whatever `CODEX_HOME` says. So the row turns each off when a turn starts: by its name, or by the path of its file where a skill of the repository has the same name or the name is not certain.

**Known limit**: a skill more than six directories down, or beyond the first 2000 directories and links, is not looked for.

## What the repository can bring

Its instruction file is `AGENTS.md`. The row passes `--ignore-user-config`, with which the CLI was seen to run no program that the repository's `.codex` names. Try that again when the CLI changes.
