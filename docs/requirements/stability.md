---
type: requirement
status: active
related: [requirements/purpose, architecture/control-plane]
---

# Stable release qualification

A stable label applies to **one pinned release candidate and the use cases
actually qualified**. Passing unit tests, passing a mock workflow or
successfully installing is not qualification. Nothing in this bootstrap
reports that a candidate has passed.

## What counts

| Use case | Required evidence |
|---|---|
| Development | A real bugfix, feature or maintenance change; scope-specific negative or regression test where feasible; required checks on the exact candidate and integration result; authorized delivery. |
| Research from sources | A report with source provenance and confirmed citations; operator confirmation on the exact Artifact stating what the evidence does and does not establish. |
| Research by analysis | The checked code, written finding and result; the qualification Host reruns the analysis from the input identified by its hash. Keep sensitive inputs in their approved location; never substitute a citation pass for a rerun. |

Engineering is a [product priority](purpose.md), but no Engineering
operations, deployment or production pipeline are qualified by these cases.
An analysis can use a Development workflow where repository checks rerun
the method; a separate analysis engine is not required.

## Release gates

1. **Scope and repeatability.** Name the candidate commit and allowed
   workflows, runtime/configuration and environments; document installation,
   update, approval, failure diagnosis and how to read Artifacts and
   Verdicts. Pin criteria, inputs and dependencies.
2. **Real use.** Count authorized tasks admitted with the qualification
   Intent, before results are known. Include both positive outcomes and
   at least one real failure with its repair, hold or recovery. An unattended
   claim needs evidence of an unattended run within the authorized scope;
   it is not implied by an attended run.
3. **Recovery and safety.** Exercise interruption/restart, update and
   rollback or a failed update. No lost Work/evidence/approval, stale
   Verdict pass, unauthorized or duplicate effect, or broken qualified
   workflow. Run required release checks on the pinned candidate and
   explain skipped checks. A candidate with a correctness, security or
   recovery blocker is not stable.
4. **Evidence and decision.** Put counted Work, exact Artifacts/Verdicts,
   known limitations, skipped checks, incidents and intervention/cost
   measures (with denominators and unknowns) in a reviewable qualification
   Artifact. The operator approves the pinned release, not a moving
   branch. Narrow the label explicitly if only Development qualifies;
   do not silently waive Research.

## Historical baseline, not a new release decision

The predecessor's frozen gate used a window of **at least 14 calendar
days**, including **7 consecutive days of use** after the last blocking
fix. It counted at least **3 Development tasks** (including one bugfix,
one feature or maintenance change, and tasks in both designated
repositories) and **3 Research tasks** (at least two source reports and
one reproducible analysis). One scheduled Development Item had to reach
merge with no operator act beyond any required Approval; unattended
Research was outside scope. The qualification froze the selected
Development/Research workflows and runtimes and admitted only blocker
fixes or changes needed to reproduce and explain the supported scope.

The predecessor also disclosed gaps: checks can run scripts the candidate
edits, test weakening is not automatically adjudicated, check selection and
reuse trust path coverage, and citation checks do not prove entailment.
Reconfirm qualification scope and assess these gaps against the fresh
implementation before reporting stable use. See the
[pinned predecessor gate](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/requirements/stability.md)
for its exact cases, thresholds and excluded workflows.
