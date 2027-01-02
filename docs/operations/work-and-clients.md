---
summary: How to prove, review, publish and merge the result of a Work, and record an operator's answer
---
# Use System through a client

The [gate](../../packages/gate/README.md) asks the operator about a change of these sections.

## Record an operator's answer

At once, with date, time and zone and the operator's own words, of which a comment quotes only what may be published:

| Answer to | Recorded in | It names |
| --- | --- | --- |
| A merge, also of a batch | A comment on each pull request from the Coordinator's account, whose first line is `**Coordinator (model name)**` | The head commit |
| A release | `handoff.md`, beside those comments | The commit; for a [batch](../../.agents/skills/release/SKILL.md#1-ask-once), each head, then the release commit |
| A standing rule | `coordinator.md` | What the rule covers |
| Any other question | Its item, with [`todo_answer`](list-of-the-work.md#ask-the-operator) | What was asked: the record has it |
| Anything else | `handoff.md` | What was asked |

A merge, a release or a standing rule that was asked with `todo_ask` is answered there too, first. That record is what a client says, and never stands for the one in this table.

**An answer holds for exactly its subject**, also for the next Coordinator. A yes is no yes to another pull request, commit or step. Ask again when it is not recorded so, and when the head has moved, unless a standing rule covers that. One the operator refused is asked again before any merge, whatever a standing rule allows.

## Prove the result

1. **Read the diff** of `candidate` against each criterion, and open the evidence. For a text, open the sources that carry the decision: no check judges whether they support the claim.
2. **Read the review.** Ask for one only for a head without [those it needs](../../packages/gate/docs/conditions.md#the-review), as after a repair or a commit by hand.
3. **Leave the whole Check to the Host and CI**; without CI, run it on the join.
4. **Repair the Work that owns the pull request**, once for the findings of all reviews of the head: a `development` Task with `repairs: <original work id>` and the same `repository`, without `ref` or `branch`. Without a pull request, submit a new Task with this `ref`: the branch; if the Check failed, `candidate.commit`; if only the Attempt kept a change, its `change.commit`; else the original `base.commit`. Push such a commit to a branch of the remote first when it [was never pushed](../../packages/work/docs/publish.md#what-refuses-it).

A fault older than the change and not made worse by it is work of its own; when reviews differ on that, it is an important finding.

## From a Work to `dev`

The Host opens a draft of the candidate that passed, has it reviewed unless the Task says `none`, and sends important findings back to the writer, at most twice. A Work with one left ends `failed` and keeps its branch and pull request. A paraphrase of the Memory is not caught.

1. **If publishing failed**, fix [the cause](../../packages/work/docs/publish.md#what-refuses-it) and run `system work publish --work <id>`. A change published so gets no review by itself.
2. **Post your own review**, signed so, with what ran for real and each test deleted, skipped, loosened or isolated.
3. **Repair** what is left, once the Work has ended. It pushes to the same branch, never by force. Before you ask for a review of the new head, wait until `publication.attempts` has an entry that did not fail.
4. **[Start CI](#start-ci)** when only its run is missing, and wait for it.
5. **Merge**, or leave it to the [merge program](../../packages/merge/README.md), when the gate answers `merge` and [nothing else holds it back](../../.agents/skills/orchestration/SKILL.md#6-merge), or the operator said yes: squash-merge. When GitHub refused, make it a draft again; before the next try, mark it ready, which [starts CI](#start-ci) anew, and wait for it. Delete the branch only after `gh pr view <number> --json state` says `MERGED`: an open pull request without its branch is closed.

### Start CI

The workflows `check` and `docs` run for a pull request only when it is marked ready, not when it is opened or pushed to. A head on which `check` did not succeed is refused by the gate and by the git host.

```sh
gh pr ready <number>
```

For one that is ready already, as after a push, or when `docs` has to read a changed text of the pull request:

```sh
gh pr ready <number> --undo
gh pr ready <number>
```

The merge program does not [wait for the Works](../../packages/merge/docs/drafts-and-hold.md#drafts) of one that is marked ready: put `hold` on it first when it is not to be merged yet.

### Join the newest `dev`

When the run of `check` is out of date, for the next pull request, before the operator approves a head, and while no Work or repair of it runs or has to push:

```sh
gh api -X PUT repos/<owner>/<repository>/pulls/<number>/update-branch -f expected_head_sha=<head>
```

Then [start CI](#start-ci) for the new head. Never close and reopen, rebase or force-push for a run, nor push to `dev`.

### Share one run of CI

Two to four ready pull requests, those of a merge order first and in its order:

1. For each, `check` succeeded on its head, the gate misses only a newer run, and what it asks has the operator's yes.
2. Squash their heads onto a branch of the newest `dev`, in that order, without a conflict. Open a draft with their `Docs-Unchanged` lines, put the [label `hold`](../../packages/merge/docs/drafts-and-hold.md#the-label-hold) on it, then [start CI](#start-ci) for it. Close it afterwards, never merge it.
3. Green: squash-merge them in that order, without waiting for `check`; a red one stops the rest. Red: merge nothing and split the group.
4. When a head, or `dev` by another merge, moved, begin again.

### Clear a conflict with `dev`

1. In a scratch worktree at the remote head, merge the newest `dev`. Never rebase or force-push.
2. Resolve what both sides only added, moved or renamed. A choice about behaviour goes to a repair Work first, naming both changes.
3. Run the typecheck and the [affected tests](../../.agents/project.md#commands) of what both sides changed. `git grep` each name that either side added, renamed or removed.
4. Push, and [start CI](#start-ci) when only its run is missing. The `context` of its next review names each side's added rule.

## Ask for a review

`system work submit --workflow review --task review.yml` takes `title`, `reviews: <work id>` and maybe `context`, without repository or ref. A second review of the same head needs a `--key` of its own. At least two Accounts offer [`review.finding`](add-an-account.md#choose-which-steps-it-takes), or one that never writes.

`system work show --work <id>` names the reviewer and the `result`, which `system artifact read --artifact <result>` opens. A `context` that names the last head read whole and its findings lets the reviewer read only what changed since.
