---
summary: What a submission holds, what admission pins and refuses, and how one request makes one Work
covers: [packages/work/src/task.ts]
related: ["[[packages/work/docs/how-a-work-moves]]", "[[packages/work/docs/workflows]]", "[[docs/operations/work-and-clients]]"]
---
# Submit a Work

Part of [work](../README.md). Code: `admit` in `src/index.ts`, `src/task.ts`. `work.submit` answers with the ID of a Work once its first event is recorded. How to write a good Task is in [the guide](../../../docs/operations/work-and-clients.md#write-a-task).

## What it needs

| The Workflow | Repository |
| --- | --- |
| `development` | `repository`, an approved workspace, and `ref`, by default `HEAD`. The commit is the base of the change |
| `investigate`, `engineering` | The same. The commit is only read, shown as `source` |
| `review`, `diff-review` | None: it reads the pull request of the Work in `reviews`. `repository` and `ref` are refused |
| `brainstorm`, `research`, `attest`, `sort` | None. `repository` and `ref` are refused; `project` is optional |

`workflow` is `development` when it is not given. A Worker for each step must be registered, regular or stand-by, and for a change the Check runner too. An unlisted repository is refused, also a linked worktree of a listed one, and the refusal names the file and the row where the operator lists it.

## The Task

The Task is an object with [the fields that the Workflow declares](../../../docs/operations/work-and-clients.md#the-fields-of-each-workflow). One refusal names every wrong field and then the declared ones.

- A `text` is not empty. A `line` has no line break. A `list` holds at least one text.
- `criteria` have an `id`, unique and in lower-case letters, digits and hyphens, and a `requirement` that is not empty.
- `workflow`, `repository`, `ref`, `project`, `tier`, `key`, `replay` and `reports` are parameters beside the Task, not fields of it.

It is stored as an Artifact of canonical JSON, so the order of its keys changes neither the request nor the key.

## The key

The ID of the Work is made from the key. A request that is sent again with its key finds its Work; another request with that key is refused.

Without `key` the Host makes one of the repository or else the Project, the Task, the Workflow, the pinned commit, and `tier`, `replay` and `reports` when given. So a request without a key makes a new Work once the ref has moved.

`replay: <label>` runs the same Task on the same commit once more, as a Work of its own under each label. Nothing of it is pushed or posted. A review and a repair cannot be replays.

## The tier

- A `development` Work without `tier` gets `frontier`. When no Worker offers that for each step, the Work has none.
- With `repairs` it gets the tier of the last change on the pull request, which can be none. Where git cannot say which change is last, it is that of the Work in `repairs`.
- Any other Work has only the tier it asks for. Without one a step runs the `standard` model of the Account.
- A tier that you name and nobody offers is refused.
- The review inside a `development` Work asks for no tier.

The record holds the tier that the Work got; the key and the request hold what was asked.

## Project and Memory

A workspace is a Project. Its Memory is `projects/<name>/memory.md` in the Host home, the directory that `DSH_HOME` names: facts that stay true and are not in the repository. Without `DSH_HOME` there is none.

- A Work with a repository belongs to that Project. A Work without one may name `project`: it gets the Memory, and the repository is not touched. Without `project` it has no Memory. An unknown `project`, or one beside `repository`, is refused.
- A review has the Project of the Work it reads. A `diff-review` has it too and never a Memory, because what it gives leaves the machine.
- The text is stored as an Artifact at admission, so a later edit reaches only later Works. `work.show` names it as `memory`.
- At most 16 KiB is kept. A longer text is cut at the end of a line, or inside a line longer than half of that, and a line says how many bytes were left out.
- A missing or empty file is no Memory. One that cannot be read refuses the submission.

Workers read a Memory and the Host never writes one.

## From another machine

A session on [another machine](../../host/README.md#other-machines) is held to three more rules:

1. Its `key` is `<item>/<n>`, and the [work list](../../../docs/operations/coordinator-notes.md#the-list-of-the-work) of the Project has that item. A Work without a Project is refused.
2. The machine has fewer unfinished Works than its limit. The refusal names them. Two requests at once cannot both take the last place.
3. A request sent again finds its Work before the item and the limit are looked at.

The record and `work.show` name the machine as `submittedFrom`. No pull request, comment, commit, branch or prompt does. The Host's own Works have no such field: a release that does not know it [refuses the record](../../../docs/operations/setup.md#update-and-go-back).
