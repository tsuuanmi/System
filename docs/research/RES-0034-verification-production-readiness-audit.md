---
id: RES-0034
type: research
status: active
date: 2026-12-03
summary: Source-level production-readiness audit of System verification and lessons from active external projects.
related: [RES-0018, RES-0019, RES-0020, RES-0025, RES-0029, RES-0031, RES-0033, ADR-0003, ADR-0013, ADR-0014, ADR-0019]
---

# Verification production-readiness audit: evidence before acceptance

**Status: dated code-reading and upstream research, not a penetration test,
a measured defect report, implementation approval or a statement that
System is production-ready.** See companion
[evaluation protocol](RES-0035-verification-evaluation-protocol.md),
[stable qualification](../requirements/stability.md), and
[Definition of Done research](RES-0031-definition-of-done-evidence-assurance.md).

System baseline reviewed: dev at 123741c094c13e131041bb0548161bccc29bac35
(2026-12-03; the research PR branches from this). GitHub source links below
refer to this frozen revision. Re-read code and tests after dev changes.
Upstream docs and repositories were checked 2026-12-03; their READMEs
are **vendor assertions**, not a reproduced trial. A project being active
does not establish correctness or a safe dependency.

## Executive finding

System already addresses an unusually important part of verifying work:
**the verifier is pinned; the verdict must reference the exact Artifact
and criteria, with persisted evidence; a stale or inconclusive verdict
cannot silently count as a pass.** It can also replay attempts, manage
merge/release checks, and run Software Development and Research Workflows
through one controller.

But **correct execution of an existing check is different from adequate
coverage of the user's objective**. A passing suite can be incomplete;
a verified quote can support the wrong inference; a model review can
miss a real bug. The priority is not yet another agent runtime or
automatic universal review. It is a **DoD-to-evidence assurance loop**
and a reproducible, two-domain evaluation harness, initially READ-ONLY.

Scope: Software Development and Scientific Research. Do not dilute
research validity into citation syntax or treat a coding test-suite PASS
as scientific truth. Production-ready is a *pinned release qualification*
from the stable contract, not a code comment or research conclusion.

## 1. What System already does (direct source and tests)

| Component / source | Implemented property | What that property does NOT establish |
|---|---|---|
| [VerifierPort and Capabilities](../../packages/work/src/registry.ts) | Versioned registered verifier, admission-time criteria and exact subject request | The requested criteria cover the whole business/science Intent |
| [Verdict binding](../../packages/work/src/verification.ts) | Checks subject, criteria ID, persisted evidence, pin, rerun and stale decisions | Evidence is sufficient or its interpretation is scientifically true |
| [Required checks](../../packages/verifiers/src/checks.ts) | Reads pinned base checks, executes on exact git tree, makes per-command evidence | The repository actually has tests for every requested behaviour |
| [Check selection](../../packages/verifiers/src/check-plan.ts) | Event, path, previously failed-check and setup-aware check plan | Every relevant test will be selected when metadata is incomplete |
| [Reuse index](../../packages/verifiers/src/check-reuse.ts) | Reuses earlier passing checks when declared inputs/toolchain/paths match | Undeclared inputs, external state or non-hermetic checks are unchanged |
| [Sandbox checks](../../packages/verifiers/src/confine.ts) | Requires mounted sandbox/enforcement before tests | All untrusted transitive dependencies and external systems are safe |
| [Changed-tests disclosure](../../packages/work/src/changed-tests.ts) | Lists existing tests modified/deleted and Worker reasons | Deleting/weakening a necessary test blocks acceptance: it does not |
| [Satisfied path](../../packages/verifiers/src/satisfied-tests.ts) | Validates named tests exist/run on unchanged base and rejects zero matches | Tests selected by the implementing Worker cover all of Done when |
| [Develop Workflow](../../packages/workflows/develop.yaml) | Test-first implement, pinned checks, publish and conditional satisfied path | An outcome-mapping review independently checked the acceptance set |
| [Citation checker](../../packages/verifiers/src/citations.ts) | Structured source/claim IDs, quote matching, fetch checks and evidence | Claim entailment, statistical correctness, provenance or replicability |
| [Research Workflow](../../packages/workflows/research.yaml) | Report and source Artifact; citations check; accept follows citation PASS | Method, data/model version, quantitative inference or full answer correct |
| [Verification smoke](../../packages/testing/smoke/verify.test.ts) | Runs both domains and failure cases through real Host | Representative scientific reproducibility and domain-scale tests |
| [Review replay](RES-0019-model-review-replay.md) | Actual escaped-defect replay plus ten apparently clean diffs | Model review is ready to be a general acceptance gate |

