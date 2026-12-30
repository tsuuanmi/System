---
<<<<<<< HEAD
summary: Merges the pull requests into dev that need no question, drafts too, one a run, or joins dev into one
related: ["[[packages/gate/README]]", "[[docs/architecture/work-and-pull-request]]"]
=======
summary: Merges the ready pull requests into dev that need no question, one a run, or joins dev into one
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
---
# merge

One command that merges the pull requests into `dev` for which no question is needed. One run is one pass over them; a timer starts the next.

## How it works

```sh
node ~/.system/current/packages/merge/bin/merge.ts [--merge] <checkout>
```

`<checkout>` is a clone of the repository. The command needs what [the gate needs](../gate/README.md#how-it-works). With `--merge` it also needs Linux, for the lock, and a `gh` whose account may comment, merge and push to the branches.

1. It asks the [gate](../gate/README.md) about each open pull request, a draft or not, the lowest number first, and last the drafts that [would wait for their Works](docs/drafts-and-hold.md#drafts).
2. It squash-merges the first that may be merged, and marks a draft ready just before.
3. When nothing was merged, it joins the newest `dev` into the first that needs only that.
4. It prints one line for each.

## Contract

- Without `--merge` it writes nothing to GitHub. **Only the operator [turns `--merge` on](docs/what-a-run-does.md#turn-merging-on-and-off).**
- The gate of the same release decides, never one of `dev`, the checkout or a pull request. So a changed rule acts only after a release.
- A run merges one pull request at most, or joins `dev` into one, and neither unless `check` succeeded on the newest `dev`.
- A draft is merged or joined only when the Work that opened it and every repair and review Work of it [have ended, and a review of it succeeded](docs/drafts-and-hold.md#drafts).
- One with [the label `hold`](docs/drafts-and-hold.md#the-label-hold), or from another repository, is never written to.
- [Each head is tried once](docs/what-a-run-does.md#a-head-that-was-tried): the comment is written before the merge.
- A merge or join is only of the head that was judged.

## Find what you need

| You want to | Read |
| --- | --- |
| Keep a pull request back | [The label `hold`](docs/drafts-and-hold.md#the-label-hold) |
| Read its lines, or free a pull request it tried | [What a run does](docs/what-a-run-does.md) |
| Start it, turn merging on or off, or stop it | [Run it from a timer](docs/what-a-run-does.md#run-it-from-a-timer) |
<<<<<<< HEAD

## Code

| Path | Holds |
| --- | --- |
| `bin/merge.ts` | The command |
| `src/index.ts` | One run, with its lines and time limits |
| `src/works.ts` | Whether the Works of a draft have ended, and a review succeeded |
| `src/squash.ts` | One merge: comment, ready mark, merge call, and the way back |
| `src/programs.ts` | The processes it starts, the lock, what GitHub and the gate say |

`tests/merge.test.ts` holds all of them.

Test it: `node --test packages/merge/tests/*.test.ts`.

## Connected

It runs the [gate](../gate/README.md) and asks the Host through [api](../api/README.md). Why: [Work and pull request](../../docs/architecture/work-and-pull-request.md).
=======
>>>>>>> 2d508ac17e1c80ce107360ccbf72576d1383aee8
