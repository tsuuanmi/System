---
summary: What the Host reads and writes of the notes that people keep for a Project
covers: [packages/host/src/todo.ts, packages/host/src/todo-edit.ts, packages/host/src/status.ts]
related: ["[[docs/operations/coordinator-notes]]", "[[packages/api/README]]", "[[packages/host/docs/host-home]]"]
---
# The files of a Project

Part of [host](../README.md). Code: `src/status.ts`, `src/todo.ts`, `src/todo-edit.ts`. People and sessions keep the notes of a Project in `projects/<name>/` of the [Host home](host-home.md).

| File | What the Host does with it |
| --- | --- |
| `memory.md` | Reads it at admission and gives it to every Worker of a Work on that Project, but not to the readers of a [`diff-review`](../../work/README.md#diff-review) |
| `schedules/<name>/*.yml` | Questions, as Task files. Reads them afresh at each Firing |
| `TODO.yml` | Reads it for `status` and `todo.list`. Writes it for `todo.add` and `todo.change` |
| `HANDOFF.md` | Reads what [`status`](../../api/README.md#the-status) shows of it |
| `findings/` | Nothing: the [findings lists](../../../.agents/skills/research/schedules.md#keep-the-findings-list) of the Topics |
| `learning/` | Nothing: what the answers of research taught. The dashboard [shows it](../../ui/README.md#the-files-of-learning) |
| [Other notes](../../../docs/operations/coordinator-notes.md) | Nothing |

`TODO.yml` is the only file under `projects/` that the Host writes, and only when a client calls one of [the two operations](../../api/README.md#the-operations-of-the-work-list). It writes `TODO.yml.new` beside it and renames that into place with the same mode, so a write that is cut off leaves the earlier file whole. It keeps no copy and runs no git in the home.

The [state of an item](../../../docs/operations/coordinator-notes.md#the-list-of-the-work) follows from its Works, its pull requests and the words of the list.
