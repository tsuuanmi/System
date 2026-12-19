---
id: ADR-0005
type: decision
status: proposed
date: 2026-12-19
summary: "Pin the tested candidate and approval, and separate integration from release."
related: [requirements/stability, operations/recovery-and-releases, RES-0006]
---

# Integrate only the candidate that passed its checks

## Context

Individually passing changes can fail together, and a branch can move after approval. Verification and approval must identify the candidate they actually cover.

## Decision

### Proposed release safeguards

Apply the approved gates to the exact candidate against its integration tip. Serialize updates and advance only if the base still matches; otherwise recompose and recheck. Reconcile an unknown push by readback. Worker preflight gives feedback, not acceptance evidence.

Use pull-request, integration and release tiers with conservative affected selection. Include transitive dependents; when coverage is uncertain, broaden the suite. Reuse a pass only when subject, criteria and environment still match. Measure slow checks and defects first caught late before changing tier membership.

Treat release as a distinct decision on a fixed commit, including release range, unresolved risks and rollback point. Bind approval to that commit, verify post-install behavior and do not leave a failed release active.

### Audit details

If a candidate already includes the current tip, verify that exact commit without inventing a new one. Report merge conflicts as failures. A forge record is optional metadata, not an alternate verifier. Reverify a held inconclusive Work at most once per changed check environment when policy permits and record why; retain the original criteria and Verdict. Never retry failures until green.

An otherwise-supported partial source answer stays inconclusive and held; citations do not promote it to a pass. Human disposition is not a Verdict. For a published change, preserve bounded Item/Work/Attempt metadata without leaking private instructions; a Git author is attribution, not proof of caller identity. Verify the final candidate if metadata changes its commit identity.

### Milestones in the Development phase

A step of the [Plan](../../PLAN.md) is a milestone. It has one branch, `m/<name>`, cut
from `dev`, and one draft pull request to `dev` that says what the milestone is for
and shows its evidence. Every change of the milestone lands on that branch: a direct
session commits to it, and a Work's candidate is brought in after its Check passed on
that exact commit. A milestone that needs one not yet merged is cut from that one's
branch and its pull request targets `dev` once the one under it is merged.

The pull request is squash-merged into `dev` when the exit evidence the Plan names is
met and the Check passes on its head. `dev` is then what the next milestone starts
from. `main` moves only by a release: a merge of `dev` into `main` at a fixed commit
on which the Check passed. In the Development phase the operator or the coordinating
session makes that merge, and whoever makes it reports the commit and the release the
Host ran before, which is the way back.

### A release reaches a Host by an update

A Host runs one release of `main` from an install in its home and takes the next one
with `system update` ([setup guide](../operations/setup.md#update-and-go-back)). The
update gates installation and startup, not stable release qualification:

- It installs the release from the lockfile and boots it once on a copy of the
  operator's settings. A release that does not boot is never switched to.
- A managed update waits for observed running Work to finish before switching.
  There is no admission drain; avoid submitting new Work during an update.
- Readiness checks the serving process and release root. When the updater detects
  a failed restart, it attempts to restore the previous code and reports whether
  that Host answers. This does not prove recovery from every update failure.
- It runs no Check. The Check ran on that commit before the merge into `main`.

The update switches code only; a release that changes what the store holds needs its
own way back ([Recovery and releases](../operations/recovery-and-releases.md)).

## Consequences

Lighter PR gates may delay discovery but cannot weaken final verification. Approved repository policy defines tier membership and publication rights. Test a moving tip, an unknown push result and a post-install failure before trusting the release path.

## Changes

- 2026-12-19: milestones. One branch and one draft pull request for each step of the
  Plan, squash-merged into `dev` when its exit evidence is met. Small pull requests
  stacked on each other left `dev` behind the work for days; one branch for each
  milestone keeps `dev` whole and lets a Work update a pull request that already
  explains itself.