The existing work carries strong operational safety semantics. Preserve
these instead of introducing a second Verifier or review-controller store.

## 2. Risk and hypothesis register: review before implementation

Risk priority is a **research ordering**, not a measured incident
severity. Confirm with failing real-world cases, direct source inspection
and an existing Work/Artifact record. A known implementation fact is
identified separately from a hypothesised failure mode.

### V-01 — Missing or unprovable Definition of Done (P0, design gap)

**Observed:** intent@1 contains structured title/supersedes metadata
but its outcome/constraints remain Markdown body; the Item line's
Done when is guidance and criteria are pinned from the selected
Workflow/repository checks. The controller validates verdicts, not
every outcome in the Intent.

**Failure hypothesis:** all selected checks pass even though a stated
negative case, integration condition or scientific claim has no
test or adequate oracle. **Investigate first:** independent,
read-only coverage mapping from explicit obligations to evidence.
Record unknown rather than auto-generating a PASS.

### V-02 — Test plan completeness and reuse assumptions (P0/P1, probe)

**Observed:** checks select by path/event and can reuse a prior PASS
using declared inputs, source file set and environment metadata.
The [reuse README](../../packages/verifiers/README.md) says reads of
base/release not declared are not known to the key.

**Failure hypothesis:** an external input, generated file, hidden
dependency or an incorrectly declared read affects a check while the
cache key is unchanged. Reproduce with a controlled fixture and
verify whether the check is skipped or a stale run is reused.
Do **not** disable all reuse speculatively: preserve performance if
tests prove it safe for real inputs.

### V-03 — "Satisfied" does not imply all requirements met (P0, probe)

**Observed:** a Work can finish with result Satisfied when an
unchanged-base Worker emits a list of existing tests; the named-test
verifier runs those tests. No new code is published. The named tests
are selected by the implementing Worker, not independently compiled
from the original outcome obligations.

**Failure hypothesis:** a narrow but passing named test proves
one sub-behaviour while another required outcome is untested. Test
a two-obligation Task with only the first obligation supported.
Distinguish "the named tests ran" from "all user requirements hold".
Consider a read-only coverage warning rather than removing the
satisfied optimization.

### V-04 — Changed/deleted tests are disclosed, not automatically unsafe (P1)

**Observed:** existing tests altered/deleted are reported with
Worker-supplied reasons; source explicitly states disclosure-only.
The Work may pass while a key assertion was weakened.

**Probe:** regressions where an agent deletes a high-value test,
changes an assertion to tautology, or moves coverage under a
different path; compare pinned original tests or a targeted
mutation trial. A policy can require escalation for specific
critical invariants **only after** measured benefit.

### V-05 — Source quote vs scientific validity (P0, known scope gap)

**Observed:** research.citation-check with citations-v3 uses
minConfirmedRatio 0.5 and loose quote matching (minWordMatch 0.8),
as pinned criteria for the current Research Workflow. Even
where report/source IDs are complete and quotes are confirmed,
the tool does **not** establish that the report's claims follow
from them. The documented threshold permits a PASS containing
unconfirmed sources.

**Failure hypothesis:** misattributed inference, omitted caveat,
incorrect effect size, wrong unit, nonrepresentative population
or unsupported causal language passes the current citation-only
gate. Use deliberately wrong **but properly cited** claims and
reproduction fixtures. Do not silently tighten current criteria
without a separate version/migration decision.

### V-06 — Independent model review has not passed its own eval gate (P0)

**Observed:** [RES-0019](RES-0019-model-review-replay.md) records
**0 of 2** target escaped defects found by each of the two
reviewer runtimes, despite some additional potentially useful
findings. Its own conclusion says nothing gates on model review.

