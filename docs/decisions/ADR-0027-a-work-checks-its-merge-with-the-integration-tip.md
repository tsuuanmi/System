---
id: ADR-0027
type: decision
status: accepted
date: 2026-12-06
summary: "A Work's checks step checks the merge of its change with the integration branch's current tip, the `merge_group` tier included, and the publish step pushes that checked merge when the tip has not moved, re-checking only when it has; a Worker runs the Preflight checks (`preflight: true`) inside its Attempt before it hands over the change, which is never evidence."
related: [ADR-0008, ADR-0014, ADR-0003, ADR-0020]
---

# A Work checks its merge with the integration tip

Settled by the operator on 2026-12-06 (Intent `3b9b6939783e`). Accepted on 2026-12-06 with release `d5f4f354`, which
the Operator approved and which carries the Items of `m/speed`.

## Context

Measured on 2026-12-06 over the 306 Works since 2026-11-20 that had an implement and a checks step and succeeded:
- median time from admission to the end is 12.4 min, p90 36 min;
- implement takes 34% of it, the checks step 34%, publish 27%.

Publish splits in two:
- 137 publishes found the change already on top of the tip and took a median of 25 s;
- 112 built a merge commit and checked it again (`on: merge_group`) and took a median of 230 s, p90 633 s.

Publish checks again whenever `dev` moved after the Worker's base. That is about 45% of Works, because the checks
step ran on the change alone. The merge re-check also adds the `merge_group` checks (`upgrade`, `install-guide`,
`smoke-full`) that the checks step never ran, so a Work could pass its checks and still fail at publish (11 times).

29% of Works reopened at least once. About 53 failure rounds were the docs check, which takes 1 s, and each one cost
a reopen and a second round of checks.

## Decision

1. **The checks step checks the merge.**
   - The checks step of a Workflow that publishes into a base builds the merge of the change with the base's current
     tip (`git merge-tree`, as the publish step does).
   - It checks that merge commit with the `merge_group` tier.
   - A change that already contains the tip has no merge commit to build, and is checked as it is on the same two tiers (i-11).
   - Its verdict is bound to the merge commit's Artifact, an exact subject as ADR-0003 asks.
   - A conflict is a failing verdict that reopens the Worker step on the new tip, as a refused publish does today.
2. **Publish pushes what was checked.**
   - When the base's tip is still the one the checks step merged with, publish pushes that checked merge commit and
     runs no check.
   - When the tip moved, publish does what it does today: it builds a new merge, and it skips the re-check only if
     the change is disjoint (ckt-6).
3. **The heavy checks select less.**
   - `upgrade` and `install-guide` run on every Work whose files they select (decision 1), no longer only at publish
     or at a release.
   - Their `paths` are narrowed to the install, host and update-path files, so they run on few Works.
   - This changes ADR-0014's balance: a defect on the update path is now caught by the Work that makes it.
4. **Preflight.**
   - A check marked `preflight: true` in `.system/checks.yaml` is a Preflight check. It should be cheap and decided
     by the change's own files (docs, format, lint, typecheck, unit).
   - `system checks preflight` runs, in a working directory and with no Host, the Preflight checks that `paths`
     selects for its changes against a base.
   - The Worker of a develop step runs it and fixes its change until it passes.
   - Its results are never a Verdict, never recorded as evidence, and never skip a check of the checks step.

## Alternatives considered

- **Resume the Worker's session on a reopen.** ADR-0020 decision 8 already rejected it. RES-0022 measured the gain
  at about 1.5% of Claude Code spend, and decisions 1 and 4 remove reopens instead.
- **Rebase the change on the tip before checking.** It changes the Worker's commit and loses the record of what the
  Worker made. A merge keeps the change as its second parent.
- **Run the full checks inside the Attempt.** That would make every Attempt longer by the full checks (about 4 min)
  and run them twice. Preflight runs only the cheap checks that cause most reopens.
- **Keep checking the change alone and only skip identical merge trees.** It removes nothing. The re-check happens
  because the tip moved, and then the merge tree differs.

## Consequences

- A Work runs the `merge_group` checks its files select once, in its checks step. A publish whose tip has not moved
  costs a push.
- A Work whose checks pass can still be re-checked at publish when `dev` moves meanwhile. Many Works running at once
  keep that case.
- The Items change `packages/verifiers/src` and `packages/effects/src`, so they reach the Host only through a
  release the Operator approves. They go on the Batch branch `m/speed` for one release.
- `system work report` gains the median time from submit to merge (Item speed-1), measured before and after.
