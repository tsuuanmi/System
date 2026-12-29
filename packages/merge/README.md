---
summary: Merges the ready pull requests into dev that need no question, one a run, or joins dev into one
related: ["[[packages/gate/README]]", "[[packages/ui/README]]", "[[docs/architecture/work-and-pull-request]]"]
---
# merge

One command that merges the pull requests into `dev` for which no question is needed. One run is one pass over them; a timer starts the next.

## How it works

```sh
node ~/.system/current/packages/merge/bin/merge.ts [--merge] <checkout>
```

`<checkout>` is a clone of the repository. The command needs what [the gate needs](../gate/README.md#how-it-works). With `--merge` it also needs Linux, for the lock, and a `gh` whose account may comment, merge and push to the branches.

1. It asks the [gate](../gate/README.md) about each ready pull request, the lowest number first.
2. It squash-merges the first that may be merged.
3. When nothing was merged, it joins the newest `dev` into the first that needs only that.
4. It prints one line for each.

## Contract

- Without `--merge` it writes nothing to GitHub. **Only the operator [turns `--merge` on](docs/what-a-run-does.md#turn-merging-on-and-off).**
- The gate of the same release decides, never one of `dev`, the checkout or a pull request. So a changed rule acts only after a release.
- A run merges one pull request at most, or joins `dev` into one, and neither unless `check` succeeded on the newest `dev`.
- A draft is never touched, and a pull request from another repository never written to.
- [Each head is tried once](docs/what-a-run-does.md#a-head-that-was-tried): the comment is written before the merge.
- A merge or join is only of the head that was judged.

## Find what you need

| You want to | Read |
| --- | --- |
| Read its lines, or free a pull request it tried | [What a run does](docs/what-a-run-does.md) |
| Start it, turn merging on or off, or stop it | [Run it from a timer](docs/what-a-run-does.md#run-it-from-a-timer) |

## Code

`bin/merge.ts` is the command, `src/index.ts` one run with its lines and time limits. `tests/merge.test.ts` holds both.

Test it: `node --test packages/merge/tests/*.test.ts`.

## Connected

It locks, comments and merges with the code of the [command of `ui`](../ui/docs/merge-command.md). Why: [Work and pull request](../../docs/architecture/work-and-pull-request.md).
