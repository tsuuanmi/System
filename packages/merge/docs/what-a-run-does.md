---
summary: What one run of the merge program does, in which order, within which time, and what it cannot tell
covers: [packages/merge/src/index.ts]
related: ["[[packages/merge/docs/read-a-run]]", "[[packages/gate/docs/what-it-cannot-tell]]", "[[packages/ui/README]]"]
---
# What a run does

Part of [merge](../README.md). Code: `src/index.ts`.

1. **Lock.** With `--merge` it takes the lock of the merges of the repository, the one that [`bin/approve.ts`](../../ui/README.md#merge-what-the-operator-approved) takes, and holds it to its end. So neither merges while the other works. It waits up to 120 seconds, then ends and has written nothing.
2. **`dev`.** It reads `check` on the newest `dev`. Unless it succeeded, nothing is merged and nothing joined.
3. **Judge.** It asks the gate about each ready pull request into `dev` that is not from another repository, the lowest number first, and reads whether a run [tried the head](read-a-run.md#a-head-that-was-tried) that the gate judged.
4. **Merge.** The first that may be merged and whose head no run tried is merged at once.
   - The pull request and `check` on `dev` are read again.
   - A comment names this program, the head and the `met:` lines.
   - The squash merge has the head as its condition.
   - One that changed since the gate answered, or whose merge GitHub refused, is passed over for the next number.
   - A merge starts a new `check` on `dev`, so after it, or when its outcome is not known, nothing more is merged or joined in this run.
5. **Join.** When nothing was merged, it joins the newest `dev` into the lowest number that needs only that, with GitHub's [update-branch](https://docs.github.com/en/rest/pulls/pulls#update-a-pull-request-branch) and the expected head. One that changed, or that GitHub refused with status 422, is passed over for the next number.

It joins none:

- while the head of another ready pull request into `dev` is a merge commit whose `check` has not run or still runs, unless this run found that head tried: that join is not to go out of date;
- after the time for judging;
- into a head branch named `main` or `dev`, because the join is a commit on that branch.

## The ready mark

The Host opens pull requests as drafts, and a draft is never touched, only counted. The mark gives a pull request to the program, also for what is pushed later. What a Coordinator says with it, and what stays with them, is in [step 6 of the `orchestration` skill](../../../.agents/skills/orchestration/SKILL.md#6-merge). A pull request from another repository is never written to and holds no join back: its author can mark it ready.

## How long it takes

| What | At most |
| --- | --- |
| `git` | 30 seconds |
| Each call of `gh` | 60 seconds |
| Each run of the gate | 120 seconds |
| Judging | 8 minutes. After that no further pull request is judged; each of the rest gets a line that says so |
| The run | 15 minutes, then it stops where it is |

At its end, or on SIGTERM, SIGINT or SIGHUP, it kills the processes it started. A gate that is killed can leave its directory `system-gate-objects-*` in the temporary directory.

## What it cannot tell

- What [the gate cannot tell](../../gate/docs/what-it-cannot-tell.md), but for what the ready mark says.
- Who marked a pull request ready, and at which head. A tool that opens one from a branch of the repository without the draft state has given it to the program.
- The order in `HANDOFF.md`, and a group that shares one CI run: it goes by the number.
- Whether a joined pull request will ever get its run of `check`. One that never does holds every other join until it is a draft or closed.
- Which `dev` a run of `check` tested, when the gate cannot tell. It joins nothing then; a Coordinator does.
- Whether a merge or join whose answer was lost went through. It says so, does nothing more in that run, and the next run reads GitHub anew: it leaves a head that was tried, and joins one that still needs it.
- Pull requests before the newest 1000 open ones.
- A merge made in another way: the lock holds only this program and `approve.ts`, on one machine.
