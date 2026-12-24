---
name: release
description: Use before merging a batch of pull requests into dev for a release, moving main, updating the installed Host or going back to an earlier release. Orders the steps, puts them to the operator as one question and names the document that owns each one.
---

# Release

The way from reviewed pull requests to the Host that runs them. Each step names
where its rule lives. [AGENTS.md](../../../AGENTS.md) wins where this skill
disagrees.

## 1. Ask once

Put the whole batch to the operator as one question, before the first merge:

- the pull requests, in merge order, each with what it changes for the operator
  and what is not proven yet;
- every pull request on `dev` since the last release that would go out with them,
  including those merged without asking under the [merge rule](../orchestration/SKILL.md#6-merge),
  which spares only the question about the merge; name each merged change whose
  stored data an older release cannot read;
- the trials still to run, with the limit of each (which Account, how many Works);
- when you stop: a red Check, a red run on macOS, a failed trial, an update that went back.

A yes covers the merges, `main` and `system update` for exactly that batch, and
going back when the new release fails. Ask again only when the batch changes: a
pull request joins, the head of one moves or a trial gives a result the question did
not foresee.
[Record the answer](../../../docs/operations/work-and-clients.md#record-an-operators-answer)
in `HANDOFF.md`, naming each pull request with its head commit and, once they are
merged, the release commit; and on each pull request of the batch.
Without a yes to the release, merge what was approved and stop at step 2.

## 2. Merge into `dev`

Squash-merge in the order you gave
([From a Work to `dev`](../../../docs/operations/work-and-clients.md#from-a-work-to-dev)).
A pull request that is not in the release waits until the release commit is fixed.
The release commit is the last merge of the batch. Its evidence is the `check` run
of that commit, not of the pull request's head:

```sh
gh api repos/<owner>/<repository>/commits/<commit>/check-runs --jq '.check_runs[] | "\(.name) \(.conclusion)"'
```

Start the tests on macOS on that commit too, at once, while it is the head of `dev`:
`gh workflow run macos.yml --ref dev`. The command above then shows the run as `macos`.
One that got no runner is started again, not counted as a failure
([the run on macOS](../../project.md#the-run-on-macos)). After three without a runner, or
while the workflow is not on `main` yet, go on without it and tell the operator that this
release is not proven on macOS; in the second case start it once `main` has moved.

Done when `check` says `success` for the full hash of the release commit, and `macos` too
unless it could not run. A local `pnpm check` adds nothing to a green run.

## 3. Rehearse that commit

- [Rehearse the release](../../../docs/operations/recovery-and-releases.md#rehearse-a-release-on-a-machine)
  on a Host of its own.
- [Open a copy of the store](../../../docs/operations/recovery-and-releases.md#open-a-copy-of-the-store)
  with it: `system update` tries the settings only.
- A change at a boundary with the outside needs its one real run
  ([evidence map](../../project.md#evidence-map)), within the limit the operator
  gave.

Note whether the release before can still read what this one writes: a new event
kind, Workflow or setting can close the way back
([Update and go back](../../../docs/operations/setup.md#update-and-go-back)).

## 4. Move `main`, update the Host

1. Move `main` to the release commit, never to the head of `dev`:
   `git push origin <commit>:refs/heads/main`. A push that is refused is a finding,
   not something to force.
2. Read `system host status`: the release that serves now is the one to go back to.
3. `system update --to <commit>`. It waits for unfinished Works by itself.
4. Add a setting that only the new release understands now, not before.

## 5. Look, then record

Done when each line holds:

- `system host status` has `ready: true`, a `root` that ends in the release commit
  and the Schedules it had before.
- A Work admitted after the update ended `succeeded`, a scheduled one or one you
  submit.
- `HANDOFF.md` names the release, the one to go back to and what stays unproven
  ([project notes](../../../docs/operations/coordinator-notes.md)).
- The store the Check opens is
  [remade from the release](../../../docs/operations/recovery-and-releases.md#remake-the-store-of-the-previous-release)
  that serves now, in a pull request to `dev`.
- The operator's overview page, where one exists, has a new version.
- The operator has one message: what is running, what it changes for them, and how
  far back they can go.

When the Host does not come up, `system update` has already gone back: report the
reason it printed. When it runs and misbehaves, go back with
`system update --to <previous commit>` and say so.
