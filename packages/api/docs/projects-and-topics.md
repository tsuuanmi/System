---
summary: How a client sees the Projects and research topics of a Host, and adds one without a restart
covers: [packages/host/src/projects.ts]
related: ["[[packages/work/docs/submit-a-work]]", "[[packages/ui/docs/files-of-learning]]"]
---
# Projects and topics

Part of [api](../README.md). A Project is a workspace of the settings or a directory under `projects/` in the Host home.

## See them

`project.list` gives each once, by name: 20, or `limit`, which is at most 100. A page of long texts ends earlier. When there are more, the answer has `next`: give it as `after`.

| Field of a Project | What it is |
| --- | --- |
| `description` | From its `project.yml`; absent without one |
| `workspace` | Whether Works may read and change a repository under this name |
| `topics` | The latest result first: 20, or 200 of the one Project that `project` names. `omitted` counts the rest |
| `unknown` | What could not be read. A directory that is a link is listed here and not read, and takes no research; a workspace of that name still does, with the Memory behind the link |

A topic is known by [its file](../../ui/docs/files-of-learning.md), by a [Question](../../schedule/docs/a-firing.md#questions) named `<topic>--<question>.yml`, also a resting one, or by the [`topic`](research-results.md) of a result. A Question under another name is of the topic named as its Schedule.

| Field of a topic | What it is |
| --- | --- |
| `title` | From its file; absent where that gives none |
| `report` | `yes`, `no`, or `unknown` when the file is not whole |
| `results`, `last` | How many of its results succeeded, and the day in UTC of the last |
| `unknown` | Why its file is not known. One over 32 KiB is not read |

A directory whose name fits no Project is left out and counted in the `unknown` of the answer, but for one that begins with a dot.

## Add one

| Operation | What it makes in `projects/<project>/` |
| --- | --- |
| `project.add` | The directory, with `project.yml` for the description. Its [work list](work-list.md) is empty |
| `topic.add` | `learning/<topic>.yml`, with `topic` and `title` |

- Both hold from the next call, without a restart.
- Nothing is written over. A Project that is there, also in other letter case, and a topic with a file are `refused`.
- A link on the way to the file is refused.
- A write that breaks off leaves nothing that counts: send the same call again.
- The answers show no email; the files keep what was given.

**This registers no repository and no Check:** the operator does that, by [Add a Project](../../../docs/operations/add-a-project.md).
