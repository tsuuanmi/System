---
summary: Which Project and Memory a Work gets, and what a submission from another machine needs
covers: [packages/work/src/task.ts, packages/work/src/projects.ts]
related: ["[[packages/work/docs/workflows]]"]
---
# Submit a Work

## Project and Memory

A workspace is a Project. So is, for a Work that needs no repository and is no `review`, a name with only a directory `projects/<name>/` in the Host home (`DSH_HOME`). It is looked up at each admission, so it needs no setting and no restart, and is a directory itself, not a link. A refusal of an unknown name gives those there are, at most 50.

The Memory is `projects/<name>/memory.md`. The Host never writes one.

- A Work with a repository belongs to that Project. One without may name `project` for its Memory. A review has the Project of the Work it reads.
- The text is stored at admission, so a later edit reaches only later Works. At most 16 KiB is kept, and a line says how much was cut.
- A file that cannot be read refuses the submission.

`topic`, a lower-case slug of at most 100 characters, says to which [topic](../../api/docs/projects-and-topics.md) of its Project a `research` belongs. It is part of the request: the same Task with another topic is another Work, and under the same `key` it is refused. For another Workflow, or without `project`, it is refused.

## From another machine

A session on [another machine](../../host/docs/other-machines.md) is held to more rules. Its `key` is `<item>/<n>`, and the [work list](../../../docs/operations/list-of-the-work.md) of the Project has that item; a Work without a Project is refused. The machine must have fewer unfinished Works than its limit.

The record names the machine as `submittedFrom`; no published text does. A release that does not know the field [refuses the record](../../../docs/operations/update.md).
