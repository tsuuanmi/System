---
summary: The fields of an item in the list of the work, and how the list is changed
covers: [packages/host/src/todo.ts, packages/host/src/todo-edit.ts]
---
# Keep the list of the work

`TODO.yml` in the [notes of a project](coordinator-notes.md) holds what is to be done, in order of priority. The Host reads it at each call and derives how each item stands: **never write a state.**

## The fields

- `id`: a lower-case slug, unique in the file. Works are linked by it, so keep it.
- `title`: the result of the work, on one line of about 50 characters, such as "Exports open in a spreadsheet". The rest goes into `note`.
- `when`: a slug of your choice, such as `now`. One that begins with `after-` puts an item that waits or is to do under Later on the dashboard.
- `works`, `pulls`: IDs of Works that belong to the item though their record names none, and numbers of pull requests that no Work of it made, in the repository the Project publishes to.
- `waiting`: the question or cause it waits for. Remove it when that ends.
- `doing`: work by hand that the Host cannot see, and since when. Remove it when that ends.
- `more`: `true` when something follows, so that neither a merge nor finished research closes the item.
- `done`: the date `YYYY-MM-DD`, only where nothing else closes the item.
- `found`: the day System found the fault in itself, written by a program.
- `note`: free text, which `status` does not show.

Only the first three are required. Another field, a missing one or an `id` used twice makes the whole list `unknown`. An [older release](update.md#what-closes-the-way-back) refuses a list that holds `found`. Quote a text that holds `: ` or ` #`, or begins with a mark such as `[` or `#`.

## The state

The Host derives **waiting**, **done**, **in progress**, **to do** or `unknown`, and `because` says why. To an item belong the Project's Works [submitted for it](submit-and-follow.md#what-it-is-for), their pull requests and those in `pulls`. Of the Works whose record names no item, it also has those with the key `<item id>/<number>`, those in `works`, and the repairs and reviews of its Works. A Work whose record names an item is of no other. `unknown` means that the git host did not answer. A pull request closed without a merge keeps its item from being done: set `done`, or take it out of `pulls`.

## Change the list

Use `todo_add` and `todo_change`; a Work submitted with a new id adds its item too. Without any work the file is the line `items: []`.

```sh
system todo add --project <name> --id csv-export --title "Exports open in a spreadsheet" --when now
system todo change --project <name> --id csv-export --waiting "" --before <another id>
```

An empty value removes a field, `--remove true` the item; `works` and `pulls` are given whole.

**A comment touching an item moves and is deleted with it, and one inside it is lost with a changed field.** Put an empty line around a comment about several items. Edit by hand only what the call refuses.
