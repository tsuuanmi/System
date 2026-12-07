---
type: requirement
status: active
reviewed: 2026-12-03
related: [requirements/purpose, requirements/vision, ADR-0002, ADR-0003, ADR-0012, ADR-0013, ADR-0019, ADR-0020, ADR-0025, RES-0031, RES-0033, RES-0034, RES-0035]
---

# Stable release: definition, scope and usage gate

**The gate a release of System passes before it is called a stable
release. No release has passed it, and nothing below has been measured
against it.** The operator settled it on 2026-12-03 (Intent
`701b95cf11b4`, "Stable release gate v1"); on 2026-12-07 Intent
`095ad8bd1a0c`, "Stable release gate v2", replaced it for the table of the
two use cases and the frozen scope, and for nothing else. A change to it
is a new Intent.

It does not change the release and approval mechanism of
[ADR-0019](../decisions/ADR-0019-a-release-is-cut-at-a-commit.md) or the
[release runbook](../operations/releases.md). The test-backed MVP stays
documented in the [Charter](purpose.md).

## Why a stable release

The goal is not to keep updating System. The goal is to **use System
reliably for real Software Development and Scientific Research**
(Charter, philosophy 14). The MVP proves chosen technical contracts with
smoke tests; a stable release adds real use, evidence that fits each use
case, recovery in operation, and a stated boundary of what is supported.

A stable release is a qualification of one pinned commit. It is not a
promise of no bugs, of true science, of autonomous planning, or of a
feature freeze for later versions.

## The two use cases

A Work counts for one use case, by what is accepted
([GLOSSARY](../../GLOSSARY.md)): a statement about the world is
Scientific Research, the behaviour of software is Software Development.

| Use case | What is delivered | Evidence that counts |
|---|---|---|
| **Software Development** | A merged change that fixes a bug, adds a feature or maintains a repository | The repository's required checks on the exact commit, a test of the failing or negative case where one can be written, the merge re-check, an authorized publication |
| **Scientific Research**, from sources | A report that answers a question, with its sources (`research`) | Quotations found at their URLs, and the operator's confirmation of what the report establishes |
| **Scientific Research**, an analysis | A change in a repository: the code, the result and the text that states the finding (`develop`) | The repository's required checks re-running the analysis from an input identified by a hash in the repository |

No analysis Workflow exists and none is added: an analysis is a change
whose checks re-run it. An analysis and a report need no link to each
other.

## Frozen scope

- **Runtimes qualified:** `claude-code` and `codex`, and the `web`
  Runtime for the `research` Workflow only (the Sites ChatGPT and
  Gemini): a defect of it that stops `research` blocks the release.
  Antigravity stays available and is not qualified.
- **Workflows qualified:** `develop` (with `checks`, `ship` and `merge`)
  and `research`. `research-lanes`, `critique`, `plan`, `brainstorm` and
  `maintain` stay available and are not qualified.
- **Unattended execution:** in scope for Software Development, out of
  scope for Scientific Research.
- **Outside the scope:** a structured Intent schema, a planner that admits
  Work, a graph across Items or repositories, a new UI, a new plugin.

## The gate

### S0 Scope and repeatability

- [ ] The candidate is one pinned release commit, named by the Intent of
      the qualification (below). Documentation and code describe that
      commit, not moving `dev`.
- [ ] It is installed and updated by the documented path, from a clean
      checkout, with pinned dependencies.
- [ ] The instructions for both use cases say how to give a task, read its
      Artifacts and its Verdicts, diagnose a failure and approve.

### S1 Software Development

- [ ] At least **three counted tasks**, with at least one bugfix and one
      feature or maintenance change.
- [ ] They are in **DNA and T2D, both present**. System's own Items do not
      count here: during the freeze System takes only blocking fixes.
- [ ] One real failure or failing check is seen through its repair, hold
      or recovery, with the operator's acts recorded. A blocking fix in
      System counts for this line only.
- [ ] At least one Item is carried to its merge by the Scheduled session
      with no operator act but an Approval.
- [ ] No Work is credited because its Worker said it was done.

### S2 Scientific Research

- [ ] At least **three counted tasks**: at least two answered from cited
      sources, and at least one analysis.
- [ ] **An analysis counts** only when the required checks re-run it on
      the machine where System's checks run, with its input identified by
      a hash kept in the repository. Otherwise it is recorded as
      "reproducibility not shown" and this line is not met.
- [ ] **Scientific acceptance:** for each counted task answered from
      sources, the operator reads the report and stores a `confirmation@1`
      on that exact report Artifact, with a note of what the evidence
      establishes and what it does not. A citation pass alone is never
      that acceptance.

