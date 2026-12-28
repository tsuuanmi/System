---
summary: What the notes of a project hold, in which form, who writes them when, and how the state of an item follows
covers: [packages/host/src/todo.ts, packages/ui/src/asked.ts]
related: ["[[docs/operations/change-the-work-list]]", "[[docs/operations/begin-project-notes]]", "[[docs/operations/answer-how-system-is-doing]]", "[[docs/operations/coordinator-clients]]"]
---
# Keep a project's notes

A Coordinator may be a session of one client today and of another tomorrow. They share a few files in `projects/<name>/` of the Host home. Read them first, and write them as the work moves: a session ends without warning when its quota runs out, and what it had not written is lost. A new session must be able to continue from them alone.

After reading, check what they say is in flight against [`status`](../../packages/api/README.md#the-status).

## The notes

| File | Holds | Write it |
| --- | --- | --- |
| `HANDOFF.md` | The work in progress: branches, pull requests, the Work in flight, what the operator was asked and answered, the next step, and under `## Merge order` the [order of ready pull requests](../../.agents/skills/orchestration/SKILL.md#6-merge). About one page | After each submitted Work, merge, release and answer of the operator, and before you stop |
| `coordinator.md` | What stays true for whoever coordinates: standing decisions and preferences of the operator, the machine, how the work is done | In the turn a fact proves durable, or stops being true |
| `memory.md` | The Memory: lasting facts about this machine and Host that every Worker needs, such as where the toolchain is and what never to touch. Nothing only a Coordinator needs. The Host [gives it to every Worker](setup.md#give-a-project-its-memory) with its Task, but not to the readers of a `diff-review` | When every Worker needs a fact, or one stops being true |
| `TODO.yml` | The [list of the work](#the-list-of-the-work), in order of priority. `HANDOFF.md` points to it and does not repeat it | When work appears or changes its place, by [one call](change-the-work-list.md) |
| `HANDOFF-history.md` | Older entries of a `HANDOFF.md` that grew past a page. A new session need not read it, so an answer that still holds, such as a refused workspace or Account, stays in `HANDOFF.md` | When `HANDOFF.md` is too long |

The operator and coordinating sessions write them. What the Host does with them: [the files of a Project](../../packages/host/README.md#the-files-of-a-project).

- **Replace a stale line** instead of adding beside it.
- **A decision lives here**, not only in one client's private memory, such as the [auto memory](https://code.claude.com/docs/en/memory.md) of Claude Code, which no other client reads. [Where each answer goes](work-and-clients.md#record-an-operators-answer).
- **A fact about the repository is not a note.** It goes into the repository, by a pull request.
- **No secret, and no company data that must not reach a provider.** Whoever reads a note sends it to their provider, and `memory.md` also reaches those of the Workers. The notes are in the [backup](setup.md#back-up-every-day) and in the [repository of the Host home](setup.md#keep-the-host-home-under-version-control), where there is one. Name a credential; never paste it.

## Ask the operator

The Host reads one part of `HANDOFF.md`: `status` shows the text under `## Asked of the operator`, up to 1,500 bytes, and less with more than three Projects. Keep that heading exactly, also when nothing is asked; without it `status` says that the notes do not tell. Put what matters most first.

Whoever asks writes the line in the turn of the question, as one item of a list:

```markdown
- 2026-12-24 07:30 UTC: <question?> Recommend: <answer>.
```

- The time is when it was asked, in UTC.
- The question ends with `?` and can be answered without the notes. `Recommend:` and the answer may be left out.
- Further detail goes below, after an empty line and indented.
- The [dashboard](../../packages/ui/README.md#what-it-shows) shows such an item as a question, and an item in another form by its first sentence.

Whoever receives the answer [records it where it belongs](work-and-clients.md#record-an-operators-answer) and removes the line, in the same turn. An answer that belongs in `HANDOFF.md` goes under `## Answered`. When the last line goes, write `- Nothing.` there.

## The list of the work

`TODO.yml` says what the work is. The Host reads it at each call, keeps no copy, and derives how each item stands: **never write a state.** It writes the file only when a Coordinator [asks for a change](change-the-work-list.md).

| Field of an item | Holds |
| --- | --- |
| `id` | A lower-case slug, unique in the file. Works are linked by it, so keep it |
| `title` | What the work is, on one line |
| `when` | A slug of your choice, such as `now` or `before-12-30`. The order in the file is the priority. One that begins with `after-` puts an item that waits or is to do under Later on the [board](../../packages/ui/README.md#tasks), also once a date in it has passed |
| `works` | Optional: Work IDs that no Project and key bring to the item |
| `pulls` | Optional: numbers of pull requests that no Work of the item made, in the repository the Project publishes to |
| `waiting` | Optional: the question or cause it waits for. Remove it when settled |
| `doing` | Optional: work by hand that the Host cannot see, and since when. Remove it when it ends |
| `more` | Optional: `true` when a merge does not finish the item |
| `done` | Optional: the date, such as `2026-12-23`, only where nothing else closes the item |
| `found` | Optional: the day System found the fault in itself, in the Host's time zone. The program that adds such an item writes it; leave it out of what a person asked for. The [dashboard](../../packages/ui/README.md#home) compares it with today in the time zone of the device. An [older release](setup.md#what-closes-the-way-back) refuses a list that holds it |
| `note` | Optional: free text, which `status` does not show |

Any other field, a missing one or an `id` used twice makes the whole list `unknown` in `status`, with the path of what is wrong. Quote a text that holds `: ` or ` #`, or begins with a mark such as `[` or `@`.

**What belongs to an item**

- A Work submitted for the same Project with the key `<item id>/<number>` (`--key status/1`), one in `works`, and one that repairs or reviews a Work of the item. With a repair come the later repairs and reviews of the same change.
- A pull request that a Work of the item, other than a review, published or repairs, and one in `pulls`.

**The states**, the first that fits:

| State | When |
| --- | --- |
| done | No Work of it runs and no pull request is open, and `done` is set. Or, without `more`: it has pull requests, all are merged, and its last Work did not fail, end cancelled or stay unpublished after the last merge |
| waiting | `waiting` is set and none of its Works runs. An open pull request does not end it, since it may wait for the operator |
| in progress | A Work runs, also when `waiting` is set: `because` then ends with what it waits for. Or a pull request is open, or `doing` is set. Or its last Work succeeded without a pull request, or `more` is set and one is merged: `status` then says that nothing further is linked |
| to do | Everything else |

- `unknown`: the state needs the git host, which did not answer.
- `status` names a last Work that failed, was cancelled or was not published, unless later merges made the item done, and each ID in `works` that the Host does not hold. A review of a Work of the item is not its last Work.
- A pull request closed without a merge keeps its item from being done: set `done`, or take its number out of `pulls`.
- A done item is shown for 7 days after its last merge or the start (UTC) of its `done` date, whichever is later; with a `done` date, also after its last Work stopped short. Then it is only counted, until you remove it.

## Which directory

The Host home is the first of these:

1. `SYSTEM_HOME`, when it is set;
2. the home that the `root` of `system host status` names, when `root` is `<home>/releases/<commit>`;
3. when `root` is a checkout, or no Host answers: the `SYSTEM_HOME` that the configuration of the client's MCP server or of the Host's service sets, else `~/.system`.

`<name>` is the Project's name for an approved repository, else the one its `AGENTS.md` gives. [How to find or choose it](begin-project-notes.md#the-name).

## Answer how System is doing

Call `status`, then read the first page of `HANDOFF.md` and `TODO.yml`: [what to say, and how to read the answer](answer-how-system-is-doing.md).

## Begin in a project

Find the directory, write each note that is missing, point the sessions to them and check your client: [the steps and the templates](begin-project-notes.md).
