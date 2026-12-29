---
summary: What the notes of a project hold, when they are written, and how the state of an item follows
covers: [packages/host/src/todo.ts, packages/host/src/todo-edit.ts, packages/ui/src/asked.ts]
related: ["[[docs/operations/begin-project-notes]]", "[[docs/operations/answer-how-system-is-doing]]"]
---
# Keep a project's notes

Coordinators of any client share the files in `projects/<name>/` of the Host home ([begin them](begin-project-notes.md)). Read them first, check what they call in flight against [`status`](../../packages/api/docs/status.md), and write them as the work moves: a session can end without warning, and a new one must be able to continue from them alone.

## The notes

- **`HANDOFF.md`**: the work in progress, on about one page: branches, pull requests, Works in flight, questions and answers of the operator, the next step, and under `## Merge order` the [order of ready pull requests](../../.agents/skills/orchestration/SKILL.md#6-merge). Write it after each submitted Work, merge, release and answer, and before you stop. Older entries go to `HANDOFF-history.md`, but no answer that still holds.
- **`coordinator.md`**: what stays true for whoever coordinates: the operator's standing decisions and preferences, the machine, the method. Write a fact in the turn it proves durable or stops being true.
- **`memory.md`**: the Memory, lasting facts that every Worker needs, and no others. The Host [gives it to every Worker](add-a-project.md#give-it-its-memory), but not to the readers of a `diff-review`.
- **`TODO.yml`**: the [list of the work](#the-list-of-the-work), in order of priority.

A decision lives here, not only in one client's private memory. Commit the notes where the Host home is [under version control](keep-the-host-home-in-git.md).

**No secret, and no company data that must not reach a provider.** Whoever reads a note sends it to their provider, `memory.md` reaches those of the Workers, and the notes are in the [backup](back-up.md). Name a credential; never paste it.

## Ask the operator

`status` shows the text under `## Asked of the operator` in `HANDOFF.md`, up to 1,500 bytes. Keep that heading exactly, what matters most first. Whoever asks writes one list item at once:

```markdown
- <YYYY-MM-DD HH:MM> UTC: <question?> Recommend: <answer>.
```

The question is one short sentence that names what is decided, such as "Keep two search engines?". It ends with `?` and can be answered without the notes. What is needed to decide follows the recommendation, detail below it after an empty line, indented. Whoever gets the answer [records it](work-and-clients.md#record-an-operators-answer) and removes the line in the same turn. When none is left, write `- Nothing.`

## The list of the work

The Host reads `TODO.yml` at each call and derives how each item stands: **never write a state.**

- `id`: a lower-case slug, unique in the file. Works are linked by it, so keep it.
- `title`: up to about 50 characters that name the result; the rest goes into `note`. The dashboard shows a [short name](../../packages/ui/docs/rows-and-projects.md#short-names) of it and of a question.
- `when`: a slug of your choice, such as `now`. One that begins with `after-` puts an item that waits or is to do under Later on the [page Tasks](../../packages/ui/docs/what-it-shows.md#tasks).
- `works`, `pulls`: Work IDs that no key brings to the item, and numbers of pull requests that no Work of it made.
- `waiting`: the question or cause it waits for. `doing`: work by hand that the Host cannot see, and since when. Remove each when it ends.
- `more`: `true` when a merge does not finish the item.
- `done`: the date `YYYY-MM-DD`, only where nothing else closes the item.
- `found`: the day System found the fault in itself, written by a program. An [older release](what-closes-the-way-back.md) refuses a list that holds it.
- `note`: free text, which `status` does not show.

Only the first three are required. Another field, a missing one or an `id` used twice makes the whole list `unknown`. Quote a text that holds `: ` or ` #`, or begins with a mark such as `[`.

To an item belong the Project's Works with the key `<item id>/<number>`, those in `works`, their repairs and reviews, their pull requests and those in `pulls`. Its state is the first that fits:

1. **done**: nothing of it runs or is open, and `done` is set; or, without `more`, it has pull requests, all merged, and no last Work that stopped short after them.
2. **waiting**: `waiting` is set and none of its Works runs.
3. **in progress**: a Work runs, a pull request is open or `doing` is set; or its last Work succeeded without a pull request, or `more` is set and one is merged.
4. **to do**: everything else.

`unknown` means that the git host did not answer. A pull request closed without a merge keeps its item from being done: set `done`, or take it out of `pulls`.

### Change the list

Use `todo_add` and `todo_change`. Without any work the file is the line `items: []`.

```sh
system todo add --project <name> --id csv-export --title "Exports open in a spreadsheet" --when now
system todo change --project <name> --id csv-export --waiting "" --before <another id>
```

An empty value removes a field, `--remove true` the item; `works` and `pulls` are given whole ([the operations](../../packages/api/docs/work-list.md#change-the-list)).

**A comment touching an item moves and is deleted with it, and one inside it is lost with a changed field.** Put an empty line around a comment about several items. Edit by hand only what the call refuses.

## Which directory

The Host home is the first of: `SYSTEM_HOME`, when set; the `<home>` in the `root` of `system host status`, when that is `<home>/releases/<commit>`; the `SYSTEM_HOME` that the configuration of the client's MCP server or the Host's service sets; `~/.system`. `<name>` is [the project's](begin-project-notes.md#the-name).
