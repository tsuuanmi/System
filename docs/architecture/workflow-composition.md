---
type: architecture
status: active
reviewed: 2026-11-30
decided-by: [ADR-0002, ADR-0006]
covers: [packages/work/src/workflow.ts, packages/workflows/*.yaml]
---

# Work primitive and declarative Workflow composition

**Accepted architecture; `system.workflow/v1` is implemented** by
[`@system/work`](../../packages/work/README.md); its compiler and the
[executable configs](../../packages/workflows/README.md) are the authority for exact
v1 syntax. The examples below are conceptual sketches, **not runnable v1
examples**. The [Brainstorm composition](brainstorm-composition.md) adds a
third domain without a new controller. Work/Task
is the basic durable unit. A Workflow is a versioned **config file** interpreted
by a single generic Work Controller; it is not a code module per use case.
The decision is [ADR-0002](../decisions/ADR-0002-work-primitive-configured-workflows.md).
The Scheduled session ([ADR-0020](../decisions/ADR-0020-the-scheduled-session-is-a-deterministic-caller.md))
never runs `packages/workflows/plan.yaml`; only the Operator's caller session does (`plan.yaml` proposes a YAML stream of `item@1` files (a base without a tracked `.system/items/` is refused), verified by `plan.items-check`, ADR-0033 decision 6).

## Ownership and lifecycle

| Concept | Responsibility |
|---|---|
| Work/Task | durable identity, objective, outcome, current status, artifact refs |
| Attempt | one Worker execution against frozen input references |
| Workflow definition | ordered/dependent steps, capability requirements, artifact mappings, verification policies; external data |
| Admitted workflow snapshot | canonical resolved config and its hash/Artifact ID used by one run |
| Worker adapter | obtains authorized artifact inputs, executes a step, returns Artifact IDs and observations |
| Verifier capability | checks an exact artifact against versioned criteria and records verdict |
| DSH composition | decides which plugins/services/Worker adapters are actually enabled |

**Normal single Task:** one direct admission -> execute -> produce artifact ->
verify if required -> terminal outcome. It does **not** need a user-authored
workflow YAML or a multi-node DAG.

**Configured Workflow:** one Work may encompass dependent steps. Runtime
creates subordinate attempts or internal step records, but preserves a
single accepted config version for that run. The config is read from an
external file, validated, canonicalized and recorded at admission.

## Authoring vocabulary

Configured Worker IDs may be hints; default selection is capability-based,
never hardcoded to a vendor. Bounded time, retry and concurrency policies are
added only where necessary.

## The implemented vocabulary: `system.workflow/v1`

Top level: `schema: system.workflow/v1`, `id`, a positive integer `version`,
and 1 to 32 `steps`. Each step has an `id`, optional `dependsOn`, and exactly
one form:

| Form | Fields | Meaning |
|---|---|---|
| Worker step | `capabilities`, `outputs`, optional `inputs` (`name: $work.input` or `$steps.<step>.<slot>`), optional `instructions` (a string, or `{ file: <path> }`: the file beside the Workflow file, read and pinned as text at admission like a Sub-workflow, ADR-0027; a missing file refuses the admission naming it), optional `retry` (with `rerunUnchanged`, sc-9), optional `mayBeEmpty`, optional `optionalOutputs` (written only when they apply; read only by a step with `when` naming one; on a step whose first output is judged, one counts only from an attempt that started from the Task's base and changed nothing: from a reopened attempt with a `previous` change or from one that changed files it is dropped, and the observed reason says so), optional `preferOtherProvider` (Worker steps of the Workflow: the Accounts of a Provider none of them was dispatched to are chosen from alone, if any can take the step now; else the chosen Account's reason says none could) | one Worker attempt; each output slot must name a stored Artifact; `instructions` (up to 8 KiB) tell the Worker what this step needs, such as an output format |
| verify step | `verify: {capability, subject, criteria, inputs?, event?, merge?}` | one verifier call on the exact Artifact the `subject` reference resolves to; `inputs` (as a Worker step's) hands it further exact Artifacts, such as the report beside the sources; `event` (`pull_request`, `merge_group` or `release`) is the `on:` event whose checks the verifier runs, which the Workflow `merge` sets to `merge_group` (ckt-8); `merge: true` (ADR-0027, `integrate.yaml`) makes the verifier judge the merge of the subject with the base's current tip, on the step's event and `merge_group`, and a conflict fails the step and reopens the Worker step on the tip ([verifiers README](../../packages/verifiers/README.md), "Merge") |
| effect step | `effect: {capability, subject, requires: [verify steps], params?}` | one external effect of the exact subject, only after every required verdict on that subject is `pass`; recorded as intent, then outcome |
| accept step | `accept: {requires: [verify steps], approval?: operator, inconclusive?: fail}` | the terminal decision (`inconclusive: fail` ends the Work failed on an inconclusive verdict instead of holding it); at most one, and last |
| any step but a Worker step | optional `when: $steps.<step>.<slot>` / `unless:` (an optional output), on a verify step also `result: satisfied` | the step runs only when that output was written (`when`) or not (`unless`), else it is `skipped` and counts as done; a `uses` step's condition applies to all its steps; a passing `result` step ends the Work succeeded with that result (ro-15, GLOSSARY: Satisfied) |
| uses step | `uses: <file>`, optional `inputs: {input: <ref>}`, optional `outputs: {<slot>: $steps.<step>.<slot>}`, optional `with: {<name>: <scalar>}` | a Sub-workflow ([ADR-0002 amendment](../decisions/ADR-0002-work-primitive-configured-workflows.md)): the steps of the Workflow file beside this one, joined at admission |

**Model tiers are capabilities.** A step asks for `tier.economy`,
`tier.standard` or `tier.frontier` beside its other capabilities; an agent
account offers the tiers it has a model for. Routing never names a model.

**Sub-workflows** are joined by the compiler before preflight, as GitHub
Actions' composite actions are expanded in place. A `uses` step is replaced
by the used Workflow's steps, their IDs, references and requirements under the
using step's ID (step `checks` of `verify.yaml`, used by step `checks`,
becomes `checks.checks`). `inputs.input` is what the Sub-workflow reads as
`$work.input` (default: the using Workflow's input), and `outputs` names the
outputs the using Workflow reads as `$steps.<uses step>.<slot>`. `with` passes
parameters: the Sub-workflow reads `$with.<name>` in a verify step's `event` and
`criteria` and in an effect's `params`, and the joined spec holds the substituted
values. A `$with` name the step does not give, and a `with` key the Sub-workflow
does not read, are refused at admission naming both. A `dependsOn`
on the using step means all its steps; `requires` names joined steps by their
full ID. A Sub-workflow's own accept step is dropped when it is joined (the using Workflow may accept on the joined
verify steps as `<uses step>.<step>`); one with `approval: operator` is refused. The compiler's refusals (recursion, depth,
a Sub-workflow whose accept step has an Approval, a `.` in a step ID, more than 32
steps once joined, counted after the drop) are in `workflow.ts`. The resolved spec has no `uses` left, so the
controller, replay, per-step retry, slots and budgets apply as written. 
`develop.yaml`, `maintain.yaml` and `merge.yaml` share one tail this way:
[`integrate.yaml`](../../packages/workflows/integrate.yaml) (`checks`, then `publish`), used by a step `integrate`
(`integrate.checks`, `integrate.publish`) with `with: { event: ... }`; each keeps its own accept. Run on its own (Land, no Worker step) it accepts on its `checks`, and with no using step a verify step's `$with.event` is left out, so the verifier runs its default `pull_request` (any other `$with` value alone is still refused).
`merge.yaml`'s Worker merges a Batch branch with `git merge --no-commit --no-ff`, and `captureTree` records a real merge commit (second parent `MERGE_HEAD`), so the branch's commits are ancestors of `dev` and of a release: their `Docs-Unchanged:` trailers count in the integration Work, and their Items are released with it.
The CLI sends the used files it finds beside the using file; the Host reads the rest
([runbook](../operations/using-system.md#using-system-from-an-agent)).

Preflight refuses, before any Worker runs: unknown fields, YAML duplicate keys,
another schema version, duplicate steps, unknown or self dependencies, cycles
(with their path), a reference to a step the step does not depend on or to an
output that step does not declare, an accept step on a non-verify step, more
than one accept step, and any Worker or verifier capability the **effective**
composition does not provide.

The repository's canonical files are
[`workflows/develop.yaml`](../../packages/workflows/develop.yaml) (the default for any change
to a repository), [`workflows/maintain.yaml`](../../packages/workflows/maintain.yaml),
[`workflows/research.yaml`](../../packages/workflows/research.yaml) and
[`workflows/brainstorm.yaml`](../../packages/workflows/brainstorm.yaml). They differ
only in capabilities, output slots, instructions and verifier; Brainstorm has
none, and gives both of its independent proposals one Role (`brainstorm.idea`,
held by any number of Accounts); each proposal's `preferOtherProvider` names the
other, so the two run on Accounts of two Providers while the Host has them free. [`workflows/research-lanes.yaml`](../../packages/workflows/research-lanes.yaml) runs the same question in two lanes (`research.lane`, each preferring another Provider than the other's), checks each answer, and merges them in a `research.synthesis` step that says where they differ. [`workflows/review.yaml`](../../packages/workflows/review.yaml) has four Workers (`critique.finding`) read one repository or change, each from one angle and each preferring the other three's Providers, then a frontier `critique.synthesis` step checks their findings and writes the one summary; it has no Verifier. [`workflows/synthesise.yaml`](../../packages/workflows/synthesise.yaml) is one frontier `research.synthesis` step (no `web.search`) that merges the reports in the Task's context into one report, then a `citations` check. Research's `investigate` needs `web.search`, an
[Ability](../../GLOSSARY.md) of the Claude Code and web Runtimes, not a [Role](../../GLOSSARY.md) (see
[workflows/README.md](../../packages/workflows/README.md)). Since the B3 evaluation (RES-0008,
[retired](../governance/retired.md)) the two proposals also take
different stances (pragmatist and skeptic) through their step instructions;
the one-shared-prompt variant and `review-replay.yaml` were removed on 2026-12-01.
The `implement` instructions of `develop.yaml` and `maintain.yaml` also tell the Worker to run the
repository's Preflight (`system checks preflight --base <base>`, ADR-0027 decision 4: the checks marked
`preflight: true`, among them the docs checks) before finishing and fix the change until it passes, so
Workflows stay generic, and to waive a
docs finding with a `Docs-Unchanged: <path> — <reason>` git trailer of its commit (ADR-0019), not a
waivers file.
Compared with the earlier
sketch, `inputs` binds Artifacts explicitly, `version` is required, and
`approval: operator` replaces `operator-merge`, because System never merges
(ADR-0004 decision 10).

The resolved spec is the validated workflow with its steps in a stable
dependency order (file order among ready steps) and each `dependsOn` sorted
and deduplicated, so how dependencies are written never changes the spec. It
is pinned as an Artifact of kind `workflow-spec@1`; its Artifact ID is the
spec hash. A direct Task without a file is the same spec with one implicit
step `task`, output `result`.

**Criteria** are pinned per Work at admission: each verify step's verifier
turns the `criteria` name into an Artifact, recorded on the Work, or refuses
the Work. **`system work retry --step <id>`** reruns a Worker step of failed,
cancelled or held Work and resets every step after it, so a verdict never
outlives its subject. On a verify step it asks the verifier again on the same
subject with the same pinned criteria (PROP-0006 "verify again", [retired](../governance/retired.md)), as after a
check failed for a reason outside the change; only a human asks it, so no
agent keeps the luckiest of several runs; the earlier verdict stays in
the record and no longer counts.
The Host asks again by itself, once, for a Work held on an `inconclusive` verdict whose verifier's
check environment (`VerifierPort.environment`, recorded in the verdict's `environment`) differs from the
one the Host starts with (ADR-0028): the reopening names the caller `host` and the reason. A record
stored before the field counts as another environment; the new verdict records the present one, so
the next start with it does nothing.

**`retry: { onFail: [<step>...], max: n, rerunUnchanged?: true }`** on a Worker step (Item df-7) is
the one automatic further attempt, declared in the Workflow and the same for
every domain. `onFail` names the verify steps that judge the step's output or come after it
and depend on it (a `fail` verdict qualifies; `error` and `inconclusive` do not) and the step
itself (a failure its Worker marked `retryable` in its result, which only the
Worker can know: it happened before anything was sent that cannot be sent
twice; or a failure after which its Account no longer offers the step's
capabilities, so the retry goes to another Account, ro-12). The controller then appends `reopened` with `automatic:
true` and no
caller, at most `max` times per verify step in `onFail` (and for the step
itself), counted from the recorded events so a restart or another Account does
not reset it. When several steps list the failing verify step, the controller
reopens the one latest in dependency order that has budget left; its
downstream steps run again. After a failing verdict the new
attempt gets the verdict Artifact as input `failure` (its reason and evidence
IDs) and the change as `previous`; after a Worker failure it starts fresh with
neither. A later effect step may also be in `onFail` (sc-7): when its outcome was observed as
a conflict with the base or a failing check on the merge (`rejected` on
`effect-observed`; see the [effects README](../../packages/effects/README.md)), this
step is reopened (budget counted per effect step) with the reason as a `fail` verdict
Artifact in input `failure`, its previous change as `previous`, and the base's current
tip as `base`, which is the Worker's starting tree. The steps after it, publish
included, run again. An
unknown or reconciled outcome never carries `rejected`, so it is never retried
(authority and effects invariant). Anything else, and every later failure, is the
operator's `work retry`.
With `rerunUnchanged: true` in `retry` (sc-9), a step reopened by a failing check that then
changes nothing does not fail with "no change": the check runs again once on the same change
(the `observed` event names the first verdict as `unchangedAfter`). A pass goes on and carries
`flaky: { firstRun }` (the verdict and the `verified` event; `rerunOf` of records before this field is read as the same;
the reason's words are for people and nothing reads them); a second `fail` is recorded
`inconclusive` with both runs' evidence, so the Work is held for the operator to approve,
deny or retry, as for any `inconclusive` verdict. Any other reopen given a
`previous` change (a manual `work retry`, a reopen without `rerunUnchanged`) that changes nothing
takes `previous` as its change and goes on to the checks (sysfix-9); only an Attempt with
no `previous` fails with "no change".
It is no operator touch in `work report`.

**Effects** (ADR-0004 decision 10): an effect step's provider validates its
`params` at admission. Before `apply` the controller records
`effect-intended` with an `operationId` stable for the Work, step and subject;
after it, `effect-observed`. A lost host or a failed `apply` leads to
`reconcile`, which only reads the remote: `applied` is recorded, `absent` is
applied again, `unknown` holds the Work until a later run reads a definite
outcome. An effect is never retried blindly, and runs only on a `pass`.
A publish refused for a conflict or a failing merge check is observed as such, and
its Worker step is reopened on the base's new tip (`retry`, above); the effect then
runs again on the new change, a new subject with a new operation. Nothing else is
retried.

**Operator decisions:** Work held for an inconclusive verdict, an effect that
needs approval, or `approval: operator` records the step it awaits.
`system approve` / `system deny` record a `decided` event and run on or fail
the Work; they need a human at a terminal (ADR-0004 decision 3).

**Outcomes:** every step done and every required verdict `pass` is
`succeeded`; any `fail` or `error` verdict, a failed step, or a Worker missing
at run time is `failed`; an `inconclusive` verdict or `approval: operator` is
`held` for the operator. Missing evidence is never a pass, with or without an
accept step. A `fail` or `error` verdict that no `retry` reopens ends the Work
there: no step after it starts, so nothing builds on or publishes what failed
its check (df-26); an `inconclusive` one lets the steps after it run.

## Deterministic admission and replay boundary

Admission validates and resolves the config against the **effective DSH
plugin composition**, then persists the content-addressed resolved spec and
records its Artifact ID on the Work before dispatch
([ADR-0002](../decisions/ADR-0002-work-primitive-configured-workflows.md)
decision 5). Worker choice and step aliases resolve against actual Artifact
IDs, with the choice and reason persisted before its effects. Replay uses
recorded result IDs, verifier evidence, decisions and external observations,
**not** a rerun of Worker reasoning
([determinism](artifact-verification.md#determinism-three-separate-questions)).
Editing the YAML never mutates a running Work's spec; removing it disables
only **new admissions**; only an explicit migration or decision may rebind a
live Work, and it must invalidate affected downstream verification. An
uncertain remote effect is held or reconciled before any retry; workflow
structure alone cannot guarantee exactly-once effects.

How each event is recorded and replayed: [Work record](work-record.md).

DAG support should emerge from `dependsOn` only. Do not require a
DAG-specific user abstraction for a one-step task.

## Config is not capability installation

Workflow YAML only requests capabilities DSH profile/bundle config has
already activated; it cannot enable an untrusted Worker, install a package,
grant egress or approve an effect. A capability disabled in DSH config makes
dependent admission fail with a clear missing-capability reason
([control plane](control-plane.md#kernel--active-composition-rule)).

See [Artifact-ID handoff](artifact-verification.md),
and [Product Charter](../requirements/purpose.md#success-means).