**Implication:** neither reviewer agreement nor independent
workers alone is production evidence. Re-evaluate with improved
task-specific prompts, negative examples and controlled answers;
measure recall and false alarms on known cases before considering
an advisory, and much later a gating, role.

### V-07 — Evidence after publish/release vs Work outcome (P1)

**Observed:** System already supports exact-commit checks,
merge_group and release events, rechecks, unknown effect
reconciliation and operator release approval.

**Probe:** acceptance before a merge is not acceptance of a
different merge/release commit. Build a report covering the
final published subject and afterInstall evidence, with
stale/check-error/unknown modes. Do not build another merge queue.

### V-08 — Scientific method and data lineage (P0, known capability gap)

**Observed:** current Research Workflow records report and
sources, verifies citations, then accepts. A general method
Artifact, immutable dataset manifest, parameter/seed,
environment lock, reproducibility run and domain-specific
statistical audit are not represented as required steps in
this Workflow. Other downstream Research Workflows may have
different checks; do not generalize a statement about this
file to all future research.

**Probe:** rerun a quantitative analysis from pinned inputs;
verify units, inference and limitations, not just report links.
Flag human scientific judgment where no deterministic oracle
exists. See [RES-0035](RES-0035-verification-evaluation-protocol.md).

## 3. What to learn from active upstream projects

