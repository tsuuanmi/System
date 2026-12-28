---
id: ADR-0005
status: accepted
date: 2026-12-26
summary: "Pin the tested candidate and approval, and separate integration from release."
related: ["[[docs/requirements/stability]]", "[[docs/operations/recovery-and-releases]]"]
---

# Integrate only the candidate that passed its checks

## Context

Individually passing changes can fail together, and a branch can move after approval. Verification and approval must identify the candidate they actually cover.

## Decision

Apply the approved gates to the exact candidate against its integration tip. Serialize updates and advance only if the base still matches or, for a merge into `dev`, if what `dev` received since the tested commit leaves that run valid by the [merge rule](../../.agents/skills/orchestration/SKILL.md#6-merge); otherwise recompose and recheck. One exception: what the Operator approves on the dashboard is merged into `dev` also when only the join with an older `dev` was tested ([what a merge needs](../../packages/ui/README.md#what-a-merge-needs)). Reconcile an unknown push by readback. Worker preflight gives feedback, not acceptance evidence.

Reuse a pass only when subject, criteria and environment still match.

The Check of a repository is the operator's setting outside the checkout, pinned at admission, so a Worker cannot change which command judges its Work. What that command runs comes from the candidate, tests and scripts included: a change of those is for the reviews and the [merge rule](../../packages/gate/README.md#listed-files-and-parts) to catch. Not built: a versioned policy for each repository, with the operator's approval of each change.

Treat release as a distinct decision on a fixed commit, including release range, unresolved risks and rollback point. Bind approval to that commit, verify post-install behavior and do not leave a failed release active.

### Audit details

If a candidate already includes the current tip, verify that exact commit without inventing a new one. Report merge conflicts as failures. A forge record is optional metadata, not an alternate verifier. Never retry failures until green.

An otherwise-supported partial source answer stays inconclusive; citations do not promote it to a pass. Human disposition is not a Verdict. For a published change, preserve bounded Work and Attempt metadata without leaking private instructions; a Git author is attribution, not proof of Coordinator identity. Verify the final candidate if metadata changes its commit identity.

Not built: pull-request, integration and release tiers with conservative affected selection, which includes transitive dependents and broadens the suite when coverage is uncertain (measure slow checks and defects first caught late before changing what a tier holds; a lighter tier never weakens final verification); the Host recomposing and rechecking a candidate whose base has moved (CI tests the join with `dev`, and the [gate](../../packages/gate/README.md#what-it-reads) says when that run is out of date); the Host reusing a pass; and an inconclusive Verdict, with holding its Work, reverified at most once per changed check environment, with the reason recorded and the original criteria and Verdict kept.

### Release in the Development phase

A Work reaches `dev` as [ADR-0010](ADR-0010-task-and-pull-request.md) says. `main` moves only by a release: a merge of `dev` at a fixed commit on which the Check passed, made by the operator or the coordinating session, who reports the commit and the release the Host ran before, which is the way back.

A Host takes a release of `main` with `system update` ([steps](../operations/setup.md#update-and-go-back)), the gate between a merged commit and a running Host. A release that does not boot on a copy of the operator's settings is never switched to. The update waits until the Host has no unfinished Work, without a limit and with no way to force it; a Work submitted while it waits is waited for as well. A Host that does not answer ready from the new commit goes back to the release before. The update runs no Check: it ran on that commit before the merge. It switches code and keeps the [links to the release's skills](../operations/setup.md#connect-a-coordinator) in the home directory, and leaves the store as it is; a release that changes what the store holds needs its own way back ([Recovery and releases](../operations/recovery-and-releases.md)).

## Consequences

Approved repository policy defines publication rights. Test a moving tip, an unknown push result and a post-install failure before trusting the release path.

## Changes

- 2026-12-20: the Development phase uses the Task and pull request rules of ADR-0010 in place of one branch for each milestone; publication and repairs are Host Effects, while merge and release remain Coordinator decisions.
- 2026-12-24: a command of `ui` also merges into `dev`, on the Operator's approval ([ADR-0010](ADR-0010-task-and-pull-request.md#review-and-merge)); the text named the Coordinator alone.
- 2026-12-24: the operator accepted this record.
- 2026-12-25: the decision names the exception that the merge rule makes for a `dev` that moved, because the text asked for an unchanged base in every case.
- 2026-12-26: the decision names the exception for what the Operator approves on the dashboard, because one press is to be enough and a release takes only a commit whose Check passed.
