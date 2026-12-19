---
id: RES-0003
type: research
status: active
date: 2026-12-16
summary: Separate work execution, authority to admit and proof that an outcome satisfies the original intent
related: [ADR-0007, architecture/control-plane]
---

# Intent to evidence

**Working hypothesis:** A useful long-running system lets an operator give intent, return later and inspect results and the remaining decisions. More autonomous scheduling does not itself make the result more reliable. Surface intent, current stage, owner of the next action, exact evidence, exceptions and any acceptance still missing. Use the existing caller for decomposition or steering; do not build an additional conversation system to prove this goal.

## What the predecessor showed

- **Intent** describes the goal; **Item** selects a bounded unit of planned work; **Work** records its execution; **Attempt** records one execution try. **Artifact** names immutable evidence and **Verdict** states how an exact subject scored against configured criteria. A chain of passing Works does not silently prove Intent satisfaction.
- The source audit at `e5b078a` separated policy authority from manual actions that merely compensate for gaps. The operator selected Items; the integration tip supplied the versions a Schedule could see. Reopening a Work and reading its evidence did not require a second project store.
- An accepted but not implemented item-store design was audited at `c9a52c9a`: an immediately visible change could become scheduled without the legacy Git publication step. The old workflow did not guarantee an independent human had reviewed every push either. A producer field is provenance, not proof of human consent.

## What to prove before changing admission

Start with a read-only projection of the existing model. If moving Item storage, pin the confirmed Item version and distinguish creating a proposal from making it schedulable. Test stale concurrent writes, a changed scope after confirmation, a restart, and migration or rollback with missing/duplicate records. Keep authorization explicit and fail closed when the applicable version is unknown. Compare repository-owned, immutable-store and reconstructed read views against observed editing/review costs before choosing one.

For any self-reflection experiment, start with one existing authorized goal and a reviewable suggested next step tied to evidence, budget and stop criteria. A finding can be negative or inconclusive. A new goal, wider scope or unsanctioned effect is not an implied next step. In a small blind review, ask whether the operator can recover the exact Work and evidence without extra coordination and whether anything was wrongly marked accepted. Record unresolved evidence gaps rather than inventing a threshold from a few cases.

## Source snapshots

- [Item ownership alternatives](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0032-intent-artifact-status-ownership-alternatives.md#L10-L38)
- [Intent and evidence vision](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0033-intent-to-evidence-graph-vision.md#L10-L42)
- [archived Intent-to-Work journey](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0061-intent-to-work-journey.md#L10-L60)
- [item-store readiness review](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0062-adr-0049-implementation-readiness.md#L10-L21)