| Upstream (GitHub) | Concrete mechanism | Best System learning / boundary |
|---|---|---|
| [Zeroshot](https://github.com/the-open-engine/zeroshot) | Graph with independent acceptance/code review, bounded repair and structural topology checks | Parallel *advisory evidence-gathering* with pinned tests; do not treat reviewer vote as proof |
| [Paperclip](https://github.com/paperclipai/paperclip) | Runtime intercepts done; staged review/approval, decision audit, bounded agent-to-agent rounds before human escalation | Enforce review/hold policy in controller, not a prompt; preserve existing System approval authority |
| [Gas City](https://github.com/gastownhall/gascity) | Compiler-controlled check/tally/retry/finalize graph nodes | Explicit control-plane transitions and replay tests, not a second controller |
| [GitHub Agentic Workflows](https://github.com/github/gh-aw) | Read-only agent phase, schema-validated safe outputs applied by permission-scoped jobs | Keep observations separate from authorized Effects, use allowlists and audit |
| [Harbor](https://github.com/harbor-framework/harbor) | Reproducible per-task evaluation environments, independent oracle, multiple agent runs | Learn frozen fixtures and evaluators; do not run an external harness as the Work ledger |
| [Inspect AI](https://github.com/UKGovernmentBEIS/inspect_ai) | Datasets, composable scorers, error/unscored outcomes, log scanners and offline rescore | Separate test success, environmental failure, reward-hacking indicators and measured outcomes |
| [StrykerJS](https://github.com/stryker-mutator/stryker-js) | Mutation testing, surviving mutants and incremental checks | Targeted *test quality* study when relevant, not a full-suite mandatory check on every Work |
| [Hypothesis](https://github.com/HypothesisWorks/hypothesis) | Property tests, automatic shrinking of failing examples | Add edge-case/invariant discovery in Python or analogs for JS, only where valuable |
| [OpenHands benchmark harness](https://github.com/OpenHands/benchmarks) | Issue/patch evaluation in controlled per-instance environments | Test outcome against hidden reference tests, not model self-report |
| [DVC](https://github.com/iterative/dvc) | Data/code/parameter/experiment versioning and DAG reproduction | Research provenance manifests and optional reproduction adapters |
| [Snakemake](https://github.com/snakemake/snakemake) | Rule-based scientific workflows with declared inputs/outputs | Declarative method graph and rerun evidence, not a requirement to replace Workflow v1 |

**Freshness:** the cited projects were screened for activity in
December 2026, but recent GitHub push time alone does not prove
sustained maintainer support or released API stability.
The Harbor benchmark-template repo is archived; prefer active
Harbor and official Inspect documentation to archived templates.

### Specific lessons not to overgeneralize

- Zeroshot's independent acceptance review is a useful **process
  separation**. It cannot manufacture tests for an absent requirement.
- Paperclip's runtime-enforced comments and reviews improve traceability,
  but an approval event is not a mathematical or scientific proof.
- Inspect AI's scorers can be model-graded; **calibrate** them against
  hand-checked cases and keep uncertainty separate from pass.
- Mutation testing measures whether a particular test set detects
  injected faults. A high mutation score is neither completeness
  nor a guarantee of no production bug.
- DVC/Snakemake can make methods repeatable. Reproducibility does
  not establish that a scientific model or causal inference is valid.

## 4. Production verification architecture: minimal incremental path

~~~text
Authorized Intent / Task
  |
  +--> Acceptance obligations (existing text first)
  |       |
  |       +--> Test/Verifier coverage report (read-only)
  |       |       \--> missing oracle / wrong subject / uncertainty
  |       |
  v
Current WorkController -> Worker(s) -> exact Artifacts
                              |
       +--> deterministic checks / reproduction / source validation
       |
       +--> optional independent reviewer (advisory Artifact only)
                              |
                   pinned VerifierPort verdict
                              |
        exact-subject Effect / post-effect evidence
                              |
                    milestone / Intent coverage view
~~~

**Phase A: EVIDENCE INVENTORY, no new authority.**
Extract the present Task's stated obligations, Workflow/criteria pins,
check runs, selected vs skipped and reused checks, changed tests,
source citations and output Artifacts into a diagnostic report.
When obligation extraction is ambiguous, the state is unresolved;
an LLM may propose obligation candidates but may not authoritatively
mark them proved.

**Phase B: EVIDENCE GAP CLASSIFIER, shadow only.**
A deterministic pass links explicit, machine-readable criterion IDs
to evidence IDs. For prose-only conditions, a reviewer suggests
links with reason/uncertainty; a human-labeled dataset checks them.
The output may trigger suggestions or a human checkpoint, but not
change the current Work's terminal state.

**Phase C: DOMAIN-SPECIFIC ORACLES, optional capability.**
Add the smallest verifier/test adapter for a demonstrated gap:
behavioural integration/negative tests for Development;
reproduction, data provenance and statistical checks for Research.
Follow existing VerifierPort and versioning (no second verifier
controller), preserve fast feedback and keep each domain optional.

**Phase D: POLICY PROMOTION after benchmark.**
Only promote a diagnostic to an admission gate after the
deterministic tests, measured true/false decisions, rollback,
cost and actual two-domain dogfooding demonstrate improvement.
A criterion must be pinned by the authorized caller/operator;
a Worker may not retroactively weaken it.

## 5. Hard constraints and red lines

1. No implementation-Worker approval of its own success.
2. No universal model reviewer as an authoritative acceptance oracle.
3. Missing evidence, changed subjects and unknown effect outcomes
   must not become green under a new aggregation.
4. No claim that independent model agreement proves scientific truth.
5. No new Cordis row/package before a measured contract/lifecycle gap.
6. No unsafe reuse of a check on undeclared external state.
7. No silent mutation of the user's Intent or frozen acceptance criteria.
8. No broad graph/planner upgrade as a prerequisite for stable release.
9. Do not count a citation PASS as quantitative research validation.
10. Unknown costs and unverifiable requirements stay explicit.

## 6. Priority under the stable-release constraint

| Priority | Activity | Result / stop rule |
|---|---|---|
| P0 | Real Work evidence audit + two-domain eval fixtures | Classify failures and missing oracles; baseline before any gate |
| P0 | Read-only DoD/Artifact/Verifier coverage report | Human can explain PASS/UNPROVED without reading entire transcript |
| P1 | Development negative/control tests, satisfied/test-reuse probes | Reproduce or rule out defects before altering behaviour |
| P1 | Scientific reproducibility and claim-entailment probes | Separate quote existence from valid inference, report uncertainty |
| P2 | Calibrated optional independent reviewer in shadow mode | Promote only if real improvement over current tests |
| Defer | Replace runtime, planner, general graph engine, third-party controller | Outside current verification bottleneck and stable scope |

See [RES-0035](RES-0035-verification-evaluation-protocol.md) for
the fixture matrix, scoring, negative controls and exact trial gates.