### S3 Reliability and release

- [ ] System is the primary tool for both use cases through the window.
- [ ] A restart or crash loses no Work, Artifact, criteria or Approval;
      no effect is applied twice after an unknown outcome; no Verdict for
      another subject counts as a pass.
- [ ] One update and one rollback or failed update are exercised.
- [ ] The checks of `.system/checks.yaml` pass on the release commit for
      the `release` event. A skipped check is named and weighed, not
      silently green.
- [ ] No release-blocking defect is open: lost data or evidence, an
      unauthorized effect, a pass for the wrong subject, an unsafe
      recovery, a broken qualified Workflow, an install that cannot be
      rolled back. Lesser defects are listed with impact and workaround.

### S4 Evidence and the operator's decision

- [ ] The **evidence ledger**: at the end of the window a caller session
      builds it from the records (`work report`, `work trace`) for the
      counted Works, with the operator's confirmations. It is stored as an
      Artifact and cited in the release pull request; the repository gains
      no new kind of document.
- [ ] It reports verified success, Escaped defects, recurring failures,
      time to verified resolution and operator acts, each with its
      numerator and denominator; unknown cost is written as unknown.
- [ ] The [known limits](#known-limits-disclosed-not-fixed) are cited.
- [ ] The operator reads it and approves the pinned commit as the stable
      release. A gate line not met means the commit is a candidate; the
      scope narrows only by a recorded decision.

When Scientific Research does not pass S2, the release may be called
stable for Software Development only. A narrower name is more accurate
than a relaxed line.

## Counted tasks and the window

- **A task is counted** only when its Task carries the Intent of the
  qualification at admission (an Item's `(intent: ...)`, or the Intent in
  the Task's context). None is added after its result is known.
- **The window starts** on the day the operator settles that Intent, which
  names the candidate release commit. It is a second Intent, not the one
  that settled this page, and it is not settled before the current
  restructuring is released and Works run through System again.
- **The window lasts** at least 14 calendar days, with no daily quota. It
  ends when the counted tasks are complete and at least 7 consecutive days
  of use have followed the last blocking fix.
- **A blocking fix** enters the candidate and does not restart the window.

## Stability mode

Once the window has started:

1. **The scope is frozen.** A new plugin, graph, planner, dashboard or
   integration is not a prerequisite because research discussed it.
2. **Use comes before expansion.** The window is spent on real tasks,
   recording missing evidence, defects and the operator's time.
3. **Three kinds of change enter the candidate:** a fix of a blocking
   correctness, security or recovery defect; a fix of a broken qualified
   Workflow; documentation or tests that make a supported use
   reproducible and honest.
4. **Later ideas wait** on `dev` for a later version. They do not reset
   the gate unless they fix a blocker seen in use.
5. **Stop when the gate passes.** Cut, review and use the stable release.
6. **Protect the stable release.** Maintenance fixes come with tests and
   a rollback; a change of contract, migration or authority belongs to a
   later, separately reviewed release. System has one release branch and
   no separate stable channel; this rule asks for none.

## Known limits, disclosed not fixed

Each is by design, none has caused a recorded Escaped defect of its kind
unless said, and each is looked at again on the first one
([RES-0034](../research/RES-0034-verification-production-readiness-audit.md),
section 3):

- A pinned check runs scripts the change may rewrite (V-01).
- A weakened or deleted test is disclosed, not judged (V-02).
- Satisfied rests on tests the implementing Worker names (V-03).
- Selection and reuse trust a check's `paths` (V-04; one recorded defect).
- A citation pass says the quotations are at their URLs, not that a claim
  follows from them, and sources that cannot be read are not counted
  (V-06).

## What "done" means for a release

Not "every planned Item is checked", but:

> The pinned release reliably carries out real Software Development and
> Scientific Research in the frozen scope; says which outcomes were
> proved and what remains uncertain; keeps evidence, authority and
> recovery; and is the operator's primary tool for both, without constant
> supervision.

## Sources

- [Charter](purpose.md): purpose, the MVP's tests, philosophy.
- [Vision](vision.md): the later direction; nothing in it is required
  here.
- [Release runbook](../operations/releases.md) and
  [ADR-0019](../decisions/ADR-0019-a-release-is-cut-at-a-commit.md): the
  release mechanism.
- [RES-0034](../research/RES-0034-verification-production-readiness-audit.md)
  and [RES-0035](../research/RES-0035-verification-evaluation-protocol.md):
  what a pass proves today, the observed baseline, and the experiments
  that run inside the window.

This page admits no Item, alters no Host behaviour and grants no Worker a
new Effect privilege.
