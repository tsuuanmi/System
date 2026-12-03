---
type: requirement
status: draft
reviewed: 2026-12-03
related: [requirements/purpose, requirements/vision, ADR-0002, ADR-0003, ADR-0012, ADR-0019, ADR-0020, ADR-0025, RES-0031, RES-0033, RES-0034, RES-0035]
---

# Stable System: definition, scope and usage gates

**Draft. A proposed definition for evaluating a future stable release;
no version meets it today, and nothing below has been measured against
it.** Two parts have different standing:

- The **stopping rule** (use before expansion; a stable release is a
  bounded, measured state) is the operator's direction of 2026-12-03,
  recorded as philosophy 15 of the [Charter](purpose.md#philosophy).
- The **gate S0 to S4**, with its numbers, is a proposal. It binds
  nothing until the operator approves it, and this page's status changes
  to `active` in that same change. The
  [decisions the operator still has to make](#decisions-the-operator-still-has-to-make)
  are listed below.

This does not change the release and approval mechanism of
[ADR-0019](../decisions/ADR-0019-a-release-is-cut-at-a-commit.md) or the
[release runbook](../operations/releases.md). The test-backed MVP stays
documented in the [Charter](purpose.md).

## The purpose of a stable version

The goal is not to keep updating System. The goal is to **use System
reliably for actual Software Development and Scientific Research**.
A stable System is a small, known, repeatable product that turns an
authorized task into verifiable results in both domains, preserves
work and evidence across failures, and does not need constant
operator supervision of ordinary execution.

**MVP complete != stable release attained.**
MVP proves selected technical contracts and smoke tests; stable adds
representative **real use, domain-appropriate verification, operational
recovery and an explicit support/maintenance boundary**. An unattended
session running is not by itself success, nor is a green research
citation checker enough to prove a scientific claim.

A specific release is *stable* only when:

1. Its scope is frozen and published;
2. Both primary use cases have real, reproducible acceptance evidence;
3. Essential reliability/authority and upgrade/rollback checks pass;
4. Unresolved critical defects are absent and known limitations are
   disclosed; and
5. The Operator explicitly approves the pinned release commit.

"Stable" is a release qualification, **not** a promise of no bugs,
infallible science, fully autonomous Intent planning or feature freeze
for all future versions.

## Exactly two primary workflows

| Use case | Input and deliverable | What constitutes acceptable evidence |
|---|---|---|
| **Software Development** | An authorized bugfix, feature or maintenance request against a real repository → reviewed code/commit/PR plus change explanation | Relevant tests including the failure/negative scenario where possible; exact-commit required checks; reproducible build or integration checks as applicable; authorized publication; no unexplained regressions |
| **Scientific Research** | A scientific question, hypothesis, literature synthesis or data-analysis task → reproducible research report and source/data/method Artifacts | Traceable primary sources and citations; explicit data provenance/license when data are used; transparent methods, assumptions, units and statistical uncertainty; reproducible calculations/analysis or explicit limits; no unsupported scientific conclusion |

Both must use the same Work/Attempt/Artifact/Verifier ownership and
DSH composition principles, with **different task-specific
verification capabilities**. A citation verifier can show that a quote
exists; it **cannot by itself** establish reproducibility, causal
validity, correct statistical inference or that a hypothesis is true.
Likewise, a successful code build does not prove the feature meets
the intended requirement. Any such gap must be shown as **unproved**,
not declared done.

Use [DoD evidence research](../research/RES-0031-definition-of-done-evidence-assurance.md),
[source-level verification audit](../research/RES-0034-verification-production-readiness-audit.md)
and [evaluation protocol](../research/RES-0035-verification-evaluation-protocol.md)
for what the current verifiers do and do not establish. Those research
plans add no blocker to the first stable qualification, and none of them
is a universal acceptance oracle.

## Decisions the operator still has to make

Each line is a value or a scope choice this page proposes and no record
approves. The gate is not usable until they are settled.

| Decision | Proposed here | Why it needs a decision |
|---|---|---|
| Tasks per domain | Three (S1, S2) | No measurement supports three over another number. The Host's records of 2026-11-01 to 2026-12-03 already hold 479 succeeded `develop` Works and 197 succeeded `research` Works ([RES-0035](../research/RES-0035-verification-evaluation-protocol.md), section 2), so a count alone separates nothing: what S1 and S2 add is the frozen scope and the acceptance evidence per task. |
| Dogfooding window | 14 calendar days (S3) | Chosen without data. |
| Repository contexts | Two when available (S1) | The Host's records hold Works for this repository and for DNA; whether both count is the operator's call. |
| What "Scientific Research" covers at the first stable release | A reproducible analysis is required (S2) | **The supported surface cannot meet it today.** The only Research Workflows, `research.yaml` and `research-source.yaml`, produce a report and its sources, and the only Research verifier checks quotations. No supported Workflow runs or re-runs an analysis, and stability mode below forbids adding one after the freeze. The choices are: (a) qualify the first release for source-backed literature research and record analysis as outside its scope; (b) add one analysis Workflow as a named scope decision before the freeze; (c) label the release stable for Software Development only. |
| Unattended execution | In scope unless recorded otherwise (S3) | The scheduled session exists; whether a stable release promises it is a product choice. |

## Proposed initial stable-release qualification: "Stable v1" gate

This section proposes a **concrete acceptance policy for the next
candidate release**. The name or semantic version number is chosen
only at release time; no 1.0.0 tag, stable claim or release date
is inferred from this policy. Preserve the exact commits, Work IDs
and evidence in the release review.

### S0 — Scope and repeatability

- [ ] Publish one frozen list of supported features, Workflows,
      Worker runtimes and repository/environment assumptions. New
      graph/planner/Intent-v2 features are explicitly outside scope.
- [ ] Build and run from a clean checkout using the documented
      install/update path, with version-pinned dependencies and no
      hand-edited private workspace required.
- [ ] Document user-facing instructions for both domains, including
      input, artifact retrieval, verification, failure diagnosis and
      authorization.
- [ ] A specific release commit and changelog/release evidence index
      identify what was checked. Documentation and code describe
      that **exact** release, not moving `dev`.

### S1 — Real Software Development usage

In the same recorded evaluation window:

- [ ] Complete **at least three non-toy development tasks**
      from real use, covering at least one bugfix and one feature
      or maintenance change. Each has an Intent/Task reference,
      a Work ID, an exact commit and acceptance evidence.
- [ ] Exercise at least two distinct repository contexts when
      available. If only one is available, explicitly record
      the narrower supported scope rather than imply
      multi-repository qualification.
- [ ] Include a realistic failure or failing check and observe
      repair/hold/recovery; record outcome and operator action.
- [ ] Changes that are accepted into a repository pass that
      repository's applicable exact-commit checks and effect
      authority gate. No successful Work is credited solely
      because its Worker reported "done".

### S2 — Real Scientific Research usage

In the same recorded evaluation window:

- [ ] Complete **at least three real scientific tasks**, including
      a source-backed literature/knowledge question and at least
      one reproducible analysis involving a dataset, calculation,
      simulation or equivalent inspectable method. A third task
      must independently exercise a distinct scientific question
      or a reproduction of an earlier result. (The analysis task
      depends on the scope decision above: no supported Workflow
      runs one today.)
- [ ] Store research question/hypothesis, assumptions, source/data
      provenance, methods, result and limitations as inspectable
      Artifacts, not only a conversation transcript.
- [ ] Check source attribution against actual material. For
      quantitative claims, re-run calculations or inspect the
      exact method and report uncertainty; when validation is
      unavailable, label the finding unproved or inconclusive.
- [ ] A domain-appropriate scientific acceptance review names
      what the evidence establishes and what it **cannot**
      establish. It must not mistake well-formed citations for
      scientifically correct conclusions.
- [ ] Record any human scientific judgment as an authorized
      decision instead of an implicit verifier pass.

### S3 — Operational reliability, safety and release

- [ ] Run System as the **primary tool** for both domains during
      a **14-calendar-day dogfooding window**, retaining dated
      Works and operator acts. The three tasks per domain may
      occur inside this window; no artificial daily activity
      quota is implied.
- [ ] Complete at least one unattended or automatically
      continued Work in each domain, or explicitly record
      that unattended execution is not part of the proposed
      stable scope. "Unattended" excludes authorized human
      approval or scientific decisions at named gates.
- [ ] Demonstrate restart/crash recovery and no loss of
      Work/Artifact/criteria/approval identity. No duplicate
      remote side effect after an unknown outcome; no
      unauthorized action or false exact-subject PASS.
- [ ] Exercise at least one upgrade and rollback/failed-upgrade
      path appropriate to the documented installation.
- [ ] Current-head unit, contract, package-layer, docs,
      real-Host and relevant smoke/security checks pass
      on the release commit. Any skipped check is disclosed
      and evaluated as a qualification risk, not silently green.
- [ ] No unresolved release-blocking defect is known:
      data/evidence loss, unauthorized side effect, wrong-subject
      acceptance, unsafe recovery, broken core workflow or
      unrecoverable installation/rollback. Lesser defects
      are documented with impact, workaround and owner.

### S4 — Measured usefulness and operator release decision

- [ ] Publish a short evidence ledger for the six or more
      real tasks: requested outcome, exact Work/Artifact links,
      verification coverage, duration, failed/held states,
      retries, operator interventions and costs where known.
- [ ] Record: verified success and escaped defects,
      recurring failures, time to verified resolution,
      operator minutes/touches, and unknown quota/cost values.
      **Do not fabricate a numeric performance win** without
      baseline and denominator.
- [ ] The Operator can complete meaningful tasks through
      System **without returning to manual agent orchestration
      for the normal path**; exceptional approvals and scientific
      decisions are counted transparently.
- [ ] Operator reviews limitations, waivers and metrics and
      explicitly approves the pinned commit as "stable".
      If any required check fails, call it a candidate,
      not stable; narrow scope only with an explicit
      documented product decision.

The thresholds above are release qualification criteria,
not claims of test results already observed. When insufficient
real scientific evidence exists, the result may be
"stable for Software Development only", **not** stable
for the two-domain product. A narrower label is more
accurate than relaxing Research criteria without a decision.

## Stability mode: how to stop endless updates

When the stable candidate is chosen:

1. **Freeze feature scope.** The MVP contracts and the two
   domain workflows are the supported surface. A new plugin,
   graph form, planner, dashboard, tracker or provider
   integration is not a stable-release prerequisite just
   because it was discussed in research.
2. **Prefer use over expansion.** Spend the qualification window
   on real Software Development and Scientific Research work,
   capturing missing evidence, defects and operator time.
   Research ideas stay in research until an observed case
   justifies promotion.
3. **Only three classes may enter the release candidate:**
   a blocking correctness/security/recovery defect; a
   broken supported Development or Scientific Research
   workflow; or documentation/test changes necessary to
   make a supported use case reproducible and honest.
4. **Maintain a separate future queue.** Graph orchestration,
   structured Intent v2, broader pluginization, integrations
   and UI can be candidates for later iterations. They
   do not reset the current stable gate unless they fix
   a demonstrated blocker.
5. **Stop when the gate passes.** Cut, review and use a stable
   release. Do not postpone it solely to implement the
   next attractive upstream feature. Continue improving
   later on `dev` with explicit versioning and changelogs.
6. **Protect the stable release.** Apply targeted maintenance
   fixes with tests and a clear rollback path. Breaking
   contract, migration or authority changes belong in
   separately reviewed future releases. (System has one release
   branch and no separate stable channel; this rule asks for none.)

This is a **usage-first release process**, not an arbitrary
date-based freeze. It explicitly discourages building features
that have not been exercised on real tasks.

## Definition of Done at release level

A release's own DoD is **not** "all planned Items checked".
It is:

> The pinned version can reliably carry out meaningful Software
> Development and Scientific Research work using documented
> inputs and supported environments; accurately report which
> outcomes have been proved and what remains uncertain; preserve
> evidence, authority and recovery; and be used by its operator
> as the primary tool for both workflows without constant
> manual supervision.

Once satisfied, **use the stable version**, measure actual
results, and refine the next version only from real needs.

## Sources and authority

- [Charter](purpose.md): current purpose, existing technical
  acceptance tests and product philosophy.
- [Vision](vision.md): future Intent/planning/milestone ambition,
  **not required to call the initial stable release stable**.
- [Release runbook](../operations/releases.md) and
  [ADR-0019](../decisions/ADR-0019-a-release-is-cut-at-a-commit.md):
  current release/upgrade/rollback mechanism.
- [Verification contracts](../architecture/artifact-verification.md):
  exact subject and criteria; current domain-specific verifiers.
- [Workflows](../../packages/workflows/README.md):
  current executable Development and Research Workflows.
- [What the verifiers establish today](../research/RES-0034-verification-production-readiness-audit.md)
  and the [evaluation protocol](../research/RES-0035-verification-evaluation-protocol.md):
  the observed baseline and the limits of the Research verifier; no
  automatic scientific truth oracle is asserted.

This page is a **draft policy**. A stable release stays unqualified
until the operator approves the gate, the evidence is produced, and
the operator approves that release. The page admits no Item, alters
no Host behaviour and grants no Worker a new Effect privilege.
