---
summary: What the gate reads, and each reason for the answer not-yet or ask
covers: [packages/gate/src/index.ts, packages/gate/src/changes.ts]
related: ["[[packages/gate/docs/reviews]]", "[[packages/gate/docs/listed-files]]", "[[packages/gate/docs/what-it-cannot-tell]]"]
---
# What an answer needs

Part of [gate](../README.md). Code: `src/index.ts`, `src/changes.ts`. The answer is `not-yet` while anything is missing, else `ask` when anything is to be asked, else `merge`.

## What is read

| From | What |
| --- | --- |
| GitHub, with `gh api` | The pull request, the tip of `dev`, the check runs and commit statuses of the head, its review threads and, when the head does not hold the newest `dev`, the [log of the job `check`](https://docs.github.com/en/rest/actions/workflow-jobs#download-job-logs-for-a-workflow-run) |
| git | The head and `dev`, fetched from `origin` into a temporary directory, and the change from the merge base |
| The Host | The `review` Works of the pull request that succeeded or still run, and the reviews that a `development` Work named by one of its commits [had by itself](../../work/README.md#review-and-repairs-inside-a-work), also one that failed for want of its fixed line. Of each: the head it reads, its Worker and its text |

A running `development` Work whose record has no address of a pull request yet, as when the answer to its opening was lost, is taken for one of this pull request. A comment on the pull request is not read.

## `not-yet`

It is answered when any of these lacks:

- The pull request is open.
- The check `check` ran on the head and succeeded, and so did every other check that ran there and every commit status. A check other than `check` that was skipped did not run. Of several runs of one name on the head only the newest counts, the one with the highest ID, whichever way it or an older one ended.
- The run of `check` covers the join with `dev`: the head holds the newest `dev`, or `dev` has since [the tested commit](#the-commit-of-dev-that-check-tested) changed no package (`packages/<name>/`) that the pull request changes too, nor what all packages share: the root `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `.nvmrc`, `scripts/` and `.github/`. The reason names the tested commit, and each package and file that made the run out of date.
- The head merges into the newest `dev` without a conflict, in any file, by git's own merge (`git merge-tree --write-tree`). When git cannot tell, there is no answer and the exit status is 1.
- No review thread is open.
- No `review` Work of the pull request is still running, whatever head it reads, since what a review of an earlier head names is heard too.
- No `development` Work that a commit of the pull request names still goes on [through its own review and repairs](../../work/README.md#review-and-repairs-inside-a-work).
- No [repair Work](#a-repair-that-holds-the-merge) of the pull request is still running or has still to push its commit.
- [The reviews](reviews.md) that the change needs are there, and none of the head names an important finding.

### A repair that holds the merge

The line names the repair Work.

| The repair | Holds the merge |
| --- | --- |
| Is still running | Yes |
| Succeeded, and no try to push its commit has ended | Yes |
| Succeeded, and every try to push failed | As long as the head is the commit the repair started from |
| Failed, was cancelled, ended without a commit, or a try pushed its commit | No |

After a failed push, `system work publish --work <id>` tries it again, which no timer does; the line says so. A refusal that lasts, as by a rule of the remote or for a login value, so holds the merge until the head moves, for example by a new repair. A Coordinator can still merge by hand.

Repairs are looked for among the running `development` Works, and the succeeded ones admitted since the first Work that the reviews and the commits of the pull request name.

## The commit of `dev` that `check` tested

A run of a pull request tests GitHub's [merge of the head into the base](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request) as it was then, also when a finished run is run again. `actions/checkout` writes that merge to the log of the job:

```text
<time>Z HEAD is now at <commit> Merge <head> into <base>
```

The command takes `<base>` from that line of the newest run of `check`. To read it yourself, look only in the checkout's part of the log: from the first `##[group]Run actions/checkout@<version>` to the next `##[group]Run `. The checkout runs before any code of the repository, so no test or script can write the line there. All jobs of the run test that one commit.

A head that holds the newest `dev` needs no log. Otherwise the answer is `not-yet`, with the reason, when the log:

- cannot be read: GitHub removes old logs, and a `gh` that does not know the flag `--allow-escape-sequences` cannot print one. `gh` 2.102.0 refuses a log without that flag, so the command passes it;
- has no such part, or no such line in it;
- names another head, or a base that is not a commit of `dev`.

## `ask`

It is answered when the evidence is there and any of these holds:

- The pull request goes into another branch than `dev`.
- A file or a part of a file [listed](listed-files.md) as asked changed. A listed file that was moved elsewhere is one that was removed.
- `pnpm-workspace.yaml` adds or raises a catalog entry or changes anything else, such as an `allowBuilds` answer. An entry that only left the catalog asks for nothing.
- `pnpm-lock.yaml` holds a package or a content it did not, or moves a package's dependency to another version, or another of its keys changed, such as `overrides`, `patchedDependencies` or `settings`. A workspace package that takes a version already in the lock file asks for nothing.
- A package's `scripts` changed.
- A `*.test.ts` file was removed, or another file under `packages/*/tests/` that held a test, or a new line of a test file [begins with a call that skips or isolates](listed-files.md#skipped-and-isolated-tests).
- [What a review names](reviews.md#what-a-review-names) is for the operator.
- A file is binary, or one of the package files above cannot be read.
