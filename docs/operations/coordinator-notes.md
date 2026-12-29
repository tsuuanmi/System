---
type: operations
status: active
summary: The notes a Coordinator of any product continues a project from - what each holds, when it is written, and how to begin in a project.
related: [operations/setup, operations/work-and-clients]
---

# Keep a project's notes

A Coordinator may be a session of one client today and of another tomorrow. What
they share about a project is a few files in `projects/<name>/` of the Host home
([which directory](#which-directory)). Read them first and write them as the work
moves: a session ends without warning when its quota runs out, and what it had not
written is lost. They are current when a new session could continue from them
alone.

Once you have read them, check what they say is in flight against
[`status`](../../packages/api/README.md#the-status), one call that gives the
running Works, the last ended ones and the open pull requests. A question about how
System is doing has [its own order](#answer-how-system-is-doing).

## The notes

| File | Holds | Write it |
| --- | --- | --- |
| `HANDOFF.md` | The work in progress: branches, pull requests, the Work in flight, what the operator was asked and answered, the next step, and under `## Merge order` the [order of ready pull requests](../../.agents/skills/orchestration/SKILL.md#6-merge). About one page. | After every submitted Work, merge, release and answer from the operator, and before you stop. |
| `coordinator.md` | What stays true for whoever coordinates: the operator's standing decisions and preferences, the machine, how the work is done. | In the turn a fact proves durable, or stops being true. |
| `memory.md` | The Memory, which the Host gives to every Worker with its Task, but for the readers of a `diff-review`: facts about this machine and this Host that stay true and that a Worker needs, such as where the toolchain is and what never to touch. Nothing only a Coordinator needs. | When every Worker needs a fact, or one stops being true. |

The operator and coordinating sessions write them. What the Host does there is in
[The files of a Project](../../packages/host/README.md#the-files-of-a-project), and how `memory.md`
reaches a Worker in [Give a Project its Memory](setup.md#give-a-project-its-memory).

Two files stand beside them:

- **`TODO.yml`** is the one list of the work, in order of priority, in
  [a form the Host reads](#the-list-of-the-work). Change it when work appears or
  changes its place, by [one call](#change-the-list). `HANDOFF.md` points to it
  and does not repeat it.
- **`HANDOFF-history.md`** takes the older entries. When `HANDOFF.md` grows past
  about a page, move them there. A new session need not read it, so an answer of
  the operator that still holds, such as a refused workspace or Account, stays in
  `HANDOFF.md`.

Of `HANDOFF.md` the Host reads one part: [`status`](../../packages/api/README.md#the-status)
shows a Coordinator the text under `## Asked of the operator`, up to 1,500 bytes
and less with more than three Projects, as what waits for the operator. Keep the
heading as it is in the [template](#templates), also when nothing is asked, and put
what matters most first. Without it `status` says that the notes do not tell.

Whoever asks the operator writes the line under that heading, in the turn of the
question, as one item of a list:

```markdown
- 2026-12-24 07:30 UTC: <question?> Recommend: <answer>.
```

The time is when it was asked, in UTC. The question is one short sentence that ends
with `?` and names what is decided, such as "Keep two search engines?": its row on
the dashboard has only a [short name](../../packages/ui/docs/rows-and-projects.md#short-names).
`Recommend:` and the answer may be left out. What the operator needs to decide
without the notes follows the recommendation, after an empty line and indented. The
[dashboard](../../packages/ui/README.md#what-it-shows) shows such an item as a
question, and an item in another form by its first sentence.

Whoever receives the answer records it
[where it belongs](work-and-clients.md#record-an-operators-answer) and removes the
line, in the same turn; an answer that belongs in `HANDOFF.md` goes under
`## Answered`. When the last line goes, write "- Nothing." there.

The rules for all the notes:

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

## Answer how System is doing

As in "How is System doing?", "System đang thế nào?" or "Có gì cần mình không?". In this order:

1. Call `status` (`system status`). A Host without it: `host_status`, `work_list`, `worker_list` and the open
   pull requests.
2. Then, of the project's notes, read the first page of `HANDOFF.md`, its `## Asked of the operator` and the list
   of work (`TODO.yml`), not the whole of a long file.
3. Open a single Work only when the answer needs it.

Answer in the operator's language and time zone, in at most about 120 words unless they ask for more: what waits
for them, whether the Host is well, what runs, what failed and why, what comes next. Name what you could not read,
such as why CI failed where `gh` is denied: `status` says only whether the checks passed.

A failure group whose `lastAt` is before `host.servingSince` last happened before the Host started: tell it as
that, not as a present fault, and not as repaired, which `status` cannot know.

The live state wins over a note; when the answer rests on a note, tell its age. Correct a line you have just shown
to be wrong when you own it or it is on the first page. Otherwise reading for an answer submits, changes and merges
nothing. Who writes and removes a line under `## Asked of the operator` is in
[The notes](#the-notes); keep that heading, also when nothing is asked.

In `status`, `not-published` is a Work that succeeded without its pull request or comment being posted (`reason`
says why); `unknown` means System cannot tell, not that nothing is open or waits; and `signedOutSince` stays after a
new sign-in until an Attempt or quota probe succeeds. `omitted` above 0 means something was cut. Where the answer
needs the rest, it is in `work_list` and `work_show`, `worker_list` (Accounts), `host_status` (the Host and
Schedules), the git host (pull requests), `TODO.yml`, or, for `operator.asked`, the `HANDOFF.md` of a Project whose
text was cut or that is left out: each has its directory in `projects/` of the Host home.

`todo` is the board, from each `TODO.yml`: what is `waiting` or `in progress`, with the `unknown` items that
have `waiting` set without `until` or, without `done`, have `doing` set or a last Work that failed, was cancelled or was not published, then `to do`,
then the other `unknown`, then the last 5 `done`;
`omittedNotDone` above 0 means the open list is not whole:
[`todo_list`](../../packages/api/README.md#the-whole-work-list) gives the whole list of a Project, with the Works and pull
requests of each item. **Never write a state:** it follows from an
item's Works and pull requests. Keep the list as the work moves; while answering, correct only a line shown to be
wrong. Give `waiting`, `doing` or `done` only for what the Host cannot see, and add what `todo.unlisted` names to the
`works` or `pulls` of an item, or to a new one. Change it with [`todo_add` and `todo_change`](#change-the-list), not by
hand (an empty value removes a field, `before` or `after` moves, `remove` deletes; `works` and `pulls` are given
whole), then commit `TODO.yml` where the Host home is in git.

What the answer holds is in [The status](../../packages/api/README.md#the-status), and what a call takes in
[The operations of the work list](../../packages/api/README.md#the-operations-of-the-work-list).

## The list of the work

`TODO.yml` says what the work is, and [`status`](../../packages/api/README.md#the-status)
and [`todo.list`](../../packages/api/README.md#the-whole-work-list), which gives the whole
list of a Project with what is behind each item, say how each item stands: its state follows from its Works and pull requests, so
nobody writes one. The Host reads the file at each call, keeps no copy, and writes
it only when a Coordinator [asks for a change](#change-the-list).

| Field of an item | Holds |
| --- | --- |
| `id` | A lower-case slug, unique in the file. Works are linked by it, so keep it. |
| `title` | The result of the work, on one line of up to about 50 characters, such as "Exports open in a spreadsheet": a row of the dashboard has only its [short name](../../packages/ui/docs/rows-and-projects.md#short-names). The rest goes into `note`. |
| `when` | A slug of your choice, such as `now` or `before-12-30`. The order in the file is the priority. One that begins with `after-`, such as `after-stable`, puts an item that is waiting or to do under Later on the [page Tasks of the dashboard](../../packages/ui/README.md#tasks), also once a date in it has passed. |
| `works` | Optional: a list of Work IDs that no Project and key bring to the item. |
| `pulls` | Optional: a list of numbers of pull requests that no Work of the item made, in the repository the Project publishes to. |
| `waiting` | Optional: the question or the cause it waits for. Remove it when that is settled, unless `until` says what ends it. |
| `until` | Optional: a list of what ends the wait by itself, once all of it has come: a day such as `2027-01-08`, when it has begun in the time zone of the Host; a pull request such as `"#688"`, in quotes, of the repository the Project publishes to, when it is merged; a Work ID, when that Work succeeded and its result is not still being published; the `id` of another item of the list, when that is done. From then on neither `until` nor the text of `waiting` counts, and with `done` neither does. An entry with the form of a day or of a Work ID is never read as an `id`. An [older release](setup.md#what-closes-the-way-back) refuses a list that holds it. |
| `doing` | Optional: work by hand that the Host cannot see, and since when. Remove it when that ends. |
| `more` | Optional: `true` when something follows: neither a merge nor finished research then finishes the item. |
| `done` | Optional: the date, such as `2026-12-23`, only where nothing else closes the item. |
| `found` | Optional: the day, such as `2026-12-23`, on which System found the fault in itself, in the time zone of the Host. The program that adds such an item writes it; leave it out of what a person asked for. [Home of the dashboard](../../packages/ui/README.md#home) tells of these items, and compares the day with today in the time zone of the device that shows it. An [older release](setup.md#what-closes-the-way-back) refuses a list that holds it. |
| `note` | Optional: free text, which `status` does not show. |

Any other field, a missing one or an `id` used twice makes the list `unknown` in
`status`, with the path of what is wrong. Quote a text that holds `: ` or ` #`, or
that begins with a mark such as `[` or `@`.

**What belongs to an item.** A Work, when it was submitted for the same Project with
the key `<item id>/<n>`, where `<n>` is a number (`--key status/1`), when it is in
`works`, or when it repairs or reviews a Work of the item. A pull request, when a
Work of the item other than a review published or repairs it, or when it is in
`pulls`. An item with a repair has also the later repairs and later reviews of the
same change.

**The states**, the first that fits:

| State | When |
| --- | --- |
| done | None of its Works runs and none of its pull requests is open, and `done` is set. Or, without `more`, none of its Works runs, it has pull requests, all are merged, and its last Work did not fail, end cancelled or stay unpublished after the last merge. Or, without `more`, `doing` and a `waiting` that counts, none of its Works runs, it has no pull request, its last Work succeeded and did not stay unpublished, none of its Works changes a repository or reviews a pull request, as with `research` and `investigate`, and the Host holds every Work that `works` names: it was done when its last Work ended. Without `done`, an `until` that has not come keeps it from being done. |
| waiting | None of its Works runs, and something in `until` has not come, or `waiting` is set without `until`. `because` names what is missing, at most three and first what can never come: a pull request closed without a merge, a Work that failed, was cancelled or is not there, an item that is not there, items that wait for each other, or an item that itself waits for one of these. Change `until` then. An open pull request does not end it, since it may wait for the operator. |
| in progress | One of its Works runs, also when it waits: `because` then ends with what the list says it waits for, and the parts before it are cut to [keep room for it](../../packages/api/README.md#the-status). Or one of its pull requests is open, or `doing` is set. Or its last Work succeeded without a pull request and the item is not done by it, or `more` is set and a pull request is merged: `status` then says that nothing further is linked. |
| to do | Everything else. |

`status` names the last Work when it failed, was cancelled or its result was not published, except
where pull requests merged after that make the item done, and always a Work ID of
`works` that the Host does not hold.

A pull request closed without a merge keeps its item from being done: set `done`,
or take its number out of `pulls`. A review of a Work of the item is not its last
Work. Where the git host does not answer and the state needs it, the state is
`unknown`.

An item is shown for 7 days after its last merge, the end of a last Work that made it done or the start (UTC) of its `done`
date, whichever is latest (with a `done` date, also after its last Work failed, was
cancelled or was not published), and then only counted. Remove it from the file when you no longer want
it counted.

### Change the list

`todo_add` and `todo_change` ([what they take](../../packages/api/README.md#the-operations-of-the-work-list))
change one item in one call; `system help todo add` lists the flags.

```sh
system todo add --project <name> --id csv-export --title "Exports open in a spreadsheet" --when now
system todo change --project <name> --id csv-export --waiting "Which separator?"
system todo change --project <name> --id csv-export --waiting "" --before <another id>
system todo change --project <name> --id csv-export --remove true
```

- The file must be there: without any work it is the line `items: []`
  ([Begin in a project](#begin-in-a-project)).
- Everything that is not of the item stays byte for byte, except an empty line beside
  its place, and an edit by hand made before the call is kept.
- A comment directly above an item and no farther in than its `-` is of that item, as is
  one directly under it that is farther in: it moves and is deleted with it. Leave an empty line around
  a comment that is of several. One inside an item is lost with the field it stands in,
  when that is changed; in an item in braces, `{ ... }`, all are, when any field is.
- A call cannot change a list whose items are written in brackets, `[{ ... }]`, and
  refuses a change that would break an item, as where one uses the anchor of
  another. It says so; change that by hand.
- The Host runs no git in its home. Commit the file as the other notes, where the
  home is [under version control](setup.md#keep-the-host-home-under-version-control).

## Which directory

The Host home ([what it is](../../packages/host/README.md#the-host-home)) is the
first of these:

1. `SYSTEM_HOME`, when it is set;
2. the home that the `root` of `system host status` names, when `root` is
   `<home>/releases/<commit>`;
3. when `root` is a checkout, or no Host answers, the `SYSTEM_HOME` that the
   configuration of the client's MCP server or of the Host's service sets, and
   `~/.system` where neither sets one.

`<name>` depends on whether the repository is approved:

- **An approved repository** is a Project of the Host and takes the Project's
  name, also where its `AGENTS.md` gives another: the Host reads
  `projects/<name>/memory.md` by that name. No operation gives a Project's path: read
  the rows under `workspaces` of the `work` row in `cordis.patch.yml` of the Host
  home. A row's name is its `name`, or without one the last segment of its `path`
  ([Add a Project](setup.md#add-a-project)). The repository's row is the one whose
  `path` is a checkout or worktree of it. Where several rows are, take the one
  whose `path` you give `work_submit` as `repository`, as a rule the top of your
  own checkout (`git rev-parse --show-toplevel`): the Host admits a Work by that
  path. When your checkout has no row, take the row of the first path that
  `git worktree list` prints, or else the first of those rows.
- **Any other repository** takes the name its `AGENTS.md` gives. Where it gives
  none, it takes the last segment of its `origin` URL
  (`git remote get-url origin`) without `.git`. Without an `origin`, it takes the
  folder name of the first path that `git worktree list` prints, without a
  trailing `.git`. A name or owner from a URL or a folder that is hidden, such as
  `.github` or `.bare`, or is otherwise no
  [Project name](setup.md#add-a-project) gives way to the nearest one above it
  that is: the segment before it in the URL, or the parent folder.

A name that no `AGENTS.md` gave is taken when a Project of the Host has it, or
when `projects/<name>/` holds files and none identifies this repository; do not
adopt such a directory. The `Repository:` line of `HANDOFF.md` identifies it. To
compare two `origin` URLs, drop from each the scheme, any login or token and a
trailing `.git`, and write `host:owner/name` as `host/owner/name`. Without an
`origin`, compare the canonical paths (`realpath`) of the first checkouts. When
the name is taken, use `<owner>-<name>`, where the owner is what stands before
the name in the URL, or the folder above the one that gave the name.

A repository that is not approved is no Project. A Work that changes or reads it
is refused, and so is `--project` with its name, so no Worker gets a `memory.md`
for it: write none. The other notes are kept in the same way, since no Work
gets them. If the repository is approved later, give its row the directory's
name; a `memory.md` there then reaches Workers.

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

`TODO.yml`, with the [fields and states above](#the-list-of-the-work); without any
work, `items: []`:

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

## Begin in a project

1. **Find the directory** ([which one](#which-directory)), make it
   (`mkdir -p <Host home>/projects/<name>`) and read what it holds. It may hold
   only some notes, such as the `memory.md` written when the Project was
   [added](setup.md#give-a-project-its-memory). With `HANDOFF.md`,
   `coordinator.md` and `TODO.yml` there, and an `AGENTS.md` that already points
   sessions to `projects/<name>/` in the Host home, change nothing: continue from
   them. A missing `memory.md` alone is no reason to begin again.
2. **Write each note that is missing** from the [templates](#templates),
   `HANDOFF.md` first, with what you verified in this session, and keep what is
   there. Leave out a section that has nothing, except `## Asked of the operator`:
   write "- Nothing." there. Write `memory.md` only for an
   approved Project that has a fact for its Workers, never a heading alone: the
   Host skips only a missing or blank file, so a heading reaches every Worker.
3. **Point the sessions to them.** If the repository's `AGENTS.md` does not
   already point sessions to `projects/<name>/` in the Host home, in these words
   or others, add these lines, with its name in place of `<name>`. A repository
   may be public, so they hold nothing else.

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

   The lines reach other sessions through the repository: commit them on a branch
   and bring it to the branch the repository's pull requests target, by a pull
   request or, in an approved repository, a `development` Work, and ask the
   operator before the merge. A session on another worktree or branch may not see
   them yet, so before adding them it checks that branch and the open pull
   requests.

4. **Check each client you use** ([below](#clients)), and
   [connect it](setup.md#connect-a-coordinator) to the Host.

## Clients

The notes are files on the Host's machine, so only a session that runs there can
read them.

| Client | How it finds the lines | Tried |
| --- | --- | --- |
| Claude Code | It [reads `AGENTS.md`](https://code.claude.com/docs/en/memory.md#agents-md) from version 2.1.277, by default only when no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` is in the working directory or above it. Where there is one, or an older version, put the line `@AGENTS.md` in a `CLAUDE.md`. | On 2026-12-22 a 2.1.354 session in System's repository had the text of `AGENTS.md` in its instructions through such a `CLAUDE.md`. Reading `AGENTS.md` without one is not tried. |
| Antigravity | It [loads `AGENTS.md`](https://antigravity.google/docs/rules) of the workspace folder and of its parents up to the repository root. | Antigravity CLI 1.6.1 has loaded it. |
| Codex | It [reads `AGENTS.md`](https://learn.chatgpt.com/docs/agent-configuration/agents-md) from the project root down to the working directory; an `AGENTS.override.md` in a directory is read in its place. | Codex CLI 0.171.0 and 0.179.0 on 2026-12-22, [set up as a Coordinator](setup.md#connect-a-coordinator), where its profile, its login and the limits seen are. Reading a repository's lines, and writing the notes from a session with that profile, are not tried. |
| A Claude Project | Put the lines in its [project instructions](https://code.claude.com/docs/en/claude-projects.md), and have the work that needs the notes [run as a thread on the Host's computer](https://code.claude.com/docs/en/claude-projects.md#run-a-thread-on-your-own-computer): a cloud thread runs elsewhere. What such a thread needs and may do is below. | Not tried. |

A thread of a Claude Project
[on your own computer](https://code.claude.com/docs/en/claude-projects.md#run-a-thread-on-your-own-computer)
needs Claude Code 2.1.302 or later there and Remote Control, from the desktop app
or `claude remote-control`, with the computer awake; on Team and Enterprise plans
an Owner turns Remote Control on. It starts with the project's instructions and
without its memory files. It runs in auto mode where that is available, so it
**runs commands and edits files without asking**. To be asked, start
`claude remote-control` with `--settings` and a file that sets `disableAutoMode`
to `"disable"` and `permissions.defaultMode` to `"default"`; `--settings` there
needs 2.1.321 or later
([Remote Control](https://code.claude.com/docs/en/remote-control.md#start-a-remote-control-session)).

Lines for the instructions of a Claude Project, so that its cloud sessions send
the work on:

```text
System is a program that runs on the operator's machine; a cloud session cannot call it.
For work with System, such a session starts a thread on that machine, in the
project's directory, and has it follow the skill `system` there.
```

On 2026-12-24 a Claude Code session without the tools and the skill, given four
sentences to this effect, sent the work to a thread on the Host's machine. A
cloud session of a Claude Project was not tried.

For a client that reads none of these files, give it the lines in its own
standing instructions, or in your first message. That is not tried.
