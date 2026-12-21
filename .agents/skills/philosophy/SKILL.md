---
name: philosophy
description: Use in this repository before proposing or making a change that builds something new or adds a dependency, package, Workflow, abstraction, Check, Gate, rule or skill, and before replacing or removing a component. It runs the reuse order, the add-on-evidence test and the simplification test from the Philosophy, and leaves the decision as reviewable evidence.
---

# Philosophy

The canonical rule is [Philosophy](../../../docs/requirements/philosophy.md):
**Build less. Reuse more. Verify outcomes. Stay replaceable. Do not build
the wheel.** This skill is how an agent applies it to one change, so the
decision does not depend on remembering the document.

## 1. Reuse before building

Answer in order, stopping at the first step that delivers a verified result:

1. **Reuse** — what existing AI, tool, library or platform feature already
   does this? Name what was actually looked at, not only what was chosen.
2. **Evaluate** — is its quality, cost and verifiability good enough for this
   need, on evidence rather than reputation?
3. **Integrate** — can System connect it behind a stable contract instead of
   copying it? What System builds is then only the adapter and the contract.
4. **Build** — what is still missing after the steps above? Build only that,
   and say what was deliberately not built.
5. **Replace** — when retiring a component, qualify the replacement on the
   same tasks and criteria, and preserve recovery and rollback first.

Done when the change names the reused part, the part System builds, and why
the smaller options did not suffice.

## 2. Add on evidence

A new part earns its place by evidence, not by what might happen:

- a named Work that failed for want of it, or
- an [Operator act](../../../GLOSSARY.md) it removes.

A correction needed twice becomes an instruction; an instruction broken again
becomes a deterministic check. Harm that cannot be undone — a leaked
credential, deleted data, an unintended merge or publication, sensitive-data
access, an irreconcilable external effect, a provider-terms violation — is
prevented before it happens, by threat model and pre-mortem, without waiting
for the first incident.

Done when the change cites the failure, the Operator act removed, or the
irreversible harm prevented. "For later" is none of the three.

## 3. Whole task, reviewable pace

Do not split work by default: one capable Worker may carry the whole task.
Split only for independence, different expertise or access, a separate check,
or a measured benefit. Size the work in flight to the review it needs:
deterministic checks first, an evidence packet by acceptance criterion, a
reviewing Worker on another Account where the risk warrants it, and the
operator's acceptance last. A report and a passing Check are not acceptance.

Done when the split, if any, has a stated reason and the review the change
needs is named.

## 4. Dependency and exit

For each dependency the change adds or deepens, record why it was chosen, the
qualified version, the contract or adapter that contains it, a real
integration test, the condition that would replace it, and the exit and
rollback path. An unofficial protocol also records its terms, account and
session limits, how a change is detected, and how it is switched off.

Done when an upstream failure would surface at the boundary, not inside the
Work ledger, and the way out is written before the way in is merged.

## 5. Get simpler

Before adding scaffolding, ask what can be removed instead: a component a
platform feature now replaces, a Workflow one Worker carries whole, a Check
that catches nothing, a document that repeats another. Preserve recovery,
authority, the Work record and its evidence; the executor may change.

Done when the change states what it removes, or why nothing could be removed
yet.

## Decision record

Leave these lines in the pull request body, so the decision is reviewable
evidence rather than a memory:

```text
Reuse evaluated:
Build only:
Evidence (failed Work / Operator act removed / irreversible harm):
Dependency and exit:
Removed or simplified:
Growth counts raised (operations / event kinds / Workflows):
```
