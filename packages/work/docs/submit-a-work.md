---
summary: Which Project and Memory a Work gets, what is read of a folder, and what a submission from another machine needs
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

- A Work with a repository belongs to that Project. A Workflow that only reads one, such as `investigate`, takes the `project` of a workspace in place of `repository`, and reads its `HEAD` or `ref`. Any other Work without a repository may name `project` for its Memory. A review has the Project of the Work it reads.
- The text is stored at admission, so a later edit reaches only later Works. At most 16 KiB is kept, and a line says how much was cut.
- A file that cannot be read refuses the submission.

`topic` is a lower-case slug of at most 100 characters. A `research` with one needs a `project`, and the same Task with another topic is another Work, or refused under the same `key`.

## A folder

A workspace [with `files`](../../../docs/operations/add-a-project.md#add-a-folder-that-is-only-read) is read as its files are at the admission. The Host copies those that match into a commit of a new repository, `folders/<project>-<id>.git` in the Host home, which only its account can open, and the Worker gets a checkout of that commit. `ref` is refused.

- Each Work has a repository of its own, with the files of its own admission and no others: git in its checkout gives no text that was deleted, changed or taken out of `files` before.
- **The text of a file that you changed or deleted stays in the Host home while a Work that was admitted with it is unfinished.** The Host removes the repositories that no unfinished Work needs at the next admission that reads a folder, also a refused one, and when it starts. To have them gone at once, restart the Host when these Works have ended. What a Worker read can also stay in its report, its log and the session files of its CLI, in the directory of its Account ([how long those are kept](../../runtime/docs/settings.md#only-an-account-of-claude-code)).
- A backup does not hold these repositories.
- The submission is refused, with the folder and the cause, when the folder, a directory in it or a file that matches cannot be read, when nothing matches, and when the files change each of the three times they are read. No earlier copy is read instead.
- The same files give the same commit, so a request without a `key` finds its Work while no file changed.

## From another machine

A session on [another machine](../../host/docs/other-machines.md) is held to more: it must have fewer unfinished Works than its limit, and a Work without a Project, some Workflows and a `key` that begins with `schedule/`, `reports/` or `flow/` are refused: Schedules, the command `reports` and the [rounds of a Topic](../../research/docs/rounds.md) make those.

The record names the machine as `submittedFrom`; no published text does. A release that does not know the field [refuses the record](../../../docs/operations/update.md).
