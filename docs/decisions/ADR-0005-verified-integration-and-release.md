---
id: ADR-0005
type: decision
status: proposed
summary: "Pin the tested candidate and approval, and separate integration from release."
related: [requirements/stability, operations/recovery-and-releases, RES-0006]
---

# Integrate only the candidate that passed its checks

## Context

Passing changes can collide at integration, and a release branch can move after approval. v1 used event tiers and affected-path filtering to reduce cost, with later checks as a backstop.

## Proposed decision

Apply the approved gates to the exact candidate against its integration tip. Serialize updates and advance only if the base still matches; otherwise recompose and recheck. Reconcile an unknown push by readback. Worker preflight gives feedback, not acceptance evidence.

Use pull-request, integration and release tiers with conservative affected selection. Include transitive dependents; when coverage is uncertain, broaden the suite. Reuse a pass only when subject, criteria and environment still match. Measure slow checks and defects first caught late before changing tier membership.

Treat release as a distinct decision on a fixed commit, including release range, unresolved risks and rollback point. Bind approval to that commit, verify post-install behavior and do not leave a failed release active.

### Audit details

If a candidate already includes the current tip, verify that exact tree without inventing a new commit. Report merge conflicts as failures. A forge record is optional metadata, not an alternate verifier. Reverify a held inconclusive Work at most once per changed check environment when policy permits and record why; retain the original criteria and Verdict. Never retry failures until green.

An otherwise-supported partial source answer stays inconclusive and held; citations do not promote it to a pass. Human disposition is not a Verdict. For a published change, preserve bounded Item/Work/Attempt metadata without leaking private instructions; a Git author is attribution, not proof of caller identity. Verify the final candidate if metadata changes its commit identity.

## Consequences

Lighter PR gates may delay discovery but cannot weaken final verification. Actual tier membership and publication rights belong to the implementation's approved policy, not a copied v1 table.

## v1 sources

- [v1 ADR-0008](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0008-dev-integration-branch.md)
- [v1 ADR-0014](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0014-checks-in-tiers-by-event.md)
- [v1 ADR-0019](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0019-a-release-is-cut-at-a-commit.md)
- [v1 ADR-0021](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0021-checks-by-affected-package-and-milestone-branches.md)

- [ADR-0027 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0027-a-work-checks-its-merge-with-the-integration-tip.md)
- [ADR-0028 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0028-the-host-verifies-again-when-the-check-environment-changed.md)
- [ADR-0043 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0043-publishing-needs-no-forge.md)
- [ADR-0048 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0048-a-partial-research-answer-is-held-for-the-operator.md)
- [ADR-0050 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0050-a-works-commits-say-what-changed-and-who-asked.md)
