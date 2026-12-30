---
summary: List, make, change, pause and delete a Schedule and its Questions by an operation
related: ["[[packages/schedule/README]]", "[[docs/operations/execution-and-portability]]"]
---
# Schedules and Questions

Part of [api](../README.md). `schedule.list` gives each entry of the [settings](../../schedule/README.md#settings), of one `project` or of all, with `paused`, its next time and its Questions, of very many only the first, with `omitted` for how many more there are. The Host takes a change over within seconds, and the next time lags until then. **A pause that is taken back before that changes nothing:** what waited is still asked. A session on [another machine](call-an-operation.md#a-session-on-another-machine) may only list.

```sh
system schedule change --project shop --name weekly --workflow research --at 'Mon *-*-* 08:00:00'
system question change --project shop --schedule weekly --file retries--method.yml --task task.yml
system schedule change --project shop --name weekly --paused true
```

## Change a Schedule

| You want to | Give, with `project` and `name` |
| --- | --- |
| Make one | `workflow` and `at` |
| Change it | `at`, `tier` (empty for none) or `reports` (0 for none) |
| Pause it, or take it up again | `paused` |
| Delete it | `delete: true` alone. The answer has the entry; its state, Questions and Works stay |

- **The settings file needs one row `schedule` with a list**, `schedules: []` when it is empty. Any other file, or one that the change would break, is refused: change it by hand.
- Comments stay, but for those inside a deleted entry. Quotes and spaces can change.
- **An edit by hand in the instant of the replacement is lost.** One before it is seen: the call is refused, and you send it again.
- A new Schedule under the name of a deleted one [goes on where that was](../../schedule/docs/a-firing.md#an-edit-of-the-settings).

## Change a Question

Give `project`, `schedule`, `file` and one of:

- `task`: the fields of the [Task](../../../docs/architecture/work-and-pull-request.md#the-task) of the Schedule's Workflow. A file of this name is written over, and `replaced` has its text; one too long for an answer is refused.
- `resting`: `true` moves the file into `retired/`, `false` back. There is no delete. A Schedule of which every Question rests has none to ask: pause it instead.

No directory on the way may be a link, nor the file. A linked file put there by hand is followed by the Schedule and by `schedule.list`. **Two Questions of a Project with one title are not refused**: [reports](../../reports/README.md) match a result by its title, so give each its own.
