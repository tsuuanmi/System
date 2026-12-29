---
summary: The fields of an item in the list of the work, how its state follows, and how the list is changed
covers: [packages/host/src/todo.ts, packages/host/src/todo-edit.ts]
related: ["[[docs/operations/coordinator-notes]]", "[[packages/api/docs/work-list]]"]
---
# Keep the list of the work

`TODO.yml` in the [notes of a project](coordinator-notes.md) holds what is to be done, in order of priority. The Host reads it at each call and derives how each item stands: **never write a state.**

## The fields

- `id`: a lower-case slug, unique in the file. Works are linked by it, so keep it.
- `title`: the result of the work, on one line of about 50 characters, such as "Exports open in a spreadsheet": a row of the page Tasks shows it whole, as far as it has room, and other rows of the dashboard show its [short name](../../packages/ui/docs/rows-and-projects.md#short-names). The rest goes into `note`.
- `when`: a slug of your choice, such as `now`. One that begins with `after-` puts an item that waits or is to do under Later on the [page Tasks](../../packages/ui/docs/tasks.md).
- `works`, `pulls`: Work IDs that no key brings to the item, and numbers of pull requests that no Work of it made, in the repository the Project publishes to.
- `waiting`: the question or cause it waits for. Remove it when that ends, unless `until` says what ends it.
- `until`: [what ends the wait by itself](#a-wait-that-ends-by-itself).
- `doing`: work by hand that the Host cannot see, and since when. Remove it when that ends.
- `more`: `true` when something follows, so that neither a merge nor finished research closes the item.
- `done`: the date `YYYY-MM-DD`, only where nothing else closes the item.
- `found`: the day System found the fault in itself, written by a program.
- `note`: free text, which `status` does not show.

Only the first three are required. Another field, a missing one or an `id` used twice makes the whole list `unknown`. An [older release](what-closes-the-way-back.md) refuses a list that holds `found` or `until`. Quote a text that holds `: ` or ` #`, or begins with a mark such as `[` or `#`.

## A wait that ends by itself

`until` is a list, and the wait ends once all of it has come. An empty list ends nothing: `waiting` then holds.

| Entry | Has come |
| --- | --- |
| A day, such as `2027-01-08` | When it has begun in the time zone of the Host |
| A pull request, such as `"#688"`, of the repository the Project publishes to | When it is merged |
| A Work ID | When it succeeded and its result is not still being published |
| The `id` of another item | When that is done |

From then on the text of `waiting` no longer counts either. `done` ends such a wait too. An entry with the form of a day or of a Work ID is never read as an `id`.

`because` names at most three entries that are missing, first those that can never come: a pull request closed without a merge, a Work that failed, was cancelled or is not there, an item that is not there or cannot end its own wait, and items that wait for each other. Change `until` then.

## The state

To an item belong the Project's Works with the key `<item id>/<number>`, those in `works`, their repairs and reviews, their pull requests and those in `pulls`. A review of its Work is not its last Work. Its state is the first that fits:

1. **waiting**: without `done`, an entry of `until` has not come and none of its Works runs, also when its pull requests are merged.
2. **done**: nothing of it runs or is open, and `done` is set. Or nothing runs and, without `more`, it has pull requests, all merged, and no last Work that stopped short after them. Or [finished research](#finished-research) closes it.
3. **waiting**: none of its Works runs, and `waiting` is set without an `until` that has entries. With `done` this is so while a pull request is open.
4. **in progress**: a Work runs, a pull request is open or `doing` is set; or its last Work succeeded without a pull request, or `more` is set and one is merged.
5. **to do**: everything else.

`unknown` means that the git host did not answer. A pull request closed without a merge keeps its item from being done: set `done`, or take it out of `pulls`.

### Finished research

An item that holds nothing but answers is done when its last Work ended, if that succeeded and did not stay unpublished. None of its Works may run, change a repository or review a pull request, and the Host has to hold every Work that `works` names. It has no pull request, `more`, `doing` or wait that still counts.

## Change the list

Use `todo_add` and `todo_change`. Without any work the file is the line `items: []`.

```sh
system todo add --project <name> --id csv-export --title "Exports open in a spreadsheet" --when now
system todo change --project <name> --id csv-export --waiting "" --before <another id>
```

An empty value removes a field, `--remove true` the item; `works`, `pulls` and `until` are given whole ([the operations](../../packages/api/docs/work-list.md#change-the-list)).

**A comment touching an item moves and is deleted with it, and one inside it is lost with a changed field.** Put an empty line around a comment about several items. Edit by hand only what the call refuses.
