---
summary: Merges the ready pull requests into dev that need no question, one a run, or joins dev into one
related: ["[[packages/gate/README]]", "[[packages/ui/README]]", "[[docs/decisions/ADR-0010-task-and-pull-request]]"]
---
# merge

One command that merges the pull requests into `dev` for which no question is needed, so that no session has to stay open to join `dev`, wait for CI and merge. One run is one pass over the open pull requests, then it ends; a timer starts the next.

## How it works

```sh
node ~/.system/current/packages/merge/bin/merge.ts [--merge] <checkout>
```

`<checkout>` is a clone of the repository, whose `origin` is it on `github.com`. The command needs what [the gate needs](../gate/README.md#how-it-works). With `--merge` it also needs Linux, for the lock, and a `gh` whose account may comment, merge and push to the branches.

1. It asks the [gate](../gate/README.md) about each ready pull request, the lowest number first.
2. The first that may be merged gets a comment and is squash-merged.
3. When nothing was merged, it joins the newest `dev` into the lowest number that needs only that.
4. It prints one line for each ready pull request, with the reason.

## Contract

- Without `--merge` it prints what it would do and writes nothing to GitHub. **Only the operator turns `--merge` on**, on a release [that allows it](docs/run-it-from-a-timer.md#turn-merging-on-and-off).
- The gate beside this program in the same release decides. One that `dev`, the checkout or a pull request holds is not run, so a changed rule acts only after a release.
- It merges at most one pull request a run, or joins `dev` into at most one, and neither unless `check` succeeded on the newest `dev`.
- A draft is never touched, and a pull request from another repository never written to.
- [Each head is tried once](docs/read-a-run.md#a-head-that-was-tried): the comment is written before the merge.
- The head is a condition of the merge and of the join.

## Find what you need

| You want to | Read |
| --- | --- |
| Know what one run does, how long it takes and what it cannot tell | [What a run does](docs/what-a-run-does.md) |
| Read a line or the exit status, or free a pull request that a run tried | [Read what a run says](docs/read-a-run.md) |
| Start it, turn merging on or off, or stop it | [Run it from a timer](docs/run-it-from-a-timer.md) |

## Code

| Path | Holds | Held by |
| --- | --- | --- |
| `bin/merge.ts` | The command | `tests/merge.test.ts` |
| `src/index.ts` | One run, its lines and its time limits | `tests/merge.test.ts` |

Test it: `node --test packages/merge/tests/*.test.ts`. The command runs as a child process, with stand-ins for GitHub and the gate. One test runs the real gate, and the lock is tested beside the real `approve.ts`. No test calls GitHub.

## Connected

Started by a timer that the operator writes. The lock, the comment and the merge itself are done by `@system/ui/approve`, the code of the [command of `ui`](../ui/README.md#merge-what-the-operator-approved). Why: [ADR-0010](../../docs/decisions/ADR-0010-task-and-pull-request.md).
