---
summary: How a client reads the whole work list of a Project and adds, changes, moves or removes an item
covers: [packages/host/src/todo-edit.ts]
related: ["[[packages/api/docs/status]]", "[[docs/operations/coordinator-notes]]"]
---
# The work list

Part of [api](../README.md). Code: `packages/host/src/todo-edit.ts`, and `todoList` in `packages/host/src/status.ts`. The list is the [`TODO.yml`](../../../docs/operations/coordinator-notes.md#the-list-of-the-work) of a Project. It stays the one list: the Host keeps no copy.

## Read the whole list

`todo.list` gives every item of a `project` over its [pages](call-an-operation.md#lists-in-pages). Every connection that may call `status` may call it. `title`, `when`, `state`, `because` and `released` are as in [`status`](status.md#the-work-list), cut and without emails; the `id` is whole, to be given back. An item also has:

| Field | What it says |
| --- | --- |
| `byHand` | `waiting`, `doing` or `done` when the state rests on the words of that field alone. Absent when Works and pull requests give the same state |
| `found` | The day on which System found the fault in itself |
| `doneAt` | On a done item: the latest of its last merge, the day of `done` and, with that day, when its last Work failed, was cancelled or was not published. A time, or a day alone |
| `works` | All its Works, newest first, with what each `repairs` (the first Work of the change) or `reviews`. One whose result is still being published is `running`, while `work.show` already says how it ended |
| `pulls` | All its pull requests, with `state` or `unknown` and why. `repository` is absent where the destination of the Project is none or cannot be read |

- Items done more than 7 days ago are left out unless `earlier` is `true`. `doneEarlier` counts those left out of this page, and `foundEarlier` those of them that have `found`. So a page can have fewer items than `limit`, or none, and still have `next`.
- Without the file the answer is `none: true`; one that cannot be used is `unknown` with the path of what is wrong. An unknown Project is `not_found`.
- An `after` that is no longer an item is `not_found`: list again from the start. Do so too after a change of the order, which can give an item twice or not at all.
- The git host is asked for the pull requests of the page alone, five repositories at once: once for each 100 in a repository, for at most 10 seconds. Nothing is stored.

## Change the list

`todo.add` and `todo.change` write the file. They submit, stop and publish no Work.

| | `todo.add` | `todo.change` |
| --- | --- | --- |
| Required | `project`, `id`, `title`, `when` | `project`, `id` |
| Optional | `works`, `pulls`, `waiting`, `doing`, `more`, `found`, `note` | the same, `title`, `when` and `done` |
| `before` or `after` another item's `id` | Its place. Without one, after the last item with the same `when`, else at the end | Moves it |
| `remove: true` | | Deletes the item; no other field goes with it |

- An empty value (an empty text or list, `false` for `more`) removes an optional field. `works` and `pulls` are given whole. The `id` never changes, and a `state` is no field.
- The answer has the `path` of the file and the `item` with its `state` and `because`; `removed: true` with an item as it was. Its texts are whole, with `[email]` for each email, which the file keeps. The git host is asked after the file is written, only for an item with pull requests.
- A refusal starts with the parameter or the file and says what is wrong in it. A symbolic link on the way from the Host home to the file is refused too.
- Sent again after a lost answer, [nothing is done twice](failures.md#send-it-again).
