---
summary: How a client reads the work list of a Project and the changes of an item, and adds, changes, moves or removes one
covers: [packages/host/src/tasks.ts, packages/host/src/rank.ts]
related: ["[[packages/api/docs/status]]", "[[docs/operations/coordinator-notes]]"]
---
# The work list

Part of [api](../README.md). What an item holds and how its state follows: [the list of the work](../../../docs/operations/list-of-the-work.md).

## Read the whole list

`todo.list` gives every item of a `project` over its [pages](call-an-operation.md#lists-in-pages). `title`, `when`, `state`, `because` and `released` are as in [`status`](status.md#the-work-list). An item also has:

| Field | What it says |
| --- | --- |
| `byHand` | `waiting`, `doing` or `done` when the state rests on that field alone, not where its Works and pull requests give it |
| `found`, `doneAt` | When System found the fault in itself; when the item [was done](#when-it-was-done) |
| `works` | All its Works, newest first, with what each `repairs` or `reviews`, and as `pull` which of `pulls` it published or repairs |
| `pulls` | All its pull requests, with `state`, or `unknown` and why |

- Items done more than 7 days ago are left out unless `earlier` is `true`; `doneEarlier` counts them. So a page can be empty and still have `next`.
- A Project without an item has an empty list. One that [`project.list`](projects-and-topics.md#see-them) does not give is `not_found`, unless it had an item.
- After a change of the order, or when `after` is `not_found`, list again from the start.

### When it was done

`doneAt` is a time, or a day alone: the latest of its last merge, the day of `done`, and one of these:

- without `done`, the end of a last Work that succeeded, did not stay unpublished and changes no repository;
- with `done`, when a last Work failed or was cancelled, or when its last try to publish failed.

## See what changed

`todo.history` gives the changes of the item `id`, the oldest first, also when it was removed:

| Field | What it says |
| --- | --- |
| `at`, `machine` | When it was made; the other machine that sent it, absent for the Host's own |
| `set` | The fields it set. An empty value took the field away |
| `after`, or `first: true` | Where it put the item: directly after that one, or before all others. Neither when it did not move |
| `removed` | It took the item out |

An id that is added again goes on with its history. Emails are taken out, and a text over 100 KiB is cut and ends in "…". **A device that only reads sees notes here, also removed ones.**

## Change the list

`todo.add` and `todo.change` write the store: each one record, or nothing when it is refused or changes nothing. They touch no Work. [`work.submit`](../../work/docs/submit-a-work.md#the-item-or-the-topic) with a new item adds it too.

| | `todo.add` | `todo.change` |
| --- | --- | --- |
| Required | `project`, `id`, `title`, `when` | `project`, `id` |
| Optional | `works`, `pulls`, `waiting`, `doing`, `more`, `found`, `note` | the same, `title`, `when` and `done` |
| `before` or `after` another item's `id` | Its place. Without one, after the last item with the same `when`, else at the end | Moves it |
| `remove: true` | | Takes the item out of the list; no other field goes with it. Its changes stay, and the id can be added again |

- **`works` and `pulls` replace the whole list.** An empty value (an empty text or list, `false` for `more`) removes an optional field. The `id` never changes, and a `state` is no field.
- The answer has the `item`, a removed one as it was.
- Each is decided on the list that the one before it left, also when many come at once.
- Sent again after a lost answer, [nothing is done twice](failures.md#send-it-again).
