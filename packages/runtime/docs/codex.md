---
summary: How the row codex runs the Codex CLI, what its sandbox is, and how the operator's personal skills are kept out
covers: [packages/runtime/src/codex.ts]
related: ["[[packages/runtime/docs/settings]]", "[[packages/runtime/docs/go-on-in-a-session]]", "[[packages/runtime/docs/hide-paths]]", "[[packages/runtime/docs/tried-with-the-real-clis]]"]
---
# Codex

Part of [runtime](../README.md). Code: `src/codex.ts`. The row registers one Worker for each Account and never uses the operator's own Codex login. An Attempt is that of any row: [Run an Attempt](run-an-attempt.md). Its [settings](settings.md), its [quota](accounts-and-quota.md#read-the-quota) and its [failures](failures.md#how-codex-says-why) are with those of Claude Code.

## One run

```text
codex exec --json --skip-git-repo-check --ignore-user-config --disable apps --disable plugins
  [-m <model>] <sandbox> [-c skills.config=[...]] -C <worktree>
  --output-schema <schema.json> -o <result.json> [fork <id>] -
```

- The prompt is on stdin. The environment is that of [every Worker](confinement.md#with-the-sandbox-on-or-off) with `CODEX_HOME`, the mark of the Attempt and, with the sandbox on, `TMPDIR`.
- The result is the content of the `-o` file once a turn completed.
- An Account without `auth.json` is `signed-out`, and the CLI is not started. To move an Account nothing but `auth.json` is needed.
- System reads what is in `auth.json` only for the [publication check](accounts-and-quota.md#the-publication-check). Of a quota answer it keeps neither the account id nor the `credits` of `rateLimits`.

## The sandbox

| `sandbox` | What the CLI gets |
| --- | --- |
| `false` | `-s danger-full-access`: a command has the operator's own access |
| `true` | A permission profile that extends `:workspace`. It denies the Host homes, [every login](confinement.md#the-logins-that-are-hidden), `denyRead`, `/tmp` and, but on macOS, [the directories of the machine's sockets](sockets-and-temporary-directories.md) |

With `true`:

- **It needs `allowLocalSockets: true`, but on macOS**, where that is refused. Without it the row is refused and the field named.
- Commands have a network of their own that reaches no domain. There is no `allowedDomains`.
- Commands cannot write the git directory, so a Worker cannot commit. The capture does not need it.
- [Some entries of `denyRead`](hide-paths.md) and [some places of the CLI's program](hide-paths.md#why-the-codex-row-is-refused) are refused.

## Personal skills

The CLI offers the skills in `~/.agents/skills` whatever `CODEX_HOME` says, and keeps the operator's `HOME`, also with a `commandHome`. So the row looks for each `SKILL.md` there when a turn starts, links followed, and turns each off with `-c skills.config=[...]`:

- by its name, which turns a skill off wherever it is;
- by the path of its file where a skill of the repository, under `.agents/skills` or `.codex/skills`, has the same name, or where a name is not known for certain: the head of the file gives none in plain words on one line, does not begin the file, or does not end in its first 4 KiB.

**Known limits**

- A skill more than six directories down, or beyond the first 2000 directories and links, is not looked for. How deep the CLI looks was not tried.
- Some thousands of skills make the option longer than one argument may be (128 KiB on Linux). The CLI then does not start, and the Attempt fails and says so.
- A file system that does not answer holds one of the few threads with which the Host reads files (four, unless `UV_THREADPOOL_SIZE` says otherwise) until it does. A stop and the time limit end the Attempt all the same.

## What the repository can bring

With `--ignore-user-config` neither Codex 0.171.0 nor 0.180.0 ran a program that the repository's own `.codex` directory names. The instruction file is `AGENTS.md`.
