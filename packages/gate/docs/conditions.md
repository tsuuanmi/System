---
summary: What the gate reads, and each reason for the answer not-yet or ask
covers: [packages/gate/src/index.ts, packages/gate/src/changes.ts]
related: ["[[packages/gate/docs/reviews]]", "[[packages/gate/docs/listed-files]]", "[[packages/gate/docs/what-it-cannot-tell]]"]
---
# What an answer needs

Part of [gate](../README.md). The answer is `not-yet` while anything is missing, else `ask` when anything is asked, else `merge`.

## `not-yet`

Unless all of these hold:

- The pull request is open, and no review thread is.
- The check `check`, every other check that ran on the head and every commit status succeeded. Only `check` may not be skipped. Of several runs of one name the newest counts.
- The run of `check` covers the join with `dev`: the head holds the newest `dev`, or since [the tested commit](#the-commit-of-dev-that-check-tested) `dev` changed no package that the pull request changes too, nor what all packages share: the root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `biome.json`, `.nvmrc`, `scripts/` and `.github/`.
- Git merges the head into the newest `dev` without a conflict.
- No `review` Work of any head of it still runs.
- No `development` Work that a commit of the pull request names still goes on [through its own review and repairs](../../work/docs/development.md).
- No [repair Work](#a-repair-that-holds-the-merge) of it still runs or has still to push its commit.
- [The reviews](reviews.md) that the change needs are there, and none of the head names an important finding.

### A repair that holds the merge

It holds while it runs, then until a try to push its commit has ended. When every try failed, it holds while the head is the commit the repair started from. One that failed, was cancelled or ended without a commit holds nothing.

No timer repeats a failed push: run `system work publish --work <id>`. When the refusal lasts, submit a new repair, or merge by hand without that commit.

## The commit of `dev` that `check` tested

A run tests GitHub's [merge of the head into the base](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) as it was then, also when a finished run is run again. `actions/checkout` writes that merge to the log of the job:

```text
<time>Z HEAD is now at <commit> Merge <head> into <base>
```

To read `<base>` yourself, look only between the first `##[group]Run actions/checkout@<version>` and the next `##[group]Run `: code of the repository writes the later parts and could forge the line.

When the head does not hold the newest `dev` and the log gives no such commit, the answer is `not-yet`. GitHub removes old logs, and `gh` has to know the flag `--allow-escape-sequences`.

## `ask`

When nothing is missing and any of these holds:

- The pull request goes into another branch than `dev`.
- A file or part [listed as asked](listed-files.md#asked) changed or was moved away.
- `pnpm-workspace.yaml` changed, but for an entry that only left the catalog.
- `pnpm-lock.yaml` holds a new package or content, moves a dependency to another version, or changed another key, such as `overrides`.
- A package's `scripts` changed.
- A `*.test.ts` file was removed, or another file under `packages/*/tests/` that held a test, or a new line [begins with a call that skips or isolates](listed-files.md#skipped-and-isolated-tests).
- [What a review names](reviews.md#what-a-review-names) is for the operator.
- A file is binary, or a package file named above cannot be read.
