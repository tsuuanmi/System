---
summary: How the gate picks its answer, when a repair holds a merge, and which commit of dev the check tested
covers: [packages/gate/src/index.ts, packages/gate/src/changes.ts]
related: ["[[packages/gate/docs/reviews]]", "[[packages/gate/docs/listed-files]]", "[[packages/gate/docs/what-it-cannot-tell]]"]
---
# What an answer needs

Part of [gate](../README.md). The answer is `not-yet` while anything is missing, else `ask` when anything is asked, else `merge`. The command prints one `missing:` or `ask:` line for each reason.

## A repair that holds the merge

A repair Work of the pull request holds the merge while it runs, then until a try to push its commit has ended. When every try failed, it holds while the head is the commit the repair started from. One that failed, was cancelled or ended without a commit holds nothing.

No timer repeats a failed push: run `system work publish --work <id>`. When the refusal lasts, submit a new repair, or merge by hand without that commit.

## The commit of `dev` that `check` tested

A run tests GitHub's [merge of the head into the base](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) as it was then, also when a finished run is run again. `actions/checkout` writes that merge to the log of the job:

```text
<time>Z HEAD is now at <commit> Merge <head> into <base>
```

To read `<base>` yourself, look only between the first `##[group]Run actions/checkout@<version>` and the next `##[group]Run `: code of the repository writes the later parts and could forge the line.

When the head does not hold the newest `dev` and the log gives no such commit, the answer is `not-yet`. GitHub removes old logs, and `gh` has to know the flag `--allow-escape-sequences`.
