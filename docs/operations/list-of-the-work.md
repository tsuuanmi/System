---
summary: The fields of an item in the list of the work, how the list is changed, and how the operator is asked and the answer kept
covers: [packages/host/src/todo.ts, packages/host/src/tasks.ts, packages/host/src/rank.ts]
---
# Keep the list of the work

The work list of a Project holds what is to be done, in order of priority. It is in the store of the Host and changes [through the operations](#change-the-list) alone; every change is kept with its time. The Host derives how each item stands: **never write a state.**

## The fields

- `id`: a lower-case slug, unique in the list. Works are linked by it, so keep it.
- `title`: the result of the work, on one line of about 50 characters, such as "Exports open in a spreadsheet". The rest goes into `note`.
- `when`: a slug of your choice, such as `now`. One that begins with `after-` puts an item that waits or is to do under Later on the dashboard.
- `works`, `pulls`: IDs of Works that belong to the item though their record names none, and numbers of pull requests that no Work of it made, in the repository the Project publishes to.
- `goal`: the goal of the operator that the item is for, a [direction](../../packages/research/docs/directions.md) as `<project>/<direction>`, such as `shop/orders`. It may be of another Project than the item. Set it when you add the item, or once its direction is there, when the item serves one that `direction_list` gives as `approved`; leave it out when none fits, and never guess one. The state and the order do not depend on it.
- `waits_for`: the `id` of another item of the list. The wait ends when that item is done or removed, and holds again when it is no longer done or its `id` is added again.
- `waits_until`: a day, `YYYY-MM-DD`. The wait ends when that day begins on the Host's machine. With both fields, both must have ended.
- `release`: for the item of a release of System, the whole hash of its commit ([when to set it](../../.agents/skills/release/SKILL.md#4-move-main-update-the-host)).
- `doing`: work by hand that the Host cannot see, and since when. Remove it when that ends.
- `more`: `true` when something follows, so that neither a merge nor finished research closes the item.
- `done`: the date `YYYY-MM-DD`, only where nothing else closes the item.
- `found`: the day System found the fault in itself, written by a program.
- `note`: free text, which `status` does not show.

Only the first three are required. A request with another field or a value that does not fit is refused and changes nothing, as is an addition with an `id` that the list has, a wait for an item that the list does not have, one that would make items wait for each other in a ring, and a `goal` that no direction has. When the files that could hold that direction cannot be read, the refusal names what could not be read. An item keeps its `goal` when the direction goes away later. What waits for the operator is a [question](#ask-the-operator). For any other cause, add an item that is done when the cause ends, and wait for that.

## The state

The Host derives **waiting**, **done**, **in progress**, **to do** or `unknown`, and `because` says why. **An item with an [open question](#ask-the-operator) is waiting**, also while a Work of it runs.

**A wait ends by itself**: the Host looks at the other item and at the day each time the list is read. Until then an item with nothing else going on is waiting, but for one without `release` that the list says is `done`. One with a Work that runs or an open pull request is in progress, and `because` says what it waits for too. One whose pull requests are all merged is done all the same, unless it has `more`.

**An item with `release` is done when the Host runs that commit or one that contains it, and not before**, whatever its Works and pull requests are and also when `done` is set. Only an open question keeps it waiting then. When git cannot tell, it is `unknown`.

To an item belong the Project's Works [submitted for it](submit-and-follow.md#what-it-is-for), their pull requests and those in `pulls`. Of the Works whose record names no item, it also has those in `works`, and the repairs and reviews of its Works. A Work whose record names an item is of no other, and is of that item again when it was removed and added again. `unknown` means that the git host did not answer, or that git could not tell whether the release serves; one that waits for such an item waits on. A pull request closed without a merge keeps its item from being done: set `done`, or take it out of `pulls`. It no longer counts once a pull request of the item with a higher number in the same repository is merged, unless the item still waits or has `doing`.

## Change the list

Use `todo_add` and `todo_change`; a Work submitted with a new id adds its item too. A Project that `project_list` gives has a list, empty until the first item.

```sh
system todo add --project <name> --id csv-export --title "Exports open in a spreadsheet" --when now
system todo change --project <name> --id csv-export --waits_for <another id> --before <a third id>
system todo history --project <name> --id csv-export
```

The Host adds items itself, `research-o<number>`, for the [results of research that were approved](../../packages/research/docs/report.md#what-the-operator-approved), and removes one that nobody began when the operator turns the result down.

An empty value removes a field, `--remove true` the item; `works` and `pulls` are given whole. `history` shows every change of an item, also of a removed one, with each question and answer.

## Ask the operator

A question belongs to an item. `status` and the dashboard show it, the longest waiting first, until it is over. They tell nobody by themselves: put it to the operator in your chat too.

```sh
system todo ask --project <name> --id csv-export --question "Keep the old export?" --recommend "No, nobody used it this year."
system todo answer --project <name> --id csv-export --answer "<their words>"
```

- **`pulls`:** while the git host does not answer, the question is still asked; leave `pulls` out when the question is also about something else, such as a release.
- **Record the answer at once, before you act on it**; once nothing is asked, as when its pull requests are merged or closed, `todo_answer` is refused: keep the words with `notes_add` then.
- Taking the item out of the list ends its question too, without an answer.

Only a session on the Host's machine, or with an SSH key without a mode, asks and answers. Another device is [told of both](coordinator-notes.md#from-another-device) for the Projects that its entry names, and a `read-only` one of neither. A `goal` is [told and set](coordinator-notes.md#from-another-device) in the same way, by the Project of the goal.
