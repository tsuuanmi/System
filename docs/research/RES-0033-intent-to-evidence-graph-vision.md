---
id: RES-0033
type: research
status: active
date: 2026-12-03
summary: Explore an Intent-led, graph-coordinated, evidence-gated System across projects, with milestone-level human oversight.
related: [RES-0025, RES-0028, RES-0029, RES-0030, RES-0031, RES-0032, ADR-0002, ADR-0003, ADR-0012, ADR-0020, ADR-0025]
---

# Intent to evidence: the long-term System product vision

The future user-facing direction now lives in the **draft**
[Vision](../requirements/vision.md), and the capability boundary
philosophy in [Everything Is A Plugin](../architecture/plugin-composition-principles.md).
This research document retains the detailed design hypotheses and
failure cases, not a second authoritative Product Charter.

**Stable release constraint:** the MVP is already implemented; the
[stable release gate](../requirements/stability.md) prioritizes
actual use in **Software Development and Scientific Research**.
The graph/planner ideas below are **not prerequisites** for the first
stable release unless a measured real-work failure establishes a blocker.
Do not expand this research into new Items to postpone usage.

**Operator direction of 2026-12-03**
(said by the operator in the review session of pull request #726;
that session's decisions are Intent `701b95cf11b4`).
**Research / future-facing architecture
hypothesis, not an approved ADR, a new package, a replacement mandate, or
an assertion of current capabilities.** The purpose of studying Beads,
Gas City, Zeroshot, Paperclip and other projects is to **learn proven
mechanisms**, not to replace System or ship competing frameworks.

> Intent drives the work. Evidence determines completion. Humans govern
> exceptions.

A user should eventually provide an Intent expressing a desired outcome.
System should convert it into independently observable, dependency-ordered
Items and Works; execute eligible branches in parallel and wait for genuine
dependencies; preserve every decision, output and codebase change; verify
whether the *original outcome* was achieved; and show a person only useful
milestones, metrics, exceptions and the final result. This is **supervised
autonomy**, not absence of oversight or a promise of infallible verification.

## 1. Non-negotiable distinctions

1. **Learn, do not assume replacement.** The research program compares
   mechanisms against current System and measures real bottlenecks. A future
   replacement, fork or new plugin is a *separate decision* needing proof,
   explicit authority, rollback, and an accepted ADR where relevant.
2. **Intent is the goal; an Item is planned work; a Work is execution.**
   An Intent may have revisions, multiple milestones, multiple repositories,
   many Items, several Works per Item and many recorded Attempts.
   A Work's finished status cannot by itself settle the Intent.
3. **Completion is evidence-based.** Implementer messages, green tests,
   review agreement and a merged PR are different observations. A
   trustworthy outcome must map agreed acceptance obligations to suitable
   proof tied to the exact result, then evaluate remaining uncertainties.
4. **A project is not a black box.** Structured identities, links, changes,
   provenance, decision reasons, review findings, failure causes and the
   verified state must be queryable without replaying conversations.
5. **Humans set authority and exceptions.** Operator approval should be
   required for new/expanded risk, unclear intended behavior, irreversible
   effects or missing oracles, not every routine Worker turn. Approval can
   be delegated *within preapproved scope and budgets*, never self-granted
   by a Worker.
6. **No silent architecture change.** Existing
   [Charter](../requirements/purpose.md), [ADR-0012](../decisions/ADR-0012-host-carries-works-on-never-picks-items.md)
   and [ADR-0020](../decisions/ADR-0020-the-scheduled-session-is-a-deterministic-caller.md)
   currently put Item selection, Task preparation and submission in a
   caller, not the Host. A future "System automatically plans Items" is a
   **product capability** that could be implemented in a separate
   planning/caller boundary. It is **not implemented** and does not give
   the Host permission to self-authorize new Work.

## 2. What exists now versus the future model

| Concern | System today (dev 123741c094c1) | Desired research direction |
|---|---|---|
| Intent | `intent@1` content-addressed Artifact with title, Markdown body, optional supersedes and settledBy | Schema-first outcome, constraints, acceptance, budget and stable logical Intent ID linked to immutable revisions |
| Item | Repository STATUS.md line, explicit after/released edges, derived state and Claim | Proposed, accepted, versioned, queryable Item dependency graph; cross-project references only if authorized |
| Planner | Caller session decides Items; the `plan` Workflow proposes Item lines from an Intent for the caller to submit; Scheduled caller is deterministic and model-free | Optional plan-proposal Worker plus policy-checked caller, with typed rationale and plan revision records |
| Work | Durable Work, Attempts, step DAG, pinned Workflow and Artifacts | Keep; relate many Works to one Item/Intent and cross-Work dependencies without duplicating execution truth |
| Execution | Eligible Workflow steps dispatch in parallel by capability/quota; retry and recovery | Keep; extend graph observations and dependency wakeup only when required by actual multi-Work use cases |
| Verification | VerifierPort pins criteria and checks exact Artifact and stored evidence | Add *acceptance completeness* and traceability: was the objective itself captured and proved? |
| Deliverables | Immutable Artifact refs, exact commit/effect/PR evidence | Queryable lineage graph from Intent -> Item -> Work -> output -> evidence -> delivery |
| Progress | STATUS and Work reports, with derived state | Live materialized read views, milestones, confidence/coverage gaps, risk and next human decision |
| Approval | Operator-only actions/holds and approved effects | Policy-based oversight at agreed milestones, changes in scope and exceptional risk |
| Reporting | `work report` metrics for verified Item throughput | Verified Intent/milestone progress, meaningful outcome/quality measures, unknown evidence and operator time |

The distinction between **content identity** and **logical identity** matters.
An immutable content-addressed Artifact ID identifies one revision's bytes;
a human-stable `intentId` can identify the goal across refinements. Do
not mutate an existing Intent Artifact to change requirements. A revision
creates a new Artifact and explicit `supersedes` lineage; an admitted Work
remains pinned to the revision it accepted.

## 3. Schema-first Intent: structured core, Markdown as an optional view

Current `intent@1` is *already* a strict zod schema, so "JSON instead of
Markdown" should **not** be described as starting from an unstructured
system. Its `body` is Markdown with Outcome/Why/Constraints/Out of scope;
the future gap is machine-readable *fields inside the Intent*, evidence
mapping, graph links and long-lived stable Intent identity.

A future `intent@2` or dedicated typed projection is a **possible
migration**, not an implementation decision. Use JSON Schema or zod
(whichever fits current contracts) with schema-versioned, strict parsing;
retain a human-friendly Markdown rendering generated from those fields.

**Illustrative instance (NOT the current `intent@1` schema/API):**

~~~json
{
  "schema": "system.intent.proposal/v1",
  "intentId": "intent-2026-0042",
  "revision": 1,
  "title": "Deliver a survey product with auditable AI analysis",
  "requestedOutcome": "A factory admin can create surveys, collect responses and review permission-scoped analysis.",
  "projects": ["survey-api", "survey-web", "analysis"],
  "scope": {
    "must": ["survey creation", "response collection", "analysis evidence"],
    "mustNot": ["expose private responses", "change unrelated repositories"]
  },
  "acceptance": [
    {
      "id": "C1",
      "claim": "A permitted admin can create and publish a survey.",
      "oracle": "integration-test",
      "proof": "tested-api-result",
      "negativeCase": "unauthorized role denied"
    },
    {
      "id": "C2",
      "claim": "Only authorized roles can inspect response analysis.",
      "oracle": "access-control-test",
      "proof": "tested-exact-commit",
      "negativeCase": "cross-tenant access refused"
    },
    {
      "id": "C3",
      "claim": "Analysis can be reproduced against the approved test dataset.",
      "oracle": "reproducibility-check",
      "proof": "dataset-and-report-artifacts"
    }
  ],
  "delegation": {
    "allowed": ["propose-items", "run-admitted-work", "open-draft-pr"],
    "requiresOperator": ["expand-scope", "change-acceptance", "production-deploy"],
    "limits": { "maxConcurrentWorks": 3, "maxPlanningRevisions": 3 }
  },
  "milestones": [
    { "id": "M1", "outcome": "API contract and authorization proved" },
    { "id": "M2", "outcome": "End-to-end journey proved" },
    { "id": "M3", "outcome": "Analysis reproducibility and delivery proved" }
  ]
}
~~~

No credential values, arbitrary shell commands or implied new EffectPort
permissions belong in an Intent. A signed-off acceptance matrix is input
to a pinned Workflow/Verifier selection, not a raw prompt that overrides
System's safety policies. Model-suggested requirements remain **proposals**
until a caller/operator authorized by policy accepts the revision.

Important Intent states to model or derive:
**draft**, **clarification needed**, **approved scope**, **planned**,
**executing**, **partially evidenced**, **blocked**, **outcome proved**,
**delivered**, **closed**, **superseded**. These are separate from the Work
state machine; never flatten all of them into `done/todo`.

## 4. Hierarchy and graphs: five different meanings of an edge

~~~text
Operator Intent (stable logical ID)
  | revision -> immutable intent@version Artifact
  |
  +--> Milestone M1: API + permissions  -----+
  |       |                                  |
  |       +--> Item: define contract         |
  |       |      +--> Work -> Attempts        |
  |       +--> Item: build API  <---blocks---+
  |       +--> Item: authorization tests
  |
  +--> Milestone M2: UI integration
  |       +--> Item: UI implementation (waits for API contract)
  |       +--> Item: accessibility checks (can start independently)
  |
  +--> Milestone M3: analysis and delivery
          +--> Item: reproducible analysis (can start independently)
          +--> Item: end-to-end verify (waits for API + UI + analysis)
          +--> Item: publish (requires exact-subject proofs and authority)
~~~

**Graph layers must not be confused:**

- **Intent-to-Item decomposition graph:** relation `fulfills` or
  `partOf`; accounts for goal coverage, not execution authority.
- **Inter-Item dependency graph:** `blocks`, `waitingFor`,
  `discoveredFrom`, `relatesTo`; only declared blocking edges
  affect readiness; project boundary and cycles checked.
- **Inter-Work execution graph:** admitted Work IDs, prerequisites, shared
  Artifact references, concurrency, cancellation and durable wakeup.
  **Not a current Host graph contract.**
- **Intra-Work Workflow DAG:** already implemented with `dependsOn`,
  ready-step fan-out, verify/effect/accept and bounded retries
  ([ADR-0002](../decisions/ADR-0002-work-primitive-configured-workflows.md)).
  Do not rebuild.
- **Evidence/acceptance graph:** `proves`, `refutes`, `derivedFrom`,
  `supersedes`, `appliesToSubject` link acceptance claim -> verifier
  criteria/version -> exact Artifact/commit -> evidence -> verdict.
  A plan graph that executes perfectly can still fail this graph.

For example, M2 can be "implementation done" while not "accepted": E2E
or access-control proof may still be missing. A new code commit invalidates
verdicts for the old commit; any aggregated milestone must reflect the
staleness instead of retaining a green badge.

## 5. From Intent to Work: planning as a bounded, reviewable product step

A future planning capability should turn a *bounded, approved scope* into
a typed **Plan Proposal Artifact**, not directly create arbitrary Works.
A typical pipeline is:

1. **Capture:** record operator intent, projects, intended outcome and
   explicit scope or uncertainty; assign stable logical ID and immutable
   revision ID. Validate identity and schema.
2. **Clarify/assure:** identify missing definitions, safety constraints,
   unresolved acceptance oracles and contradictions. Escalate genuinely
   underdetermined intent rather than silently choose a business outcome.
3. **Decompose:** candidate milestones, Items, dependencies, expected
   output Artifacts, Work capabilities, risk labels and acceptance
   obligations. Every Item cites the originating Intent claim(s).
4. **Compile:** deterministic graph validator checks ID uniqueness,
   cycles, dependency scope, resource/parallelism limits, capability
   availability, impossible deadlines, orphaned claims and forbidden
   effects. Planning text is untrusted until validated.
5. **Authorize:** policy/caller accepts a plan only *within existing
   delegation*. Changes in scope/approval/acceptance or cross-project
   effects require operator decision. The Host remains an admitted-Work
   executor as accepted by ADR-0012.
6. **Schedule:** caller admits eligible Item Work through existing Host
   APIs; ready branches run concurrently subject to account slots, quota
   and shared-resource limits. Waiting is a durable state with a concrete
   dependency, not a sleeping model process.
7. **Execute:** each Work runs its pinned Workflow. System captures
   Artifacts and failed/partial outputs; on retry, previous evidence is
   made explicit to another capable Worker.
8. **Verify:** objective-to-evidence coverage plus exact-subject
   Verifier results. Failed checks can trigger bounded authorized repair;
   inconclusive and missing proof remain explicit, not success.
9. **Re-plan:** a changed scope or discovered blocker yields a new plan
   proposal with provenance and graph diff. No agent silently rewrites
   approved criteria, drops mandatory Items or expands budget.
10. **Milestone review and delivery:** compute milestone evidence,
    report achieved vs unproved criteria, cost and risks. Ask the operator
    only when policy demands a choice; deliver the final Intent-level
    result with a complete trace of proof and effect outcomes.

**Where a planner lives:** an optional planner/coordination caller may be
a Worker-mediated service outside the core Host. The *proposal-generating
model* is not the trusted admission controller. Authorization,
idempotency, readiness, replay and effect handling remain deterministic
System operations. This avoids contradicting ADR-0012 while exploring
the user's more autonomous product expectation. A real architectural
promotion must document whether and how ADR-0012 is amended.

**Concurrent graph semantics:** readiness means *all necessary
predecessors' declared gates have succeeded*, not merely "a previous
process exited". Bounded fan-out, memory/CPU, quota and repository
write-conflict constraints matter. Shared-state conflicts and cross-repo
deliveries must be explicitly reconciled. Failed upstream steps do not
automatically make their dependents "done"; mark blocked/held/incomplete.

## 6. Definition of Done belongs at three levels

| Level | Question | Example evidence |
|---|---|---|
| Step / Work | Did this exact attempt produce a valid output for its pinned step criteria? | `verdict@1`, check-run, exact Artifact, version |
| Item / Milestone | Do the dependent results jointly meet the declared functional/nonfunctional obligations? | Acceptance coverage, integration evidence, merged result, no stale subjects |
| Intent / Outcome | Has the original requested objective actually been achieved inside its approved scope? | End-to-end acceptance, user-visible outcome proof, delivery/operations evidence, declared exceptions |

An Intent-level "proved" requires more than *all Works terminal*.
Define a **proof coverage report** for each criterion:

- `proven`: mandatory valid evidence exists for the current subject.
- `refuted`: an authoritative check establishes the criterion is false.
- `unproved`: no adequate evidence or oracle has been supplied.
- `inconclusive`: attempted evidence cannot decide.
- `stale`: evidence applies to an earlier subject or criteria revision.
- `not-applicable`: explicitly justified and authorized exclusion.

These are **proposed derived reporting terms**, not replacements for
current VerifierPort `pass|fail|inconclusive|error` or the existing
Work status. Do not create an LLM oracle that declares "all requirements
met". The model can identify potential omissions and generate test cases;
deterministic tests, reproducible observations and domain-specific
authoritative Verifiers still decide configured measurable criteria.

If an outcome genuinely cannot be proven automatically (human usability,
subjective research utility, financial/regulatory sign-off), make it a
named milestone requiring the appropriate human decision. The goal is
*minimal necessary* operator attention, not an unsafe zero-human rule.
See [RES-0031](RES-0031-definition-of-done-evidence-assurance.md).

## 7. Explainable progress: no opaque codebase or status theater

The operator should not need to read every session transcript. A
read-only **Intent view**, derived from authoritative Work/Artifact and
repository data, ought to answer:

- Which approved Intent revision and outcomes are we working towards?
- What percentage of mandatory acceptance obligations has *real proof*,
  and how many remain unproved/inconclusive/stale? Do **not** equate
  number of completed tasks with outcome completeness.
- Which Items/Works are ready, executing, waiting, blocked, held or failed?
  What exact dependency and evidence explains each wait?
- Which code changes and files were produced and merged, by which Work,
  against which base/commit? Which checks/criteria ran, which were skipped?
- Which Workers/Accounts acted, and which quotas/cost estimates are known,
  unknown or stale?
- Why was a plan changed? Who/what proposed it, who approved it, and
  which results became invalid?
- When is the next milestone? Which action truly requires a human?
  What happens if that decision is delayed or denied?

The view must link to original Artifacts, diffs, CI runs, decisions and
failure evidence; it must not copy a mutable "current truth" into another
database. Long-term storage can be a projection/index if needed, but
a cache is not a second Work authority.

Codebase health can be summarized through repository-change boundaries,
test changes, dependency graph/owners, interface/API compatibility,
architectural checks, integration failures and reverted defects. Do not
invent quality scores without validating their relevance. Make incomplete
work visible rather than letting green percentage bars hide it.

**Example milestone report (illustrative, not measured):**

~~~text
Intent intent-2026-0042 / revision 1
  M1 API + permissions: 4/5 acceptance claims proven
      1 unproved: authorization negative-case test has no valid evidence
      next: new verifier/test proposal; no human required yet
  M2 UI integration: running (2 Items ready, 1 blocked by API contract)
      changed code: 2 proposed commits; no accepted merged result yet
  M3 analysis: 1/3 proven, 1 inconclusive, 1 waiting
      next human checkpoint: approve external dataset use
  Overall: 5/11 claims proven, 2 unproved, 1 inconclusive,
           3 not yet attempted; no claim of "46% complete"
  Operator action: approve dataset scope or continue without dataset
~~~

Separate counts/proof validity from "percent finished". Forecasts,
metrics and milestone ETAs may be helpful, but must be labeled estimates
with missing-data and uncertainty indicators.

## 8. Inspiration from upstream (patterns, not mandates)

| Project / source | Pattern to learn | Why it does not become System truth |
|---|---|---|
| [Beads](https://github.com/gastownhall/beads) | Typed Item graph, dependencies, ready frontier, discovered-from provenance and claims | Issue close is not a Work or exact Artifact verdict |
| [Gas City](https://github.com/gastownhall/gascity) | Formula compilation, graph readiness, explicit controller-only control nodes | A second controller/store would split authority |
| [Zeroshot](https://github.com/the-open-engine/zeroshot) | Typed graph, parallel join/choice/loop, independently reviewed branches, bounded repair and structural proof | Model review alone cannot be an authoritative verifier |
| [Paperclip](https://github.com/paperclipai/paperclip) | Goal hierarchy, tasks, approvals, cost/role policy, attention views | Business-org hierarchy and its task state are not System Work ledger |
| [Sortie](https://github.com/sortie-ai/sortie) | Issue-to-work reconciler, feedback loop, bounded workers | Tracker must not automatically authorize effects |
| [Symphony](https://github.com/openai/symphony) | Executable spec-first orchestration and deterministic claims | Engineering-preview runner is not a trusted replacement |
| [Orchestrator.inc](https://github.com/OrchestratorInc/agent-orchestrator) | CI failures and review comments routed to owning executor | Failed CI is evidence, not an independent completeness guarantee |
| [LoopForge](https://github.com/Tencent/LoopForge) | Conditional delivery workflow and human decision gates | External workflow cannot widen trusted approval scope |
| [Agent Substrate](https://github.com/agent-substrate/substrate) | Resource/isolation and agent lifecycle ideas for large fleets | Infrastructure scale alone is not a current System requirement |

Refer to [maintenance screen](RES-0030-active-orchestrator-maintenance-screen.md)
for activity, release cadence and maintainer concentration, and the
[full catalog](RES-0025-agent-orchestration-landscape-20261203.md)
for linked upstream evidence. Do not turn an architecture aspiration
into a GitHub star ranking.

## 9. The smallest evidence-led discovery path

**Stage A — Traceability / no new writer:** record 10–20 concrete
operator Intents, their existing Item/Work/Artifact connections and the
actual Done-when evidence. Prototype a derived Intent -> Item -> Work ->
Artifact -> Verdict report. Measure incomplete linkage, misreported
success, inability to explain blockers, and operator navigation time.
Reuse today's `intent@1`, Work ledger, STATUS parser and VerifierPort.

**Stage B — Structured Intent draft and DoD projection:** separately
prototype validation and rendering of a strict structured Intent
proposal. Compare to the existing `intent@1` schema; measure whether
the outcome, constraints and acceptance/evidence mapping improve
missed-requirement detection. No migration or new state table.

**Stage C — Plan proposal, not auto-admission:** use an optional planning
Worker to produce a bounded Item graph proposal and rationale, then run
deterministic cycle, capability, authorization and coverage checks. Compare
manual decomposition to generated candidates. Keep current caller/Host
boundary and operator review before admission.

**Stage D — Dependency automation:** only after a proven need spanning
many Items/projects, test an *external deterministic caller* that watches
verified predecessors and admits authorized successors. Use existing Host
Claim, Work and Work event truth. Test restart, duplicate dispatch,
blocked sibling, quota exhaustion, cross-repository access and stale
upstream result. Do not put a planning model inside the Host.

**Stage E — Intent-level acceptance:** build a read-only aggregation from
exact-subject verdicts to accepted Intent criteria. Introduce a new
optional domain-specific Verifier only where no existing capability
can decide an outcome. Test false positives/escapes and manual escalation.

**Stage F — Milestones:** deliver human attention at configured review
points, with evidence links, scope/quality metrics and honest unknowns.
After a user-approved trial, consider promotion to product requirements,
ADRs, migration design and implementation Items in distinct PRs.

Nothing in this research changes the current
[ADR-0012](../decisions/ADR-0012-host-carries-works-on-never-picks-items.md).
The future state may merit a new accepted ADR or an explicit amendment
if the operator chooses a different caller authority model.

## 10. Non-negotiable adversarial tests for any realization

| Case | Must happen |
|---|---|
| A planning agent invents a new requirement or budget | Proposal only; unauthorized change rejected |
| Intent revised after Work admitted | Current Work stays pinned to original; dependent proof re-evaluated explicitly |
| Dependent Work wakes on upstream "done" with no evidence | Not admitted; require applicable predecessor gate |
| Two planners discover the same Item or retry after timeout | One logical accepted Item/Claim; no duplicate effect |
| Cross-project Work modifies out-of-scope code | Authorization and repository policy refuse |
| Parallel Works write conflicting code in shared repository | Isolated outputs, explicit reconciliation/merge, no silent overwrite |
| Reviewer approves wrong commit or outdated criterion | Invalidate; never count evidence as current |
| Required acceptance outcome has no oracle | `unproved`, escalate or create a test; never green |
| Worker closes task but post-merge check fails | Milestone/Intent not delivered |
| Work/plan restart while waiting for other Work | Durable blocking reason and deterministic wakeup |
| All steps ended but an Intent outcome is missing | Intent remains partially evidenced/unproved |
| User requests no intermediate review | Respect delegated scope; require human only at non-delegable gates |
| Operator declines risky effect or changes acceptance | Record decision and reconcile graph without assuming approval |
| Metrics unavailable | Report unknown; do not infer zero cost or fabricated completeness |
| A tracker or Beads is offline | Already admitted Works recover from System records |

## Review conclusion

The near-term direction is **not** "replace Work with Beads", "replace
System with an orchestrator", or "add more agent reviewers". It is:

1. Preserve the proven execution plane.
2. Make user Intent structured, versioned, and traceable.
3. Learn dependency graph, planning and control-flow techniques for
   *future* cross-Item orchestration without bypassing current boundaries.
4. Make verification test the declared **outcome**, not merely a running
   checklist of implementation commands.
5. Expose milestones and evidence so a human supervises decisions and
   results rather than every intermediate step.

This vision should guide *what to investigate next*, not be treated as a
commitment to replace any existing package, external tool, storage format,
Host API or accepted governance boundary.
