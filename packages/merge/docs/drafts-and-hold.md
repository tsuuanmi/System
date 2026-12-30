---
summary: When the merge program merges a draft, and how the label hold keeps a pull request back from it
covers: [packages/merge/src/squash.ts, packages/merge/src/works.ts]
related: ["[[packages/merge/docs/what-a-run-does]]", "[[packages/gate/docs/what-it-cannot-tell]]"]
---
# Drafts and the label `hold`

Part of [merge](../README.md).

## Drafts

The Host opens pull requests as drafts. When the gate answers `merge` for one, or only the join is missing, the program asks the Host for its Works. It waits while the Work that opened it, a repair or a review of it runs, and when the Host does not answer. It finds that Work by the [name of the branch](../../work/docs/how-a-work-moves.md#branch-names).

**A draft that no Work of this Host opened waits** until a Coordinator marks it ready. One that is marked ready is not held to its Works, **also what is pushed later**.

After the comment it marks the draft ready, and merges. When it did not merge, the draft is a draft again, unless someone else changed the mark or the pull request is closed. It stays ready when the merge may still go through, the undo failed, or the run was stopped in between: make it a draft again.

## The label `hold`

A pull request with it is not judged, merged, joined or marked ready. The label is read again right before each of these writes and the comment; a draft that was marked before the label came is made a draft again.

**Put it on before you keep a pull request back**, and on one with a known fault or a noted correction, since the gate cannot tell these:

```sh
gh pr edit <number> --add-label hold
gh pr edit <number> --remove-label hold
```

The repository needs the label once: `gh label create hold`. When to put it on: [step 6 of the `orchestration` skill](../../../.agents/skills/orchestration/SKILL.md#6-merge).
