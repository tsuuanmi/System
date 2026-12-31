---
summary: How to begin the notes of a project and point each client to them
---
# Begin a project's notes

On the Host's machine:

1. **Find the directory**, `projects/<name>` in the [Host home](coordinator-notes.md#which-directory), by [its name](#the-name).
2. **Write each note that is missing** from the [templates](#templates), `handoff.md` first, with what you verified in this session. Keep what is there. Write `memory.md` only for an approved Project with a fact for its Workers, never a heading alone, which would reach Workers.
3. **Point the sessions to them**, with [these lines](#the-lines-for-agentsmd).
4. **Check [each client you use](#clients)** and [connect it](connect-a-coordinator.md) to the Host.

## The name

**An approved repository** takes the name of its Project, also where its `AGENTS.md` gives another: the `name` of its row under `workspaces` of the `work` row in `<Host home>/cordis.patch.yml`, else the last segment of the row's `path`. Of several rows, take the one whose `path` you give `work_submit` as `repository`.

**Any other repository** takes the first of: the name its `AGENTS.md` gives; the last segment of its `origin` URL without `.git`; the folder name of the first path of `git worktree list`, without `.git`. Where that is no [Project name](add-a-project.md), take the segment above it.

**Do not adopt a directory of another repository.** When a Project has the name, or the directory holds files and the `Repository:` line of its `handoff.md` does not name this repository, use `<owner>-<name>`.

## The lines for `AGENTS.md`

A repository may be public, so add nothing else:

```markdown
## Coordinator notes

A session that coordinates work here reads the notes of the project `<name>`
first and writes them as the work moves, with the tools of the MCP server
`system` and as the skill `system` says. A session without them edits the files
by `docs/operations/coordinator-notes.md` of System, whose section "Which
directory" finds them, also in a Host home at another place. That page is below
the `root` of `system host status`, and at
<https://github.com/tsuuanmi/System/blob/main/docs/operations/coordinator-notes.md>.
A Worker that a System Host started skips this.
```

Bring them in by a pull request, and ask the operator before the merge.

## Clients

- **Claude Code:** put the line `@AGENTS.md` in a `CLAUDE.md`.
- **Codex** reads `AGENTS.md`, or an `AGENTS.override.md` in its place ([connect it](connect-codex.md)). Antigravity reads `AGENTS.md`.
- **A Claude Project:** put them in its [project instructions](https://code.claude.com/docs/en/claude-projects.md), and work in [a thread on the Host's computer](#a-thread-of-a-claude-project).

### A thread of a Claude Project

A cloud thread reads no notes: have it, by the project's instructions, start a [thread on the Host's machine](https://code.claude.com/docs/en/claude-projects.md#run-a-thread-on-your-own-computer) for work with System. That needs [Remote Control](reopen-remote-control.md).

**It runs commands and edits files without asking.** To be asked, start `claude remote-control` (2.1.321 or later) with `--settings` and a file that sets `disableAutoMode` to `"disable"` and `permissions.defaultMode` to `"default"`.

## Templates

Under `## Asked of the operator` stands `- Nothing.` when nothing is asked.

```markdown
# Handoff: <name>

Updated <date, time, zone>.
Repository: <its `origin` URL without any login, else its path>

## In progress
- <branch, pull request or Work ID>: <what it waits for>

## Asked of the operator
- <YYYY-MM-DD HH:MM> UTC: <question?> Recommend: <answer>.

## Answered
- <date, time, zone>: <the question> - <their words>

## Next step
```

`coordinator.md` has the sections `## The operator's decisions`, each dated, in their words, `## Preferences` and `## Machine and method`; `memory.md` one fact a line. What is to be done goes into the [list of the work](list-of-the-work.md#change-the-list) with `todo_add`; it needs no file.
