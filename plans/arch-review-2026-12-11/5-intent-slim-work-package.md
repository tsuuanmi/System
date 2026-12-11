# Intent draft: slim the @system/work hub, second wave (review issue 1)

Submit after Items 1 to 3 of this folder and the STATUS.md removal are merged. Same path:
`intent.new`, then a `plan` Work.

---

**Outcome.** `@system/work` (layer 1, 10.6k lines in 62 files) keeps the Work domain: the
record, the controller, the registry, the Item gate and what they reach. Helpers that only the
Host's report and query operations read live in `@system/host-protocol`.

**Why.** Every package depends on layer 1, so each change there is a change for all, and the
"active core" trend of PLAN.md section 2 counts report code as core. Moving a module to its
only consumer shrinks the hub without a new package (Charter 11: prefer simplifying to adding
a layer).

**Candidates** (used by nothing inside work but its contract re-export, measured on
`origin/dev` 596a23b5): `releases.ts` (host-protocol and install, both may import
host-protocol), `items-query.ts` with `project-status.ts` (host-protocol). `measures.ts`,
`summary.ts`, `core-lines.ts` and `operator-records.ts` are reached from work's own
`index.ts` and need a look at that use first.

**Not in scope.** Moving the Host core (`host.ts`, `host-lock.ts`) to `@system/host`:
`@system/host-protocol` (layer 2) imports the type `Host`, so it would need an interface in
work's contract first. Decide that separately, only if the slimming above is not enough.

**Constraints.** Behaviour-keeping; no test assertion changes; the ADR-0025 layer table
stays; record the active core lines before and after in PLAN.md section 2.
