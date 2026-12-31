---
summary: When the merge program merges a draft or marks it ready to start CI, and how the label hold keeps a pull request back from it
covers: [packages/merge/src/squash.ts, packages/merge/src/start.ts, packages/merge/src/works.ts]
---
# Drafts and the label `hold`

## Drafts

The Host opens pull requests as drafts. When the gate answers `merge` for one, or only the join or the run of `check` is missing, the program asks the Host for its Works. It waits while the Work that opened it, a repair or a review of it runs, and when the Host does not answer. It finds that Work by the name of the branch, and the record has to say that it opened this pull request. One that the Host only found there, also its own when the git host's answer to the opening was lost, counts as opened by no Work.

**A draft that no Work of this Host opened, or of which no review succeeded, waits** until a Coordinator marks it ready. A review succeeded when the Work that opened the draft did, with the review in it or none asked for, or a `review` Work of the pull request did, whatever head it read. One that is marked ready is not held to its Works, **also what is pushed later**.

When a merge did not go through, the draft is made a draft again. It stays ready when the merge may still go through, the undo failed, or the run was stopped in between: make it a draft again yourself.

## The mark that starts CI

When the gate misses only the run of `check` on the head, the program marks the draft ready, which starts each workflow that runs at `ready_for_review`. For a head that does not hold the newest `dev` the gate has a second `missing:` line, that no run covers the join: the same run mends it. The program does so with `ask:` lines too, so that the operator is asked about a head with its CI. One that is ready already it makes a draft and then ready again.

- **A draft** is marked only when it [may be merged](#drafts). **Any other `missing:` line, the label `hold`, another repository, another base and a `dev` that is not green** keep any back. Nothing is started once a run of `check` is on the head or its workflow is queued or runs, nor in a run that merged.
- **When a ready one was made a draft and cannot be marked ready again**, at the second try either, the line says so: mark it ready yourself. A later run treats it as any other draft.
- **When no run of `check` comes**, each run of the program starts it again: put `hold` on it.

**This mark stays**, since a new mark at the merge would start CI again. So a later head of the same pull request is one of a ready one: the program no longer waits for its Works. The gate still holds it while a repair or a review of it runs, and asks for [a review of the new head](../../gate/docs/conditions.md#the-review) where one is needed.

## The label `hold`

A pull request with it is not judged, merged, joined or marked ready. The label is read again after the gate answered, and right before each of these writes and the comment; a draft that was marked before the label came is made a draft again.

**Put it on before you keep a pull request back**, on a draft while its Work still runs, and on one with a known fault or a noted correction, since the gate cannot tell these:

```sh
gh pr edit <number> --add-label hold
gh pr edit <number> --remove-label hold
```

The repository needs the label once: `gh label create hold`. **Make it, and put it on each draft that is to wait, before the update** to a release that starts the merging of drafts: the first run after it can merge them. When to put it on: [step 6 of the `orchestration` skill](../../../.agents/skills/orchestration/SKILL.md#6-merge).
