---
summary: Which Project and Memory a Work gets, and what a submission from another machine needs
covers: [packages/work/src/task.ts, packages/work/src/projects.ts]
---
# Submit a Work

## The item or the topic

[What a client has to say](../../../docs/operations/submit-and-follow.md#what-it-is-for) is held by `placeOf` in the [host](../../host/README.md), where the request of a client enters. A [Schedule](../../schedule/README.md) asks this package itself and is not held to it. `admit` calls it twice, in turn with every other admission:

1. once the key has no Work yet and the Project is known: the refusal of a request that does not say it;
2. as the last step before the record is written: a new item is put into the list. When the record cannot be written, it is taken out again. A Host killed between the two leaves the item without a Work.

The record holds the answer as `item` or `topic`, and `work.show` gives `item`. Neither is part of the request, but for the `topic` of a `research`: the same request with another item finds the first Work.

## Project and Memory

A workspace is a Project. So is, for a Work that needs no repository and is no `review`, a name with only a directory `projects/<name>/` in the Host home (`DSH_HOME`). It needs no setting and no restart, and is no link.

The base commit is not pinned: when no branch holds it any more, git may remove it.

The Memory is `projects/<name>/memory.md`. The Host never writes one.

- A Work with a repository belongs to that Project. One without may name `project` for its Memory. A review has the Project of the Work it reads.
- The text is stored at admission, so a later edit reaches only later Works. At most 16 KiB is kept, and a line says how much was cut.
- A file that cannot be read refuses the submission.

`topic` is a lower-case slug of at most 100 characters. A `research` with one needs a `project`, and the same Task with another topic is another Work, or refused under the same `key`.

## From another machine

A session on [another machine](../../host/docs/other-machines.md) is held to more: it must have fewer unfinished Works than its limit, and a Work without a Project, some Workflows and a `key` that begins with `schedule/`, `reports/` or `flow/` are refused. Schedules and the [rounds of a Topic](../../research/docs/rounds.md) make the first and the last, and of a stored Work with `reports/` the key names the topic.

The record names the machine as `submittedFrom`; no published text does. A release that does not know the field [refuses the record](../../../docs/operations/update.md).
