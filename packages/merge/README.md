---
summary: Merges the pull requests into dev that need no question, drafts too, one a run, or joins dev into one, and starts CI for those that lack only that
---
# merge

## How it works

```sh
node ~/.system/current/packages/merge/bin/merge.ts [--merge] <checkout>
```

`<checkout>` is a clone of the repository. The command needs what [the gate needs](../gate/README.md#how-it-works). With `--merge` it also needs Linux, for the lock, and a `gh` whose account may comment, merge and push to the branches.

1. It asks the [gate](../gate/README.md) about each open pull request, a draft or not, the lowest number first, and last the drafts that [would wait for their Works](docs/drafts-and-hold.md#drafts).
2. It squash-merges the first that may be merged, and marks a draft ready just before.
3. When nothing was merged, it [starts CI](docs/drafts-and-hold.md#the-mark-that-starts-ci) for each that lacks only a run of `check`, also when the operator is asked about it.
4. Then it joins the newest `dev` into the first that needs only that.

## Contract

- Without `--merge` it writes nothing to GitHub. **Only the operator [turns `--merge` on](docs/what-a-run-does.md#turn-merging-on-and-off).**
- The gate of the same release decides, never one of `dev`, the checkout or a pull request. So a changed rule acts only after a release.
- A run merges one pull request at most, or joins `dev` into one, and may start the CI of several; none of these unless `check` succeeded on the newest `dev`.
- A draft is merged, joined or marked ready only when the Work that opened it and every repair and review Work of it [have ended, and a review of it succeeded or was not asked for](docs/drafts-and-hold.md#drafts). One that was ready until [a start of CI](docs/drafts-and-hold.md#the-mark-that-starts-ci) was cut short needs no such Work or review to be marked again, but waits for a Work of it that runs.
- One with [the label `hold`](docs/drafts-and-hold.md#the-label-hold), or from another repository, is never written to.
- [Each head is tried once](docs/what-a-run-does.md#a-head-that-was-tried): the comment is written before the merge.

## Find what you need

| You want to | Read |
| --- | --- |
| Keep a pull request back | [The label `hold`](docs/drafts-and-hold.md#the-label-hold) |
| Know when it starts CI, and what the mark means afterwards | [The mark that starts CI](docs/drafts-and-hold.md#the-mark-that-starts-ci) |
| Read its lines, or free a pull request it tried | [What a run does](docs/what-a-run-does.md) |
| Start it, turn merging on or off, or stop it | [Run it from a timer](docs/what-a-run-does.md#run-it-from-a-timer) |
