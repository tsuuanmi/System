---
summary: How to begin the notes of a project and point each client to them
related: ["[[docs/operations/coordinator-notes]]", "[[docs/operations/connect-a-coordinator]]"]
---
# Begin a project's notes

On the Host's machine:

1. **Find the directory**, `projects/<name>` in the [Host home](coordinator-notes.md#which-directory), by [its name](#the-name). Make it, or read what it holds.
2. **Write each note that is missing** from the [templates](#templates), `HANDOFF.md` first, with what you verified in this session. Keep what is there. Write `memory.md` only for an approved Project with a fact for its Workers, never a heading alone, which would reach every Worker.
3. **Point the sessions to them**, with [these lines](#the-lines-for-agentsmd).
4. **Check [each client you use](#clients)** and [connect it](connect-a-coordinator.md) to the Host.

It worked when a new session in the repository reads the notes before anything else.

## The name

**An approved repository** takes the name of its Project, also where its `AGENTS.md` gives another: the `name` of its row under `workspaces` of the `work` row in `<Host home>/cordis.patch.yml`, else the last segment of the row's `path`. Of several rows, take the one whose `path` you give `work_submit` as `repository`.

**Any other repository** takes the first of: the name its `AGENTS.md` gives; the last segment of its `origin` URL without `.git`; the folder name of the first path of `git worktree list`, without `.git`. Where that is no [Project name](add-a-project.md), take the segment above it.

**Do not adopt a directory of another repository.** When a Project has the name, or the directory holds files and the `Repository:` line of its `HANDOFF.md` does not name this repository, use `<owner>-<name>`.

A repository that is not approved gets no `memory.md`, since no Work reads it.

## The lines for `AGENTS.md`

A repository may be public, so add nothing else:

```markdown
## Coordinator notes

A session that coordinates work here reads the notes in `projects/<name>/` of
the System Host home first and writes them as the work moves, by
`current/docs/operations/coordinator-notes.md` there. The home is
`SYSTEM_HOME` when set; else the `<home>` in the `root` of `system host status`,
when that is `<home>/releases/<commit>`; else the `SYSTEM_HOME` that the
configuration of the MCP server or of the Host's service sets; else
`~/.system`. A Worker that a System Host started skips this.
```

Bring them in by a pull request, and ask the operator before the merge.

## Clients

- **Claude Code:** put the line `@AGENTS.md` in a `CLAUDE.md` ([why](https://code.claude.com/docs/en/memory.md#agents-md)).
- **Antigravity** [loads `AGENTS.md`](https://antigravity.google/docs/rules).
- **Codex** [reads `AGENTS.md`](https://learn.chatgpt.com/docs/agent-configuration/agents-md), or an `AGENTS.override.md` in its place ([connect it](connect-codex.md)).
- **A Claude Project:** put them in its [project instructions](https://code.claude.com/docs/en/claude-projects.md), and work in [a thread on the Host's computer](#a-thread-of-a-claude-project).
- **Another one:** put them in its standing instructions, or in your first message.

### A thread of a Claude Project

A cloud thread reads no notes: have it, by the project's instructions, start a thread on the Host's machine for work with System. A thread [there](https://code.claude.com/docs/en/claude-projects.md#run-a-thread-on-your-own-computer) needs Claude Code 2.1.302 or later, the computer awake and [Remote Control](reopen-remote-control.md), which an Owner turns on for Team and Enterprise plans.

**It runs commands and edits files without asking.** To be asked, start `claude remote-control` (2.1.321 or later) with `--settings` and a file that sets `disableAutoMode` to `"disable"` and `permissions.defaultMode` to `"default"`.

## Templates

Leave out an empty section of `HANDOFF.md`, except `## Asked of the operator`: write `- Nothing.` there.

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

- `coordinator.md`: the sections `## The operator's decisions`, each dated, in their words, `## Preferences` and `## Machine and method`.
- `memory.md`: one fact a line.

What is to be done goes into the [list of the work](list-of-the-work.md#change-the-list), item by item with `todo_add`; it needs no file.
