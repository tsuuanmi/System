---
summary: When an item was done, what a change of the work list replaces, and which `until` is refused
covers: [packages/host/src/todo-edit.ts]
related: ["[[packages/api/docs/status]]", "[[docs/operations/coordinator-notes]]"]
---
# The work list

Part of [api](../README.md). The list is the [`TODO.yml`](../../../docs/operations/list-of-the-work.md) of a Project.

## Read the whole list

After a change of the order, or when `after` of `todo.list` is `not_found`, list again from the start.

### When it was done

`doneAt` is a time, or a day alone: the latest of its last merge, the day of `done`, and one of these:

- without `done`, the end of a last Work that succeeded, did not stay unpublished and changes no repository;
- with `done`, when a last Work failed or was cancelled, or when its last try to publish failed.

## Change the list

- **`works`, `pulls` and `until` replace the whole list.** An empty value (an empty text or list, `false` for `more`) removes an optional field. The `id` never changes, and a `state` is no field.
- `until` is [what ends the wait](../../../docs/operations/list-of-the-work.md#a-wait-that-ends-by-itself), not a place in the list. An entry of another form, a day that does not exist and an entry that means the item itself are refused; a Work or an item that is not there is not.
