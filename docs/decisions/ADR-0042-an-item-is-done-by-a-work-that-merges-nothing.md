---
id: ADR-0042
type: decision
status: accepted
date: 2026-12-11
summary: "An Item is also done when a Work of it succeeded on a Workflow with no effect step; the Task of an Item gets the result Artifacts of the Items it comes after that are done that way."
related: [ADR-0002, ADR-0033, ADR-0041]
---

# An Item is done by a Work that merges nothing

Settled by the operator on 2026-12-11 (Intent `63c001471aba`). Not built yet: Items `i-12` and `i-13` carry it out.

## Context

A research of 10 to 20 searches is 10 to 20 Items with `workflow: investigate`, each a small Work that writes a
report and its sources, and one Item after them that merges the reports. An Item is done when a Work of it was
merged, or ended Satisfied ([ADR-0033](ADR-0033-items-are-schema-files.md) decision 3). An `investigate` Work
merges nothing, so its Item is never done: the Item after it stays Blocked, and a Pass carries the first out
again. The Task of an Item holds the Item and its Intent, and nothing of another Item: the merging Item could
read the reports only if a caller added their Artifact IDs by hand.

## Decision

1. **A Work that merges nothing can finish an Item.** An Item is also done when a Work of it succeeded and the
   Workflow that Work pinned has no effect step. Its result is the Artifacts of the Work's result, not a commit, so
   it has nothing to release. The Work record gets no new key for it: the previous release refuses a record with a
   key it does not know, so the Host reads it from the events (no effect was intended and no step was skipped).
   A Workflow with no effect step in which a step was skipped therefore does not finish its Item.
2. **The Host joins the results.** When a Task is made for an Item, the result Artifacts of each Item it comes
   after that is done by decision 1 are added to the Task's context, and the Task's instructions name them by
   Item. The Task is the same whoever asks for it.
3. **`after` stays a real dependency.** Here it is a dependency on data. An Item done by a merge adds nothing:
   its result is in the repository.

## Considered

- **The report committed to the repository by the `investigate` Work:** it would make the Work merge, but a web
  Account has `web.search` and not `repo.write`, and no Account has both.
- **A field `done` set by the caller:** state would be stored in two places; it is computed from Works.
- **The caller adds the Artifact IDs:** the Scheduled session makes Tasks too and would make a different one.
- **Dynamic fan-out inside one Work:** ADR-0002 leaves dynamic graph growth out until a use shows the need; the
  first research of many Items is that use.

## Consequences

- `review` and `brainstorm` Items are done by their Work as well.
- A Work on a Workflow with an effect step that ends without the effect (a Land refused, a held merge) does not
  finish its Item.
