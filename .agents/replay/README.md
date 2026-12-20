# The replay set

Recorded Tasks, each with the commit it started from, that a Coordinator runs again as a [Replay](../../GLOSSARY.md): a Work that is never published and is counted apart, by label, in `system work report`. A replay serves the three uses the [Plan](../../PLAN.md) names:

- **Rehearse a release**: a Host booted from the commit to release carries an entry, as one way to [rehearse it](../../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine).
- **Compare** when a Worker's instructions or model change: the same entries under two labels, side by side in `replays`.
- **Matched tasks** of a later checkpoint: the same Tasks on the same commits, before and after.

Each file is one Task, as it was submitted. A replay starts from the base commit in the table, not from `HEAD`.

| Entry | Workflow | Base commit | What the Work that first carried it took | Why it is in the set |
| --- | --- | --- | --- | --- |
| [`keep-a-blocked-change`](keep-a-blocked-change.yml) | `development` | `301131ed4a89654bea32b20953240eb0be0899d9` | 7.1 minutes of one Worker, 3.08 M input tokens | It changes the controller and a test of the Host, and a real Work had lost its change to that defect. |
| [`rehearse-a-release`](rehearse-a-release.yml) | `development` | `301131ed4a89654bea32b20953240eb0be0899d9` | 1.6 minutes, 0.16 M input tokens | It changes documents only, and its criteria are met or missed by what the text says. |
| [`write-a-task`](write-a-task.yml) | `development` | `ed4a9ed190883a37e7c5f5873559334e406a9f33` | 1.5 minutes, 0.16 M input tokens | An independent review then found what its Worker had missed. |

## Run an entry and read the result

Submit one entry as a replay, from a checkout of the repository the Host approved (`<label>` is a slug, such as `opus-2026-12`; `<entry>` and `<base commit>` are the row of the table):

```sh
system work submit --workflow development --repository <repository> --ref <base commit> --replay <label> --task - < .agents/replay/<entry>.yml
```

Read the report, and compare labels in its `replays`:

```sh
system work report [--since <time>] [--until <time>]
```

The same entry with the same label is the same Work; a new label runs it again. A replay is a Work like any other, with its [recorded branch](../../packages/work/README.md#branch-names) in the repository (the Task's `branch` with its Work suffix, or `system/<work id>` without it), but no branch is pushed and no pull request is opened.

## Add an entry

A defect that escaped a review adds its Task to the set, by a pull request: the Task file as it was submitted, and a row of the table. The base commit of an entry is a commit of `dev`: a Task that started from the branch of a pull request cannot be replayed once that branch is squashed.
