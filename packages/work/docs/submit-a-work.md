---
summary: What a submission needs, its key, its tier, and the Memory it gets
covers: [packages/work/src/task.ts, packages/work/src/projects.ts]
related: ["[[packages/work/docs/workflows]]"]
---
# Submit a Work

Code: `admit` in `src/index.ts`. What `work.submit` takes:

- `development`, the default, needs `repository`, an approved workspace, and `ref`, by default `HEAD`: the base of the change. `investigate` and `engineering` only read that commit.
- `review` and `diff-review` need `reviews`, the Work whose pull request is read.
- `research` needs `project`, unless it is a replay, and takes a `topic`. For `brainstorm`, `attest` and `sort`, `project` is optional.

Only `development`, `investigate` and `engineering` take `repository` and `ref`. A Worker for each step must be registered, and for a change the Check runner too.

The Task is an object with [the fields that the Workflow declares](../../../docs/operations/write-a-task.md#the-fields-of-each-workflow). `workflow`, `repository`, `ref`, `project`, `tier`, `key`, `replay`, `reports` and `topic` are parameters beside it.

## The key

The ID of the Work is made from the key. A request sent again with its key finds its Work; another request with that key is refused. Without `key` the Host makes one from the request and the pinned commit: once the ref has moved, the same request makes a new Work.

`replay: <label>` runs the same Task on the same commit once more, as a Work of its own under each label. Nothing of it is pushed or posted. A review and a repair cannot be replays.

## The tier

- A `development` Work without `tier` gets `frontier`, or none when no Worker offers that for each step.
- With `repairs` it gets the tier of the last change on the pull request, which can be none.
- Without a tier a step runs the `standard` model of the Account.
- A tier that you name and nobody offers is refused.

## Project and Memory

A workspace is a Project. So is, for a Work that needs no repository and is no `review` or `diff-review`, a name with only a directory `projects/<name>/` in the Host home (`DSH_HOME`). It is looked up at each admission, so it needs no setting and no restart, and is a directory itself, not a link. A refusal of an unknown name gives those there are, at most 50.

The Memory is `projects/<name>/memory.md`. The Host never writes one.

- A Work with a repository belongs to that Project. One without may name `project` for its Memory. A review has the Project of the Work it reads.
- A `diff-review` never gets the Memory, because what it gives leaves the machine.
- The text is stored at admission, so a later edit reaches only later Works. At most 16 KiB is kept, and a line says how much was cut.
- A file that cannot be read refuses the submission.

`topic`, a lower-case slug of at most 100 characters, says to which [topic](../../api/docs/projects-and-topics.md) of its Project a `research` belongs. It is part of the request: the same Task with another topic is another Work, and under the same `key` it is refused. For another Workflow, or without `project`, it is refused.

## From another machine

A session on [another machine](../../host/docs/other-machines.md) is held to more rules. Its `key` is `<item>/<n>`, and the [work list](../../../docs/operations/list-of-the-work.md) of the Project has that item; a Work without a Project is refused. The machine must have fewer unfinished Works than its limit.

The record names the machine as `submittedFrom`; no published text does. A release that does not know the field [refuses the record](../../../docs/operations/update.md).
