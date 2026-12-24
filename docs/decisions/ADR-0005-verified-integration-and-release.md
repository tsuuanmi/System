---
id: ADR-0005
type: decision
status: proposed
date: 2026-12-24
summary: "Pin the tested candidate and approval, and separate integration from release."
related: [requirements/stability, operations/recovery-and-releases]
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

An otherwise-supported partial source answer stays inconclusive and held; citations do not promote it to a pass. Human disposition is not a Verdict. For a published change, preserve bounded Item/Work/Attempt metadata without leaking private instructions; a Git author is attribution, not proof of Coordinator identity. Verify the final candidate if metadata changes its commit identity.

### Tasks in the Development phase

[ADR-0010](ADR-0010-task-and-pull-request.md) owns the Task and its pull request:
a Work publishes its passed candidate as one draft, and repairs continue on that
pull request. The Coordinator reviews and squash-merges to `dev`, or the
[command of `ui`](../../packages/ui/README.md#merge-what-the-operator-approved) merges on
the Operator's approval ([ADR-0010](ADR-0010-task-and-pull-request.md#review-and-merge));
the Host never merges. There is no milestone branch.

`main` moves only by a release: a merge of `dev` into `main` at a fixed commit
on which the Check passed. In the Development phase the operator or the coordinating
session makes that merge, and whoever makes it reports the commit and the release the
Host ran before, which is the way back.

### A release reaches a Host by an update

A Host runs one release of `main` from an install in its home and takes the next one
with `system update` ([setup guide](../operations/setup.md#update-and-go-back)). The
update is the gate between a merged commit and a running Host:

- It installs the release from the lockfile and boots it once on a copy of the
  operator's settings. A release that does not boot is never switched to.
- It waits until the Host has no unfinished Work, without a limit and with no way to
  force it, and then switches and restarts. There is no drain protocol: a new Work
  submitted while it waits is waited for as well.
- The Host must answer ready from the new commit. Otherwise the update puts the
  release before back and restarts again, so a failed release is not left active.
- It runs no Check. The Check ran on that commit before the merge into `main`.

The update switches code only; a release that changes what the store holds needs its
own way back ([Recovery and releases](../operations/recovery-and-releases.md)).

## Consequences

Lighter PR gates may delay discovery but cannot weaken final verification. Approved repository policy defines tier membership and publication rights. Test a moving tip, an unknown push result and a post-install failure before trusting the release path.

## Changes

- 2026-12-24: a command of `ui` also merges into `dev`, on the Operator's approval
  ([ADR-0010](ADR-0010-task-and-pull-request.md#review-and-merge)); the text named the Coordinator alone.
- 2026-12-19: milestones. One branch and one draft pull request for each step of the
  Plan, squash-merged into `dev` when its exit evidence is met. Small pull requests
  stacked on each other left `dev` behind the work for days; one branch for each
  milestone keeps `dev` whole and lets a Work update a pull request that already
  explains itself.
- 2026-12-20: the Development phase uses the Task and pull request rules of
  ADR-0010; publication and repairs are Host Effects, while merge and release
  remain Coordinator decisions.
- 2026-12-20: aligned role and client wording with the glossary; no decision changed.
