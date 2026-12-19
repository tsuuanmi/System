# runtime

Runs one Attempt of a Worker: a git worktree at the pinned base commit, the Claude
Code CLI in it, the result captured as one exact commit, and the cleanup. It
implements the `WorkerPort` of [`work`](../work/README.md).

Built on the Claude Code CLI, which is the agent and brings its own sandbox,
permission rules and structured result; on the DSH subprocess service, which owns
the process group, the signals and the bounded output; and on
[`git`](../git/README.md) for the worktree and the capture.

## What is here

| Path | What it is |
| --- | --- |
| `src/index.ts` | The part every Runtime shares. `runAttempt` makes `<root>/<attempt>/work` a detached worktree of the base commit, runs one turn in it, captures the worktree as one commit and always cleans up. `spawn` is a process with bounded output. `workerEnv` is the Worker's environment. |
| `src/claude-code.ts` | The row `claude-code`: the prompt, the command line, the settings of one run, and the reading of the CLI's output. |
| `src/vendor-text.ts` | The one place the CLI's own wording is read, to tell a quota or a sign-out from any other failure. |
| `tests/` | `claude-code.test.ts` runs the Worker on real git and the real subprocess service against `fixtures/fake-claude.mjs`, a stand-in that prints the CLI's stream. `real-cli.test.ts` runs the real CLI, only when asked. |

## The Attempt

The result is, in this order: **cancelled** (the request's signal), **failed by the
time limit**, **failed by the turn** (its reason), **succeeded**. Only a success is
captured; any other result carries no change. The commit's author is `System` and
its message names the Work and the Attempt. `runAttempt` never throws: a base
commit the repository lacks, a missing executable or a failed capture is a `failed`
result with a reason. The worktree and the Attempt directory are removed whatever
happens.

The Worker is told to write the test first, is given the Check it will have to
pass, and ends with a structured result: `done`, or `blocked` with the reason.

## The row

```yaml
- id: claude-code
  name: '@system/runtime/claude-code'
  config:
    model: sonnet
    allowWrite: [/home/me/.local/share/pnpm/store]
    allowedDomains: [registry.npmjs.org]
```

It registers one Worker, `claude-code/1`, for the step `develop.implement`. Every
field is optional; an unknown or wrong field stops the row and names the field.

| Field | Default | Meaning |
| --- | --- | --- |
| `command` | `claude` | The CLI. |
| `model` | the CLI's default | `--model`. |
| `timeoutMinutes` | `60` | A backstop for a hung run, not a budget. |
| `root` | `<tmpdir>/system-attempts` | Where Attempt directories go. Outside the Host home, so the Host home can be denied whole. |
| `denyRead` | `[]` | Absolute paths the Worker may not read, besides the Host home. |
| `allowWrite` | `[]` | Absolute paths its commands may write, besides the worktree. |
| `allowedDomains` | `[]` | Domains its commands may reach. None: no network. |

## Confinement

It is the CLI's own: its sandbox for the Bash tool, and permission rules for the
Read and Edit tools, which run outside that sandbox. Both come from a settings file
written for the one run in the Attempt directory (not in the worktree, so it is
never captured). The `sandbox` row of the Profile stays disabled.

| What | How |
| --- | --- |
| Reads of the Host home, `~/.dsh`, the CLI's login file and `denyRead` | Denied to sandboxed commands and to the Read and Edit tools. |
| Writes | Only the worktree and `allowWrite`. Of the repository's git directory, `refs`, `HEAD`, `packed-refs`, `config`, `hooks` and `info` are denied again, because the CLI opens the git directory so that a worktree can commit. |
| Network | None but `allowedDomains`. |
| The operator's own setup | `--setting-sources project`, an empty MCP configuration and no slash commands: none of the operator's hooks, plugins, skills or MCP servers. The repository's own `AGENTS.md` is read. |
| Push, stash, GitHub CLI | Denied by rule; `GIT_SSH_COMMAND` refuses. |
| Environment | `PATH`, `HOME`, `LANG`, `LC_ALL`, `TZ` and System's commit identity. Nothing else of the Host's. |

### Seen with the real CLI

Claude Code 2.1.353, `--model haiku`, throwaway repositories, 2026-12-19:

- Edits, `node --test` and `git status` work in the linked worktree. Compound Bash
  commands were refused without `--allowedTools Bash`.
- A denied path: the Read tool and `cat` are refused by rule; `sh -c cat` and Node's
  `readFileSync` get "No such file or directory", because the sandbox hides it.
- A write outside the worktree fails with "Read-only file system"; `curl` is blocked.
- Without `denyWrite` a Worker could write `refs`, `config` and `hooks` of the
  operator's repository. With it those fail and `git commit` in the worktree still
  works. A denied path that does not exist breaks git, so only existing ones are listed.
- Without the isolation flags a run loaded 27 MCP servers, 76 skills and the
  operator's hooks; with them none.
- The CLI's own temporary directory (`/tmp/claude-<uid>`) is writable, so a probe of
  "outside" placed there proves nothing; the test uses `/var/tmp`.

### Known limits

- **The Worker uses the operator's own Claude Code login**, so `HOME` is the real
  home. The Worker cannot read the login file, and the CLI process itself is not
  sandboxed. Accounts with a home of their own remove this.
- The CLI's documentation says its sandbox is not a hard security boundary. Only
  Bash commands are sandboxed; the rules for the other tools match text.
- Sandboxed commands can **read** most of the disk that is not denied: other
  projects, other Attempts' worktrees, `~/.claude`. Put secrets in `denyRead`.
- The objects of the git directory stay writable.
- Network is off by default, so a Worker cannot install packages: dependencies come
  from the checkout or from a store in `allowWrite`.

Not verified: a run that meets the real quota or a sign-out (the wording is tested
only on a stand-in message), `allowedDomains` with a real domain, macOS.

## Tests

```sh
node --test "packages/runtime/tests/*.test.ts"                           # about 15 s
SYSTEM_REAL_CLAUDE=1 node --test packages/runtime/tests/real-cli.test.ts # the real CLI: a few cents, needs the login
```
