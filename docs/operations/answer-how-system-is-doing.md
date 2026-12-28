---
summary: Answer the operator's "How is System doing?" - what to call, what to say, and how to read `status`
related: ["[[docs/operations/coordinator-notes]]"]
---
# Answer how System is doing

For "How is System doing?", "System đang thế nào?" or "Có gì cần mình không?". You need the tools of System, or the command `system`, and the [project's notes](coordinator-notes.md).

1. Call `status` (`system status`). On a Host without it: `host_status`, `work_list`, `worker_list` and the open pull requests.
2. Read the first page of `HANDOFF.md`, its `## Asked of the operator` and `TODO.yml`, not the whole of a long file.
3. Open a single Work only when the answer needs it.

Answer in the operator's language and time zone, in at most about 120 words unless they ask for more: what waits for them, whether the Host is well, what runs, what failed and why, what comes next. Name what you could not read, such as why CI failed where `gh` is denied: `status` says only whether the checks passed.

The live state wins over a note; when the answer rests on a note, tell its age. Reading for an answer submits, changes and merges nothing, except a line you have just shown to be wrong, when you own it or it is on the first page.

## Read `status`

| It says | It means |
| --- | --- |
| A failure group with `lastAt` before `host.servingSince` | It last happened before the Host started. Tell it as that: not as a present fault, and not as repaired, which `status` cannot know |
| `not-published` | The Work succeeded, but its pull request or comment was not posted. `reason` says why |
| `unknown` | System cannot tell. Not that nothing is open or waits |
| `signedOutSince` | It stays after a new sign-in until an Attempt or quota probe succeeds |
| `omitted` above 0 | Something was cut |
| `omittedNotDone` above 0 | The open work shown is not whole: [`todo_list`](../../packages/api/docs/work-list.md#read-the-whole-list) gives the whole list of a Project, with the Works and pull requests of each item |

`todo` is the board. First what is `waiting` or `in progress`, with each `unknown` item that is known to wait, to be worked on by hand or to have stopped short; then `to do`, the other `unknown` ones, and the last 5 `done`. Everything else in the answer: [the status](../../packages/api/docs/status.md).

When something was cut and the answer needs it, read Works in `work_list` and `work_show`, Accounts in `worker_list`, the Host and Schedules in `host_status`, pull requests on the git host, and what a Project asked in its own `HANDOFF.md`.

## Keep the list right

While answering, correct only a line shown to be wrong. Never write a state. Set `waiting`, `doing` or `done` only for what the Host cannot see. What `todo.unlisted` names goes into the `works` or `pulls` of an item, or of a new one, by [`todo_change` or `todo_add`](change-the-work-list.md).
