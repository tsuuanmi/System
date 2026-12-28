---
summary: How to follow research on one Topic on a pull request, or read results as files in a repository of your own
related: ["[[docs/operations/ask-for-research]]", "[[docs/operations/execution-and-portability]]", "[[packages/reports/README]]"]
---
# Follow research on a round

Research on one Topic, asked by a Schedule one Question a Work, is followed on one pull request: a Round. A Topic that serves a decision is closed when the decision is taken; one that watches something System depends on stays open.

**First:** a workspace with a `pullRequest` destination. The Host refuses a round without `project` or without that destination.

1. Open the round as any pull request to the workspace's base, for example one that holds the topic and its Questions.
2. Give its number as `round` in the Topic's [Schedule settings](execution-and-portability.md#schedule-as-a-coordinator), with `project` naming the workspace. Put the Questions in `<Host home>/projects/<project>/schedules/<name>/`; the Host writes the Round into each Task. For a hand submission, put `round` in the submitted Task.
3. Read the comment the Host posts when a Work succeeds: the result, with the Artifact IDs of the Task and of each step's output. `system artifact read --artifact <id>` opens them on the Host that ran the Work. A result too long for a comment is cut after a note that names its Artifact ([what the comment holds](../../packages/work/README.md#investigate-and-research)).

`work show` gives the comment's address. **No comment came:** if the pull request was closed, reopen it and run `system work publish --work <id>`.

The pull request may be public, and so is the comment then. The Host opens no pull request, commits nothing and never merges it: read it for its findings.

## Results in a repository of your own

To read the results of many Topics as files, on one pull request a Topic, in a private repository that is no workspace of the Host:

1. List the repository in `reports.yml` in the Host home ([settings](../../packages/reports/README.md)).
2. Name the Questions `<topic>--<question>.yml`.
3. Run the [`reports` command](../../packages/reports/README.md#run-it) from a timer.
4. Read the pull request, edit it outside the markers if you like, and merge or close it yourself.
