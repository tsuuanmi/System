---
summary: What a submission needs, its key, its tier, and the Memory it gets
covers: [packages/work/src/task.ts, packages/work/src/projects.ts]
related: ["[[packages/work/docs/workflows]]"]
---
# Submit a Work

Code: `admit` in `src/index.ts`. What `work.submit` takes:

- `development`, the default, needs `repository`, an approved workspace, and `ref`, by default `HEAD`: the base of the change. `investigate` and `operations` only read that commit.
- `review` needs `reviews`, the Work whose pull request is read.
- `research` needs `project`, unless it is a replay. For `brainstorm`, `project` is optional.

Only `development`, `investigate` and `operations` take `repository` and `ref`. A Worker for each step must be registered, and for a change the Check runner too.

The Task is an object with [the fields that the Workflow declares](../../../docs/operations/write-a-task.md#the-fields-of-each-workflow). `workflow`, `repository`, `ref`, `project`, `tier`, `key`, `replay`, `reports`, `item` and `topic` are parameters beside it.

## The item or the topic

[What a client has to say](../../../docs/operations/submit-and-follow.md#what-it-is-for) is held by `placeOf` in the [host](../../host/README.md), where the request of a client enters. A [Schedule](../../schedule/README.md) asks this package itself and is not held to it. `admit` calls it twice, in turn with every other admission:

1. once the key has no Work yet and the Project is known: the refusal of a request that does not say it;
2. as the last step before the record is written: a new item is put into the list. When the record cannot be written, it is taken out again. A Host killed between the two leaves the item without a Work.

The record holds the answer as `item` or `topic`, and `work.show` gives `item`. Neither is part of the request, but for the `topic` of a `research`: the same request with another item finds the first Work.

## The key

The ID of the Work is made from the key. A request sent again with its key finds its Work; another request with that key is refused. Without `key` the Host makes one from the request and the pinned commit: once the ref has moved, the same request makes a new Work.

`replay: <label>` runs the same Task on the same commit once more, as a Work of its own under each label. Nothing of it is pushed or posted. A review and a repair cannot be replays.

## The tier

- A `development` Work without `tier` gets `frontier`, or none when no Worker offers that for each step.
- With `repairs` it gets the tier of the last change on the pull request, which can be none.
- Without a tier a step runs the `standard` model of the Account.
- A tier that you name and nobody offers is refused.

## Project and Memory

A workspace is a Project. So is, for a Work that needs no repository and is no `review`, a name with only a directory `projects/<name>/` in the Host home (`DSH_HOME`). It is looked up at each admission, so it needs no setting and no restart, and is a directory itself, not a link. A refusal of an unknown name gives those there are, at most 50.

The Memory is `projects/<name>/memory.md`. The Host never writes one.

- A Work with a repository belongs to that Project. One without may name `project` for its Memory. A review has the Project of the Work it reads.
- The text is stored at admission, so a later edit reaches only later Works. At most 16 KiB is kept, and a line says how much was cut.
- A file that cannot be read refuses the submission.

`topic` is a lower-case slug of at most 100 characters. A `research` with one needs a `project`, and the same Task with another topic is another Work, or refused under the same `key`.

## From another machine

A session on [another machine](../../host/docs/other-machines.md) is held to more: it must have fewer unfinished Works than its limit, and a Work without a Project and some Workflows are refused.

The record names the machine as `submittedFrom`; no published text does. A release that does not know the field [refuses the record](../../../docs/operations/update.md).
