---
summary: What the real Claude Code, Codex and Antigravity CLIs were seen to do, by version, and what was not tried
related: ["[[packages/runtime/docs/confinement]]", "[[packages/runtime/docs/codex]]", "[[packages/runtime/docs/antigravity]]"]
---
# Tried with the real CLIs

Part of [runtime](../README.md). The rows rest on these. The tests use stand-ins, so try them again when the version of a CLI changes.

## Claude Code

2.1.353 and 2.1.354, 2026-12-19 to 2026-12-24, the sandbox on where nothing else is said:

- Compound Bash commands were refused without `--allowedTools Bash`, so the row passes it.
- A denied path is refused by rule to the Read tool and a plain `cat`. `sh -c cat` and Node get "No such file or directory", and `ls` shows a hidden directory empty.
- With an empty `CLAUDE_CONFIG_DIR` and no token the CLI is not logged in: it does not fall back to the operator's login.
- `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` broke the sandbox (`bwrap: Can't create file at /run/docker.sock`, bubblewrap 0.4.0), so it is not used.
- With `disableAllHooks: true` no hook of the project ran, also where the project says `false`. Tried with `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolBatch`, `Stop` and `SessionEnd`. With an empty `apiKeyHelper` and `BASH_ENV` those of the project did not run.
- `enabled: false`, `excludedCommands` and `allowWrite` in the project settings did not loosen the sandbox. A shell command in the text of a skill ran inside it. A command could not write `.claude/settings.json`.
- `--restricted` and other `--setting-sources` also leave out `CLAUDE.md`, skills and agents of the repository, so the row uses neither.
- `denyWrite` on the git directory broke `git add`, so on Linux it is mounted read-only instead. `git commit` works, with a line on stderr about `packed-refs.lock`.
- With `cleanupPeriodDays` the CLI removed old files some six seconds into a run; without it a run removed none.

2.1.358 (one run, 2026-12-25) puts two `GIT_CONFIG_` entries of its own after the two it was given, and `git config` read those given. The flush of an object in the sandbox was not traced.

The list of tools binds a subagent too: seen with the sandbox off.

**Not verified**: what a subagent lists as its tools and a Worker as its skills and instruction files with the sandbox on, or with another model; that the env file removes the token itself and not only a stand-in variable; the wording of a five-hour limit (the weekly one was seen); `allowedDomains` with a real domain, as no download was seen; [the sandbox on macOS](confinement-on-macos.md#tried).

## Codex

`codex-cli 0.171.0`, 2026-12-19 to 2026-12-25:

- With `CODEX_HOME` under `/tmp` the CLI warns on stderr. That is no failure.
- The CLI keeps SQLite files, a model cache and a few directories beside `auth.json`.
- With the sandbox off a Worker was offered the repository's skills, those built in, the web tool and image generation, and no app connector, no skill of a plugin and no tool that installs plugins.
- A skill is turned off by its `name` or by the full path of its `SKILL.md`, not by the path of its directory (`codex debug prompt-input`).

A fork, against a stand-in model server, keeps the output schema and the permission profile and leaves the earlier file byte for byte. For an ID without a file, or a file that was cut, the CLI asks no model, says `thread/fork failed: ...` on stderr and exits with 1. Two forks of one session at once both worked.

The sandbox alone, through `codex sandbox` with the profile of the row:

| Case | Seen |
| --- | --- |
| A denied directory inside a denied one, a denied symlink, a denied directory that holds the CLI's program | No command starts: `bwrap: Can't mkdir parents for <path>`, `Can't mkdir <path>`, `Can't mount tmpfs on <path>` or `execvp <program>: Permission denied` |
| A denied path that does not exist when the command starts | No obstacle |
| A denied directory that goes while a command starts | That command does not start. That the CLI looks again for each is read in its source, not tried in a turn |
| A denied file or socket | "Permission denied" |
| A denied file in a directory inside a writable one | **`mv` of the directory works, and the next command reads the file** |
| A denied directory inside a writable one inside a denied one | The writable one is open, the inner one is not |
| `/tmp` named writable beside a denied `:slash_tmp` | It stays denied |
| The `GIT_CONFIG_` variables of a Worker | A command gets them |

**Not verified**: an answer with a free limit reset (its form is known only from the CLI's own schema); the wording of a real usage limit or sign-in message; whether what the CLI keeps in an Account's directory changes a later Attempt; turning off a skill behind a link by its path; what a Worker is offered with the sandbox on or with another model.

## Antigravity

`agy 1.6.4` on Linux, 2026-12-27, by hand with the settings of the row:

- A command had no network, saw no file of `/home` and nothing of `/tmp`, could not write the checkout and could write `TMPDIR`.
- **Started in the checkout, the CLI ran three hooks and an MCP server that the commit named.** Started in an empty directory beside it, none, also not when commands went into the checkout. Its reading tool and commands read the checkout and its history.
- The deny rules hold for the place a link in the checkout leads to: the CLI's permission check refused links to a file and a directory in the home, `AGENTS.md` among them.
- An Attempt of the row reviewed a commit and left no directory behind.

**Not verified**: a link that a command makes in `TMPDIR`; a subagent with the checkout as its workspace; whether the operator's own settings of the CLI, such as an allow rule, count beside those of the run; whether a command can connect to a Unix socket; what `agy usage` prints for a window with nothing left; whether a path with a character such as `*` or `)` in a rule is read as that path.
