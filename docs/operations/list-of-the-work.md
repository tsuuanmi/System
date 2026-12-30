---
summary: The fields of an item in the list of the work, what ends a wait by itself, and how the list is changed
covers: [packages/host/src/todo.ts, packages/host/src/todo-edit.ts]
related: ["[[docs/operations/coordinator-notes]]", "[[packages/api/docs/work-list]]"]
---
# Keep the list of the work

`TODO.yml` in the [notes of a project](coordinator-notes.md) holds what is to be done, in order of priority. The Host reads it at each call and derives how each item stands: **never write a state.**

## The fields

- `id`: a lower-case slug, unique in the file. Works are linked by it, so keep it.
- `title`: the result of the work, on one line of about 50 characters, such as "Exports open in a spreadsheet": a row of the page Tasks shows it whole, as far as it has room, and other rows of the dashboard show its [short name](../../packages/ui/src/page/script/names.js). The rest goes into `note`.
- `when`: a slug of your choice, such as `now`. One that begins with `after-` puts an item that waits or is to do under Later on the [page Tasks](../../packages/ui/src/page/script/tasks.js).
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

`because` names what is missing, first what can never come: change `until` then.

## The state

The Host derives **waiting**, **done**, **in progress**, **to do** or `unknown`, and `because` says why. To an item belong the Project's Works with the key `<item id>/<number>`, those in `works`, their repairs and reviews, their pull requests and those in `pulls`. `unknown` means that the git host did not answer. A pull request closed without a merge keeps its item from being done: set `done`, or take it out of `pulls`.

## Change the list

Use `todo_add` and `todo_change`. Without any work the file is the line `items: []`.

```sh
system todo add --project <name> --id csv-export --title "Exports open in a spreadsheet" --when now
system todo change --project <name> --id csv-export --waiting "" --before <another id>
```

An empty value removes a field, `--remove true` the item; `works`, `pulls` and `until` are given whole ([the operations](../../packages/api/docs/work-list.md#change-the-list)).

**A comment touching an item moves and is deleted with it, and one inside it is lost with a changed field.** Put an empty line around a comment about several items. Edit by hand only what the call refuses.
