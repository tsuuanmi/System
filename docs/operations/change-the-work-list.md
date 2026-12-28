---
summary: Add, change, move or remove one item of a Project's TODO.yml with one call, and what the call leaves alone
covers: [packages/host/src/todo-edit.ts]
related: ["[[docs/operations/coordinator-notes]]"]
---
# Change the work list

Use `todo_add` and `todo_change`, not an edit by hand. What the fields hold is in [the list of the work](coordinator-notes.md#the-list-of-the-work). The file must be there: without any work it is the line `items: []`.

```sh
system todo add --project <name> --id csv-export --title "Exports open in a spreadsheet" --when now
system todo change --project <name> --id csv-export --waiting "Which separator?"
system todo change --project <name> --id csv-export --waiting "" --before <another id>
system todo change --project <name> --id csv-export --remove true
```

An empty value removes a field, `before` or `after` moves the item, and `works` and `pulls` are given whole. `system help todo add` lists the flags; [the operations](../../packages/api/README.md#the-operations-of-the-work-list) say what each takes and refuses.

It worked when the answer gives the `item` with its new `state`. Then commit `TODO.yml` where the Host home is [under version control](setup.md#keep-the-host-home-under-version-control): the Host runs no git there.

## What stays as it is

- Everything that is not of the item stays byte for byte, except an empty line beside its place. An edit by hand made before the call is kept.
- A comment directly above an item, no farther in than its `-`, belongs to that item, and so does one directly under it that is farther in: it moves and is deleted with it. Leave an empty line around a comment that is about several items.
- A comment inside an item is lost with the field it stands in, when that is changed. In an item in braces, `{ ... }`, all its comments are lost when any field changes.

## When it is refused

The refusal says what is wrong. Change these by hand: a list whose items are written in brackets, `[{ ... }]`, and a change that would break another item, as where one uses the anchor of another.
