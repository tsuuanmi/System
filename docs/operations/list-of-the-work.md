---
summary: The fields of an item in the list of the work, and how the list is changed
covers: [packages/host/src/todo.ts, packages/host/src/tasks.ts, packages/host/src/rank.ts]
---
# Keep the list of the work

The work list of a Project holds what is to be done, in order of priority. It is in the store of the Host and changes [through the operations](#change-the-list) alone; every change is kept with its time. The Host derives how each item stands: **never write a state.**

## The fields

- `id`: a lower-case slug, unique in the list. Works are linked by it, so keep it.
- `title`: the result of the work, on one line of about 50 characters, such as "Exports open in a spreadsheet". The rest goes into `note`.
- `when`: a slug of your choice, such as `now`. One that begins with `after-` puts an item that waits or is to do under Later on the dashboard.
- `works`, `pulls`: IDs of Works that belong to the item though their record names none, and numbers of pull requests that no Work of it made, in the repository the Project publishes to.
- `waiting`: the question or cause it waits for. Remove it when that ends.
- `doing`: work by hand that the Host cannot see, and since when. Remove it when that ends.
- `more`: `true` when something follows, so that neither a merge nor finished research closes the item.
- `done`: the date `YYYY-MM-DD`, only where nothing else closes the item.
- `found`: the day System found the fault in itself, written by a program.
- `note`: free text, which `status` does not show.

Only the first three are required. A request with another field or a value that does not fit is refused and changes nothing, as is an addition with an `id` that the list has.

## The state

The Host derives **waiting**, **done**, **in progress**, **to do** or `unknown`, and `because` says why. To an item belong the Project's Works [submitted for it](submit-and-follow.md#what-it-is-for), their pull requests and those in `pulls`. Of the Works whose record names no item, it also has those in `works`, and the repairs and reviews of its Works. A Work whose record names an item is of no other, and is of that item again when it was removed and added again. `unknown` means that the git host did not answer. A pull request closed without a merge keeps its item from being done: set `done`, or take it out of `pulls`. It no longer counts once a pull request of the item with a higher number in the same repository is merged, unless the item has `waiting` or `doing`.

## Change the list

Use `todo_add` and `todo_change`; a Work submitted with a new id adds its item too. A Project that `project_list` gives has a list, empty until the first item.

```sh
system todo add --project <name> --id csv-export --title "Exports open in a spreadsheet" --when now
system todo change --project <name> --id csv-export --waiting "" --before <another id>
system todo history --project <name> --id csv-export
```

An empty value removes a field, `--remove true` the item; `works` and `pulls` are given whole. `history` shows every change of an item, also of a removed one.

A `TODO.yml` in the notes is no list: the Host neither reads, writes nor deletes it.
