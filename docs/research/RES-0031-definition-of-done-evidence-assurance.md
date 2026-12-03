---
id: RES-0031
type: research
status: active
date: 2026-12-03
summary: Definition-of-Done assurance and evidence-oriented autonomous verification without weakening System acceptance.
related: [RES-0025, RES-0026, RES-0027, RES-0029, RES-0018, RES-0019, RES-0020, RES-0034, RES-0035, ADR-0003, ADR-0013, ADR-0014, ADR-0025]
---

# Verification first: define Done before executing

The [source-level production audit](RES-0034-verification-production-readiness-audit.md)
and [two-domain evaluation protocol](RES-0035-verification-evaluation-protocol.md)
expand this hypothesis into observed code seams, adversarial fixtures and
measurable admission criteria. **Research only:** neither document alters
existing Work/Verifier semantics or declares the stable release qualified.

**Priority correction from operator feedback (2026-12-03): implementation is
working acceptably; the suspected limiting factor is verification, especially
deciding whether an objective is complete without continuous supervision**
(said by the operator in the review session of pull request #726;
that session's decisions are Intent `701b95cf11b4`).
This is a hypothesis to test against Work failure and escaped-defect records,
not a claim that verified Work has a measured missing-test rate. A first
reading of the records does not support it as stated: 3 of the 25 recorded
Escaped defects are a stated requirement no test covered, and 10 passed
checks that ran against a stand-in for the real tool or machine
([RES-0034](RES-0034-verification-production-readiness-audit.md), section 4;
labels read twice, the second time by a model at the operator's request).
See [RES-0033](RES-0033-intent-to-evidence-graph-vision.md) for the
Intent-to-milestone model that uses these proof gaps to guide attention.

**Critical invariant:** the
[Charter](../requirements/purpose.md#explicit-non-goals) explicitly does not
make a model the authority that accepts a result. A model reviewer may produce
evidence and requests for changes; only System's pinned Verifier capability
and operator policy can decide acceptance. Do not silently alter this
boundary, acceptance semantics or privileged effects in research.
[ADR-0013](../decisions/ADR-0013-models-decide-what-to-try.md) already
decides the model's part: a model may block (fail or inconclusive) and
never accepts, and a Model check runs in shadow until its precision is
measured. "Reviewer" below means such a Model check, nothing with more
authority.

## Existing capabilities (do not rebuild)

- [VerifierPort](../../packages/work/src/registry.ts) supports criteria
  pinned as an Artifact at admission, exact Artifact subject, verifier version,
  evidence Artifact IDs and pass / fail / inconclusive / error outcomes.
- [Verification architecture](../architecture/artifact-verification.md)
  refuses wrong-subject, stale-criteria, absent evidence and unknown kind
  as passes; Work event replay preserves the old verdict history.
- [code.required-checks](../../packages/verifiers/README.md) pins checks from
  the task's base commit and runs them in a fresh worktree of the exact output.
  The config already handles check selection, path coverage, parallel runs,
  reruns of selected inconclusive cases, base failures, and merge-event checks.
- [Workflow composition](../architecture/workflow-composition.md) supports
  parallel worker/verify steps, conditional steps, bounded retry and configured
  Effect/Accept gates; a retry invalidates later results.
- [Existing review eval](RES-0020-review-eval-set.md) and
  [model review replay](RES-0019-model-review-replay.md) are **measurement**
  resources, not model-review adoption or blanket quality guarantees.
- An Item's human-readable Done when in STATUS/Task is **guidance**;
  PLAN records that only a Verifier's criteria gate is binding.
  This is an important *specification completeness* limitation.

## Why green tests can coexist with incomplete work

Four separate propositions must not be collapsed:

1. **Specification adequacy:** the intended user-visible outcome and exclusions
   have been made observable and discriminating.
2. **Evidence adequacy:** every Obligation ([GLOSSARY](../../GLOSSARY.md):
   one outcome a Task states) has at least one independent, appropriately
   strong piece of evidence; none is simply assumed.
3. **Evidence validity:** the evidence was produced on the exact pinned
   subject, with known verifier/version/environment and no stale reuse.
4. **Delivery validity:** effect/release outcome and authorized approvals
   match the verified subject, with no un-reconciled external side effect.

System is strong on (3) and much of (4). User feedback suggests researching
(1) and (2), where a missing test or vague Done when can yield a formally
valid PASS without satisfying the original Intent.

A smoke test proves an exercised path, not all possible requirements.
An LLM reviewer is not an oracle. Passing the repository's existing test
suite is evidence about those tests, not proof that the acceptance set is
complete. Some subjective, research or externally dependent outcomes
cannot be automatically decided with available evidence.

## What other projects do, and what they do not prove

| Project / evidence | Mechanism to learn | Caution for System |
|---|---|---|
| [Zeroshot](https://github.com/the-open-engine/zeroshot) / [review loop](https://github.com/the-open-engine/zeroshot/blob/main/docs/guides/review-loop.md) | Independent reviewer branches, typed signals, bounded repair and structural verification | Independent model agreement still is not objective truth |
| [Paperclip](https://github.com/paperclipai/paperclip) / [execution policy](https://github.com/paperclipai/paperclip/blob/master/docs/guides/execution-policy.md) | Runtime intercepts an agent's Done and routes through per-issue review/approval; decision audit; review rounds are capped in code (`DEFAULT_MAX_REVIEW_ROUNDS = 3` in `server/src/services/issue-execution-policy.ts` at `fc09515c7e0f`), though its guide still says the loop runs until the reviewer approves | This is role/state enforcement, not proof that each acceptance criterion was met; by default an agent's own claim can complete a task |
| [Gas City](https://github.com/gastownhall/gascity) / [formula v2](https://github.com/gastownhall/gascity/blob/main/docs/reference/specs/formula-spec-v2.md) | Controller-owned check, retry and finalize nodes; control flow is independent of agent text | Do not adopt a second controller or Bead store |
| [Orchestrator.inc](https://github.com/OrchestratorInc/agent-orchestrator) | CI and review comments routed back to originating Work/agent for fixes | CI is only as strong as its required suite |
| [GitHub Agentic Workflows](https://github.com/github/gh-aw) / [safe outputs](https://github.com/github/gh-aw/blob/main/.github/aw/safe-outputs.md) | Restricted agent write surface, trusted deterministic checks on proposed outputs | Trust and effect authorization differ from functional completeness |
| [Beads](https://github.com/gastownhall/beads) / [issue fields](https://github.com/gastownhall/beads/blob/main/docs/architecture/index.md) | Structured acceptance_criteria field on an Item | Text criteria are not machine-checkable verdicts until bound to evidence |

## Definition of Done as an acceptance contract (conceptual)

A practical DoD is a set of **testable claims about outcomes**, not a
paragraph declaring the code done or a fixed list of test commands. Draft
it *before* executing, jointly from operator Intent, requirements and
repository constraints. Do not permit the implementing agent to
unilaterally weaken or delete a required Obligation or its checking method.

Recommended minimum fields (research vocabulary, **not an existing schema**):

| Field | Purpose |
|---|---|
| Obligation ID, intent/Item link | Stable reason this Obligation exists |
| observable outcome / scope | What should be true and for whom |
| counterexample / negative case | What must fail / not be possible |
| evidence method | Automated check, independent observation, reproduction, or operator decision |
| evidence subject | Exact Artifact/commit/report/dataset the method judges |
| oracle / threshold | Exit code, assertion, invariant, coverage or declared measurable bound |
| applicability / environment | Platform, event, dataset, fixture and exclusions |
| authority and version | Who can amend acceptance criteria and when |
| uncertainty policy | What happens on unavailable, flaky, unknown or subjective evidence |

Example acceptance criteria for one software change:

- DOD-1: the new behavior is observable in a deterministic integration test.
- DOD-2: an expected failing/negative case is asserted, not only a happy path.
- DOD-3: the original bug is reproduced on the unchanged base where feasible;
  the same test passes on the changed exact commit.
- DOD-4: no relevant existing test is deleted, skipped or weakened without
  recorded, separately reviewable reason.
- DOD-5: the exact-commit pinned required checks pass; if evidence is missing,
  pass is impossible.
- DOD-6: effects and publication are reconciled on the exact verified subject;
  privileged/uncertain cases remain human-owned.

Do not make these six universally required across Software Engineering and
Research. Each domain needs configured criteria and corresponding verifiers.
Research may require sourced claims, reproducible calculations and dataset
lineage, not a GitHub PR or code test.

### Example artifact, not a committed contract

~~~yaml
# Research example only: DoD proposal, NOT supported System workflow syntax.
criteria:
  - id: api-behavior
    outcome: "POST /survey rejects duplicated respondent tokens"
    evidence:
      kind: integration-test
      command: "test:survey-integration"
      negativeCase: "duplicate request returns 409; no duplicate row"
  - id: regression
    outcome: "existing survey paths remain valid"
    evidence:
      kind: pinned-required-checks
      source: ".system/checks.yaml"
  - id: delivery
    outcome: "exact verified commit was published by authorized effect"
    evidence:
      kind: system-effect-observation
policy:
  onMissingEvidence: hold
  onInconclusive: hold
~~~

The example must not be parsed as a new System file without an approved
proposal, schema migration and checks. The repository's canonical
.system/checks.yaml is still the actual machine-check definition.

## Candidate flow: reduce attention by increasing evidence quality

~~~text
Operator Intent / approved requirements
  -> Draft outcome-level acceptance matrix
  -> Validate each Obligation: measurable, falsifiable, evidence method,
     exact subject, negative cases, permitted uncertainty
  -> Pin criteria and required checks when Work is admitted
  -> Run implementer on existing System DAG
  -> Independent evidence generation (tests / regression / optional review)
  -> Verify the exact result (existing VerifierPort)
  -> Aggregate only required valid verdicts, preserve failure evidence
  -> Optional bounded repair via current retry rules
  -> Authorized publish and post-merge/release verification
  -> Done if proved by configured capability, else hold/re-scope/human decision
~~~

**Missing/ambiguous DoD must be surfaced before execution** where possible:
an agent can *suggest* missing criteria and tests, but changes to binding
criteria need the appropriate caller/operator authority. Preflight may warn
about an outcome with no oracle. It must not fabricate a verifier or
silently turn a subjective Obligation into PASS.

## Candidate improvements, lowest blast radius first

The order, the acceptance and the rejection criteria of these candidates
are in [RES-0035](RES-0035-verification-evaluation-protocol.md), section 7:
the part of V1 that needs no model is its E2, the mapping of outcomes to
evidence (the rest of V1, and V3) is its E3. The list below is the
reasoning, not a plan.

**V1 — Evidence gap report (preferred first spike).** An offline/read-only
reviewer takes one Item/Task, the current Workflow, pinned checks and resulting
Work and emits a report: which declared outcomes map to which verifiers,
which are unproved, which tests were skipped, and which claims depend on the
same potentially faulty oracle. Preserve source references. No new
verification engine, no acceptance authority, no extra blocking gate.

**V2 — Structured acceptance guide for caller.** Help operator/caller write
outcome, negative examples, constraints and evidence in a repeatable
context pack. Use existing Task/Intent Artifact contents and source check
configuration before creating new Artifact kinds. The Worker must not be
able to edit its own approved DoD after admission.

**V3 — Independent test design/quality evaluation.** Compare a fresh-context
reviewer with the implementation diff + original Intent + expected
behaviors. Ask it for *missing assertions and counterexamples*, not "does
this look good?". Evidence outputs are advisory Artifacts; relevant checks
must be run and pinned. Score findings on the existing Escaped-defect eval
set and newly observed missed-requirement cases.

**V4 — Optional acceptance evidence capability (only if proven missing).**
A specialized VerifierPort could check objective domain criteria, e.g.
schema compatibility, executable examples, statistical/research invariants
or externally observed integration behavior. Same exact-subject, pinned
criteria and evidence rules; an LLM-generated judgment alone cannot be the
authority under current Charter. Do not create a generic "AI verifier"
that returns pass based on text.

**V5 — Release acceptance matrix and post-effect checks.** Explicitly
distinguish pass of pre-merge subject, merged subject and afterInstall
subject. Existing events/checks already cover some paths; improve the
traceability report, not duplicate the merge queue. Unknown effect
remains a hold, never an implicit success.

## Risk policies and automation boundaries

| Evidence condition | Appropriate route |
|---|---|
| Every mandatory objective Obligation has verified exact-subject evidence | Auto-advance only within current authorized Workflow/effect policy |
| Objective check fails and bounded retry remains | Reopen owning Worker with failure Artifacts |
| Required check inconclusive or environment missing | Hold or existing conditional policy; no optimistic PASS |
| New requirement has no executable oracle | Flag incomplete DoD, obtain a test, reproduction or operator clarification |
| Reviewer disagrees with checks | Store discrepancy and evaluate; not an automatic veto or acceptance |
| Subject has changed after verification | Re-verify exact new subject, invalidate stale verdict |
| High-risk data, security, irreversible effects or approval gate | Require policy-defined operator authority |
| All checks green but feature wrong in real use | Escaped defect, update eval set and acceptance matrix |

Autonomy means *the routine path no longer needs continuous manual checking*;
it does not mean high-risk or unobservable work can be accepted without
evidence or an authorized human choice.

## Experiments and measurable success

The experiments, their fixtures and their measures have one home:
[RES-0035](RES-0035-verification-evaluation-protocol.md), sections 5 to 7.
The first of them, sampling the recorded Escaped defects by cause, is done
in [RES-0034](RES-0034-verification-production-readiness-audit.md),
section 4, pending the operator's confirmation of the labels.

## Local review recommendation

Do not widen the graph engine, rewrite Runtime selection or introduce a
second controller to address a specification or evidence problem. If new
binding acceptance semantics are needed, produce a proposal or an ADR for
operator review before implementation. No STATUS Item or code change is
created by this research document.
