---
summary: Begin or complete the notes of a project - find its directory name, write the missing notes from templates, point sessions to them
related: ["[[docs/operations/coordinator-notes]]", "[[docs/operations/coordinator-clients]]", "[[docs/operations/setup]]"]
---
# Begin a project's notes

You need a session on the Host's machine and the [Host home](coordinator-notes.md#which-directory). What each note holds: [Keep a project's notes](coordinator-notes.md#the-notes).

1. **Find the directory.** Take [its name](#the-name), run `mkdir -p <Host home>/projects/<name>` and read what it holds. It may hold only some notes, such as a `memory.md` written when the Project was [added](setup.md#give-a-project-its-memory). With `HANDOFF.md`, `coordinator.md` and `TODO.yml` there, and an `AGENTS.md` that points sessions to them, change nothing and continue from them. A missing `memory.md` alone is no reason to begin again.
2. **Write each note that is missing** from the [templates](#templates), `HANDOFF.md` first, with what you verified in this session. Keep what is there. Leave out an empty section, except `## Asked of the operator`: write `- Nothing.` there. Write `memory.md` only for an approved Project with a fact for its Workers, never a heading alone: the Host skips only a missing or blank file, so a heading reaches every Worker.
3. **Point the sessions to them**, with [these lines](#the-lines-for-agentsmd).
4. **Check [each client you use](coordinator-clients.md)** and [connect it](setup.md#connect-a-coordinator) to the Host.

It worked when a new session in the repository reads the notes before it does anything else.

## The name

**An approved repository** is a Project of the Host and takes its name, also where its `AGENTS.md` gives another: the Host reads `projects/<name>/memory.md` by it. No operation gives a Project's path, so read the rows under `workspaces` of the `work` row in `cordis.patch.yml` of the Host home. A row's name is its `name`, else the last segment of its `path` ([Add a Project](setup.md#add-a-project)). The right row is the first of:

1. the one whose `path` you give `work_submit` as `repository`, as a rule the top of your checkout (`git rev-parse --show-toplevel`);
2. the one of the first path that `git worktree list` prints;
3. the first whose `path` is a checkout or worktree of the repository.

**Any other repository** takes the first of:

1. the name its `AGENTS.md` gives;
2. the last segment of its `origin` URL (`git remote get-url origin`) without `.git`;
3. without an `origin`, the folder name of the first path of `git worktree list`, without a trailing `.git`.

Where 2 or 3 gives a hidden name, such as `.github` or `.bare`, or otherwise no [Project name](setup.md#add-a-project), take the nearest one above it that is: the segment before it in the URL, or the parent folder.

**A name from 2 or 3 can be taken**: a Project of the Host has it, or `projects/<name>/` holds files and none identifies this repository. Do not adopt such a directory; use `<owner>-<name>`, where the owner stands before the name in the URL, or is the folder above. The `Repository:` line of `HANDOFF.md` identifies a directory. To compare two `origin` URLs, drop the scheme, any login or token and a trailing `.git`, and read `host:owner/name` as `host/owner/name`. Without an `origin`, compare the `realpath` of the first checkouts.

**A repository that is not approved is no Project.** A Work that reads or changes it is refused, and so is `--project` with its name, so no Worker gets a `memory.md` for it: write none. Keep the other notes in the same way. If it is approved later, give its row the directory's name; a `memory.md` there then reaches Workers.

## The lines for `AGENTS.md`

Add them when the repository's `AGENTS.md` does not yet point sessions to `projects/<name>/`, in these words or others. A repository may be public, so they hold nothing else.

```markdown
## Coordinator notes

A session that coordinates work here reads the notes in `projects/<name>/` of
the System Host home first and writes them as the work moves, by
`current/docs/operations/coordinator-notes.md` there. The home is
`SYSTEM_HOME` when set; else the one that the `root` of `system host status`
names, when `root` is `<home>/releases/<commit>`; else, when `root` is a
checkout or no Host answers, the `SYSTEM_HOME` that the configuration of the
MCP server or of the Host's service sets, and `~/.system` where neither sets
one. A Worker that a System Host started skips this.
```

First look at the branch the pull requests target and at the open pull requests: a session on another branch may not see lines that are there. Commit the lines on a branch and bring them in by a pull request or, in an approved repository, a `development` Work. Ask the operator before the merge.

## Templates

`HANDOFF.md`:

```markdown
# Handoff: <name>

Updated <date, time, zone>. The work, in order: TODO.yml.
Repository: <its `origin` URL without any login, else the first path of `git worktree list`>

## In progress
- <branch or pull request at its head commit, or Work ID>: <what it waits for>

## Asked of the operator
- <YYYY-MM-DD HH:MM> UTC: <question?> Recommend: <answer>.

## Answered
- <date, time, zone>: <the question> - <their words>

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

`TODO.yml`, with [these fields](coordinator-notes.md#the-list-of-the-work); without any work, `items: []`:

```yaml
items:
  - id: <slug>
    title: <the most urgent, on one line>
    when: <slug>
  - id: <another slug>
    title: <the next>
    when: <slug>
    waiting: <the question or the cause>
```
