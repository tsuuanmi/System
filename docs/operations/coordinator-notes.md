---
type: operations
status: active
summary: The notes a Coordinator of any product continues a project from - what each holds, when it is written, and how to begin in a project.
related: [operations/setup, operations/work-and-clients]
---

# Keep a project's notes

A Coordinator may be a session of one client today and of another tomorrow. What
they share about a project is a few files in the Host home,
`~/.system/projects/<name>/` (`projects/<name>/` of
[another Host home](../../packages/host/README.md#the-host-home)). Read them
first and write them as the work moves: a session ends without warning when its
quota runs out, and what it had not written is lost. They are current when a new
session could continue from them alone.

## The notes

| File | Holds | Write it |
| --- | --- | --- |
| `HANDOFF.md` | The work in progress: branches, pull requests, the Work in flight, what the operator was asked and answered, the next step. About one page. | After every submitted Work, merge, release and answer from the operator, and before you stop. |
| `coordinator.md` | What stays true for whoever coordinates: the operator's standing decisions and preferences, the machine, how the work is done. | In the turn a fact proves durable, or stops being true. |
| `memory.md` | The Memory, which the Host gives to every Worker with its Task: facts about this machine and this Host that stay true and that a Worker needs, such as where the toolchain is and what never to touch. Nothing only a Coordinator needs. | When every Worker needs a fact, or one stops being true. |

The operator and coordinating sessions write them. A Host never writes under
`projects/`. It reads `memory.md` alone of these
([how it reaches a Worker, and how much of it](setup.md#give-a-project-its-memory)).

Two files stand beside them:

- **`TODO.md`** is the one list of the open work, in order of priority. Change it
  when work appears, is done or changes its place. `HANDOFF.md` points to it and
  does not repeat it.
- **`HANDOFF-history.md`** takes the older entries. When `HANDOFF.md` grows past
  about a page, move them there. A new session need not read it.

The rules for all of them:

- **Replace a stale line** instead of adding beside it.
- **A decision lives here**, not only in one client's private memory, which
  another client does not read. Claude Code keeps its
  [auto memory](https://code.claude.com/docs/en/memory.md) on one machine, for
  itself. Where each answer of the operator is written is in
  [Record an operator's answer](work-and-clients.md#record-an-operators-answer).
- **A fact about the repository is not a note.** It goes into the repository, by
  a pull request.
- **No secret and no company data that must not reach a Coordinator's provider.**
  Whoever reads a note sends it to their provider, and `memory.md` also reaches
  the providers of the Workers. The notes are part of the Host's
  [backup](setup.md#back-up-every-day) and of the
  [repository of the Host home](setup.md#keep-the-host-home-under-version-control),
  where one is kept. Name a credential; never paste it.

## Which directory

`<name>` is the Project's name on the Host: the `name` of the repository's row
under `workspaces`, or without one the last segment of its `path`
([Add a Project](setup.md#add-a-project)). Another checkout or worktree of that
repository uses the same directory.

A repository that is not approved is no Project of the Host. A Work that changes
or reads it is refused, and so is `--project` with its name, so no Worker gets a
`memory.md` for it: write none. `HANDOFF.md`, `coordinator.md`, `TODO.md` and the
history file are kept in the same way, since the Host reads none of them, in a
directory named after the repository that no Project of the Host uses. Approving
the repository later under that name makes a `memory.md` in that directory reach
Workers.

## Templates

`HANDOFF.md`:

```markdown
# Handoff: <name>

Updated <date, time, zone>. Open work, in order: TODO.md.

## In progress
- <branch or pull request at its head commit, or Work ID>: <what it waits for>

## Asked of the operator
- <date, time, zone>: <the question> - <their words, or "no answer yet">

## Next step
<the one thing to do first>
```

`coordinator.md`:

```markdown
# Coordinating <name>

## The operator's decisions
- <date>: <the rule, in their words, and what it covers>

## Preferences
- <how they want to be asked and told>

## Machine and method
- <fact>
```

`memory.md`:

```markdown
# Memory of the project <name>

- <one fact a Worker needs, on one line>
```

`TODO.md`:

```markdown
# Open work: <name>

1. <the most urgent>: <what done looks like>
2. <the next>: <what done looks like>
```

## Begin in a project

1. **Find the directory** ([which one](#which-directory)) and make it:
   `mkdir -p ~/.system/projects/<name>`. If it holds notes, read them and stop
   here.
2. **Write the notes** from the [templates](#templates), with what you verified
   in this session. Leave out a section that has nothing.
3. **Point the sessions to them.** Add these lines to the repository's
   `AGENTS.md`, with its name in place of `<name>`. A repository may be public,
   so they hold nothing else.

   ```markdown
   ## Coordinator notes

   A session that coordinates work here reads the notes in
   `~/.system/projects/<name>/` first and writes them as the work moves, by
   `~/.system/current/docs/operations/coordinator-notes.md`. A Worker that a
   System Host started skips this.
   ```

4. **Check each client you use** ([below](#clients)), and
   [connect it](setup.md#connect-a-coordinator) to the Host.

## Clients

The notes are files on the Host's machine, so only a session that runs there can
read them.

| Client | How it finds the lines | Tried |
| --- | --- | --- |
| Claude Code | It [reads `AGENTS.md`](https://code.claude.com/docs/en/memory.md#agents-md) from version 2.1.277, by default only when no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` is in the working directory or above it. Where there is one, or an older version, put the line `@AGENTS.md` in a `CLAUDE.md`. | System's own repository has such a `CLAUDE.md`. Reading `AGENTS.md` without one is not tried. |
| Antigravity | It [loads `AGENTS.md`](https://antigravity.google/docs/rules) of the workspace folder and of its parents up to the repository root. | Antigravity CLI 1.6.1 [has loaded it](setup.md#connect-a-coordinator). |
| Codex | It [reads `AGENTS.md`](https://learn.chatgpt.com/docs/agent-configuration/agents-md) from the project root down to the working directory; an `AGENTS.override.md` in a directory is read in its place. | Not tried. |
| A Claude Project | Put the lines in its [project instructions](https://code.claude.com/docs/en/claude-projects.md), and have the work that needs the notes [run as a thread on the Host's computer](https://code.claude.com/docs/en/claude-projects.md#run-a-thread-on-your-own-computer): a cloud thread runs elsewhere. Such a thread starts with the project's instructions and without its memory files. | Not tried. |

For a client that reads none of these files, give it the lines in its own
standing instructions, or in your first message. That is not tried.
