---
id: ADR-0005
type: decision
status: proposed
summary: "Pin the tested candidate and approval, and separate integration from release."
related: [requirements/stability, operations/recovery-and-releases, RES-0006]
---

# Integrate only the candidate that passed its checks

## Context

Individually passing changes can fail together, and a branch can move after approval. Verification and approval must identify the candidate they actually cover.

## Decision

Apply the approved gates to the exact candidate against its integration tip. Serialize updates and advance only if the base still matches; otherwise recompose and recheck. Reconcile an unknown push by readback. Worker preflight gives feedback, not acceptance evidence.

Use pull-request, integration and release tiers with conservative affected selection. Include transitive dependents; when coverage is uncertain, broaden the suite. Reuse a pass only when subject, criteria and environment still match. Measure slow checks and defects first caught late before changing tier membership.

Treat release as a distinct decision on a fixed commit, including release range, unresolved risks and rollback point. Bind approval to that commit, verify post-install behavior and do not leave a failed release active.

### Audit details

If a candidate already includes the current tip, verify that exact commit without inventing a new one. Report merge conflicts as failures. A forge record is optional metadata, not an alternate verifier. Reverify a held inconclusive Work at most once per changed check environment when policy permits and record why; retain the original criteria and Verdict. Never retry failures until green.

An otherwise-supported partial source answer stays inconclusive and held; citations do not promote it to a pass. Human disposition is not a Verdict. For a published change, preserve bounded Item/Work/Attempt metadata without leaking private instructions; a Git author is attribution, not proof of caller identity. Verify the final candidate if metadata changes its commit identity.

## Consequences

Lighter PR gates may delay discovery but cannot weaken final verification. Approved repository policy defines tier membership and publication rights. Test a moving tip, an unknown push result and a post-install failure before trusting the release path.
