---
summary: How a client reads the whole work list of a Project and adds, changes, moves or removes an item
covers: [packages/host/src/todo-edit.ts]
related: ["[[packages/api/docs/status]]", "[[docs/operations/coordinator-notes]]"]
---
# The work list

Part of [api](../README.md). The list is the [`TODO.yml`](../../../docs/operations/list-of-the-work.md) of a Project.

## Read the whole list

`todo.list` gives every item of a `project` over its [pages](call-an-operation.md#lists-in-pages). `title`, `when`, `state`, `because` and `released` are as in [`status`](status.md#the-work-list). An item also has:

| Field | What it says |
| --- | --- |
| `byHand` | `waiting`, `doing` or `done` when the state rests on that field alone, not where `until` or its Works and pull requests give it |
| `found`, `doneAt` | When System found the fault in itself; when the item [was done](#when-it-was-done) |
| `works` | All its Works, newest first, with what each `repairs` or `reviews` |
| `pulls` | All its pull requests, with `state`, or `unknown` and why |

- Items done more than 7 days ago are left out unless `earlier` is `true`; `doneEarlier` counts them. So a page can be empty and still have `next`.
- Without the file the answer is `none: true`; one that cannot be used is `unknown` with the path of what is wrong.
- After a change of the order, or when `after` is `not_found`, list again from the start.

### When it was done

`doneAt` is a time, or a day alone: the latest of its last merge, the day of `done`, and one of these:

- without `done`, the end of a last Work that succeeded, did not stay unpublished and changes no repository;
- with `done`, when a last Work failed or was cancelled, or when its last try to publish failed.

## Change the list

`todo.add` and `todo.change` write the file. They touch no Work.

| | `todo.add` | `todo.change` |
| --- | --- | --- |
| Required | `project`, `id`, `title`, `when` | `project`, `id` |
| Optional | `works`, `pulls`, `waiting`, `until`, `doing`, `more`, `found`, `note` | the same, `title`, `when` and `done` |
| `before` or `after` another item's `id` | Its place. Without one, after the last item with the same `when`, else at the end | Moves it |
| `remove: true` | | **Deletes the item**; no other field goes with it |

- **`works`, `pulls` and `until` replace the whole list.** An empty value (an empty text or list, `false` for `more`) removes an optional field. The `id` never changes, and a `state` is no field.
- `until` is [what ends the wait](../../../docs/operations/list-of-the-work.md#a-wait-that-ends-by-itself), not a place in the list. An entry of another form, a day that does not exist and an entry that means the item itself are refused; a Work or an item that is not there is not.
- The answer has the `path` of the file and the `item`, a removed one as it was. A symbolic link on the way to the file is refused.
- Sent again after a lost answer, [nothing is done twice](failures.md#send-it-again).
