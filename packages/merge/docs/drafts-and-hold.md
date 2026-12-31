---
summary: When the merge program merges a draft, and how the label hold keeps a pull request back from it
covers: [packages/merge/src/squash.ts, packages/merge/src/works.ts]
---
# Drafts and the label `hold`

## Drafts

The Host opens pull requests as drafts. When the gate answers `merge` for one, or only the join is missing, the program asks the Host for its Works. It waits while the Work that opened it, a repair or a review of it runs, and when the Host does not answer. It finds that Work by the name of the branch, and the record has to say that it opened this pull request. One that the Host only found there, also its own when the git host's answer to the opening was lost, counts as opened by no Work.

**A draft that no Work of this Host opened, or of which no review succeeded, waits** until a Coordinator marks it ready. A review succeeded when the Work that opened the draft did, with the review in it or none asked for, or a `review` Work of the pull request did, whatever head it read. One that is marked ready is not held to its Works, **also what is pushed later**.

When a merge did not go through, the draft is made a draft again. It stays ready when the merge may still go through, the undo failed, or the run was stopped in between: make it a draft again yourself.

## The label `hold`

A pull request with it is not judged, merged, joined or marked ready. The label is read again after the gate answered, and right before each of these writes and the comment; a draft that was marked before the label came is made a draft again.

**Put it on before you keep a pull request back**, on a draft while its Work still runs, and on one with a known fault or a noted correction, since the gate cannot tell these:

```sh
gh pr edit <number> --add-label hold
gh pr edit <number> --remove-label hold
```

The repository needs the label once: `gh label create hold`. **Make it, and put it on each draft that is to wait, before the update** to a release that starts the merging of drafts: the first run after it can merge them. When to put it on: [step 6 of the `orchestration` skill](../../../.agents/skills/orchestration/SKILL.md#6-merge).
