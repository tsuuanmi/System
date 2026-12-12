---
description: "The bundled Workflow files of System, the context-pack template for a Task that names no Item, and the small reader that finds the files; for callers and Workflow authors."
kind: "package-reference"
---

# @system/workflows

## Summary

Data plus a small reader, with no Cordis row. Workflow definitions are **data** (ADR-0002): `system.workflow/v1` YAML
files read at admission and pinned as a `workflow-spec@1` Artifact. Editing a file changes future admissions only.
`src/index.ts` is the one reader of them: `bundledWorkflowPath(name)`, `isWorkflowName` and the names an old Workflow
had; it finds the files beside itself, or under `SYSTEM_CODE` (an install's `current` link). It does not parse or
compile a Workflow: `readWorkflowFile` (a file or bundled name, with the Sub-workflow and instructions files it uses) is
`@system/work/workflow-files`, and the compiler and the controller are [work](../work/README.md). Governing documents:
[ADR-0002](../../docs/decisions/ADR-0002-work-primitive-configured-workflows.md) and
[workflow composition](../../docs/architecture/workflow-composition.md).

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

A caller submits a Workflow by its bare name (`research`, the file `research.yaml` here) or by a path.

```sh
system work submit --workflow research --input <artifactId>
```

[`packages/runtime-web/bin/web-canary`](../runtime-web/bin/web-canary) runs it on a fixed question for the `web`
Accounts ([accounts and workers](../../docs/operations/accounts-and-workers.md#the-web-canary)).

### The Item's line is the brief

The Task of an Item is the Item's line (ADR-0020 decision 2): the Item names its files, its tests and what shows it is
done, and the Workflow is `develop.yaml` unless the line ends with `(workflow: <name>)`, which picks that Workflow. A
context pack is for a Task that names no Item.

### Context pack

The context pack is scaffolding (ADR-0044).

This is the template the MCP `instructions` ([packages/mcp/src/mcp.ts](../mcp/src/mcp.ts)) tell callers to write for a
Task that names no Item. A develop Task that names no Item has instructions in prose under six headings, so the
Worker reads the named files first instead of exploring (no Task field; a Task without them works as before):

- `Goal`
- `Files to change and why`
- `Tests to add or update`
- `Invariants not to change`
- `Out of scope`
- `Done when`

`develop.yaml`'s `implement` reads the files named first, widens only when they are not enough, and says in its
result when the pack is wrong. An Item is split only where its parts are independent; a good Item is one whose requirement is clear, not one
that is small (ADR-0044 decision 7).

### Capabilities used

A step's `capabilities` are of three kinds, defined in the [GLOSSARY](../../GLOSSARY.md) (Ability, Role, Tier).
Abilities used here: `repo.read`, `repo.write`, `web.search` (a Claude Code or a web Account; [the boundary](../runtime-cli/README.md#abilities-and-grants)); Roles: `develop.implement`,
`brainstorm.*`, `research.lane` (the two lanes of `research-lanes.yaml`, on any Accounts granted it, CLI or web, of two Providers when the Host has them) and `research.synthesis` (its merge, on a Claude Code Account), `critique.finding` (the four angles of `critique.yaml`, on Accounts of several Providers) and `critique.synthesis` (its summary, on a Claude Code Account); Tiers: `tier.economy`, `tier.standard`, `tier.frontier`. `repo.write` is also what makes the working
tree a step's output. The old names (`code-write`, `web-search`, `research.web`, `code.develop`) are unknown
capabilities: a step needing one is refused at admission.

### The bundled Workflows

The canonical Workflows are `develop.yaml`, `maintain.yaml`, `research.yaml`, `canary.yaml`, `plan.yaml`,
`research-lanes.yaml`, `review.yaml`, `brainstorm.yaml`, `investigate.yaml`, `synthesise.yaml`, `merge.yaml` and the Sub-workflows `integrate.yaml` (also run on its own: Land), `verify.yaml`, and `checks.yaml` (see below).

- [prompts/investigate.md](prompts/investigate.md) — the instructions of `research.yaml`'s, `canary.yaml`'s and `investigate.yaml`'s `investigate`.
- [prompts/implement.md](prompts/implement.md) — the instructions of `develop.yaml`'s `implement` (`instructions: { file }`).
- [develop.yaml](develop.yaml) — the default for any change to a repository: `implement` (`repo.write`,
  `develop.implement`, `tier.standard`; works test-first: the tests for the new behaviour fail for the right reason,
  then the code, the existing tests that pin changed behaviour updated, the repository's checks run before it
  finishes) → `integrate` (uses `integrate.yaml`: steps `integrate.checks` and `integrate.publish`, the checked commit to
  `system/<work>`, one draft pull request) → `accept`. `implement`'s `retry` names `integrate.checks` and `integrate.publish` (sc-7: a conflict or a failing check on the merge
  reopens it on the base's new tip) and sets `rerunUnchanged` (sc-9: a flaky check is re-run on the same change, not
  failed as "no change"). `implement` also runs the docs checks (`scripts/docs.py check`, `sync --check`,
  `impact <base>`) when the repository has `scripts/docs.py`, so a stale doc is fixed inside the attempt.
  - Satisfied (ro-15): `implement` may also write the optional output `satisfied`, naming existing tests
    (`<test file> "<test name>"` per line) that show the Item already holds at the base; then `satisfied-check` runs
    exactly those tests on the Task's base, `integrate` and `accept` are skipped, and a pass ends the Work succeeded with
    the result "satisfied", publishing nothing. It counts only from an attempt that started from the Task's base and
    changed nothing; the controller drops it from a reopened attempt and from one that changed files.
- [merge.yaml](merge.yaml) — the Work that merges a Batch branch `m/<name>` into `dev` (ckt-8,
  [using System](../../docs/operations/using-system.md)); not for an Item's line: `system milestone merge m/<name>`
  and the MCP tool `milestone.merge` submit it. `implement` (`repo.write`, `develop.implement`, `tier.standard`; its
  working directory is the tip of `dev`) runs `git merge --no-commit --no-ff` of the branch (a real merge: `captureTree` records it with `MERGE_HEAD` as second parent, so the branch's commits, their `Docs-Unchanged:` trailers and their Items' release state reach `dev`) and resolves conflicts, `integrate`
  (`with: { event: merge_group }`: the `on:` event whose checks run) verifies the exact result and merges it into
  `dev` (`merge: true`; `retry` on `integrate.publish`, once), `accept`. A failing `integrate.checks` leaves `dev` unchanged.
- [maintain.yaml](maintain.yaml) — `scout-docs`, `scout-code` and `scout-tree` (`repo.write`, `tier.economy`, in
  parallel, read-only) → `plan` (picks what is worth doing) → `implement` (`retry` on `integrate.checks` and
  `integrate.publish`, sc-7, and `rerunUnchanged`, sc-9; the same docs checks as develop.yaml) → `integrate` → `accept`: one pull request of cleanup for any repository that has
  `.system/checks.yaml`. It fits a change that keeps behaviour.
- [integrate.yaml](integrate.yaml) — the shared tail of develop, maintain and merge: `checks` (`code.required-checks` on the
  input change, `event: $with.event`) → `publish` (`git.publish`, `merge: true`); steps `integrate.checks` and
  `integrate.publish`. The using step passes `with: { event: ... }`. Run on its own it is Land
  ([GLOSSARY](../../GLOSSARY.md)): merge a change that already exists, with no Worker, and `accept` on `checks`. The input is
  a `git-tree` change Artifact made elsewhere (a Work whose publish was refused or held, a person); the repository's
  `pull_request` checks (alone, `event` is left out and the verifier's default runs) judge that exact commit, with the criteria
  pinned from the change's parent commit, and it is merged into the base only when they pass. Use it when a change passed or
  was repaired outside the Work that made it, never by a push by hand: `system work submit --workflow integrate --input
  <change>` or the MCP tool `work.submit`. A failing check merges nothing. The old name `land` is refused naming `integrate`.
- [verify.yaml](verify.yaml) — `checks` (`code.required-checks` on the input change, criteria pinned from its base).
  On its own, on a task with a base, it checks that commit as it is. `system work retry <work> --step integrate.checks`
  verifies the same change again in Work that uses `integrate.yaml`.
- [checks.yaml](checks.yaml) — `verify.yaml` under its old name, kept one release: `system update` of an install on the previous release
  reads it by path from the release it installs. The release after this one removes it (Item i-10); the bare name `checks` is refused.
  - **Q0 rule:** a new criteria version is pinned in a Workflow only in a release after the one that added it,
    because `system update` checks a release with the running Host's verifiers.
  - A check that fails on the change and on its base, and again on both after one re-run (sc-13), is `inconclusive`
    (df-25): the Work is held for approval, not retried (before `publish`)
    ([recovery](../../docs/operations/recovery.md#a-check-the-base-fails-too)).
- [research.yaml](research.yaml) — `investigate` (`web.search`, `tier.standard`, one `retry` after
  its own failure and one after a failing `citations`;
  outputs `report`, `sources`) → `citations` (`research.citation-check` on `sources`, with the `report` as an input;
  criteria `citations-v5`) → `accept`. `investigate` needs `web.search`, which a Claude Code Account and a `web` Account have: a Host with neither refuses a `research` Work at admission, naming `web.search`; with `runtime-web` off a Claude Code Account takes it.
- [canary.yaml](canary.yaml) — `research.yaml` (a step `research` that `uses` it, so `research.investigate` and `research.citations`) with its own `accept` that has `inconclusive: fail`: the web canary's Workflow, whose
  inconclusive citation check fails the Work instead of holding it (an accept without the field holds).
- [research-lanes.yaml](research-lanes.yaml) — research in two lanes (Scientific Research): `lane-a` and `lane-b`
  (`research.lane`, `web.search`, `tier.standard`; each prefers another Provider than the other's; the instructions of
  `investigate`; `retry` once after its own failure and once after its own failing check) each answer the question
  alone → `citations-a` and `citations-b` (`research.citation-check`, `citations-v5`) → `synthesis`
  (`research.synthesis`, `tier.frontier`; no browsing, each source's `url` and `quote` copied, ends with the section
  "Where the lanes differ"; `retry` once) → `citations` on the merged sources → `accept` requiring the three checks.
  `research.yaml` stays the one-lane form.
- [review.yaml](review.yaml) — four Workers read one repository at a ref, or one change against its base, each from one
  angle: `find-correctness`, `find-design` (design and simplicity), `find-tests` (tests and evidence) and `find-risk`
  (operational and security risk) (`critique.finding`, `repo.read`, `tier.standard`; each names the other three in
  `preferOtherProvider`; `retry` once after its own failure) write `findings` (at most ten, each with where, the evidence
  and "confirmed" or "plausible"); `synthesis` (`critique.synthesis`, `repo.read`, `tier.frontier`) checks them against the
  checkout and writes the only Artifact the caller reads, `summary` (Outcome, Findings, Disagreements, Not covered, Next).
  No verifier and no `accept`: a finished Work means the five outputs exist, not that they are right. The Workers read a
  checkout that is not built, so a finding is read from the code and not run unless it says so. An idea with no
  repository goes to `brainstorm`.
- [brainstorm.yaml](brainstorm.yaml) — `idea-a` and `idea-b` (both `brainstorm.idea`, each preferring another Provider than the
  other's) each write a `proposal` from the brief alone, with a stance each (pragmatist, skeptic); `synthesis` (`brainstorm.synthesis`)
  reads both exact proposals and writes a `summary`. No verifier: success means the three outputs exist.
- [investigate.yaml](investigate.yaml) — one `investigate` step (`web.search`, `tier.standard`; the instructions of `research.yaml`'s
  `investigate`; `retry` once after its own failure) writes a `report` and its `sources` from the question. No verify and no accept:
  success means the two outputs exist, and the report is not checked. It is the gathering of a research of many searches, each
  an Item with `workflow: investigate`, followed by one checked synthesis; `research.yaml` stays the form whose report is checked.
- [synthesise.yaml](synthesise.yaml) — `synthesise` (`research.synthesis`, `tier.frontier`, no `web.search`; the instructions of
  [prompts/synthesise.md](prompts/synthesise.md), those of `research-lanes.yaml`'s `synthesis` for any number of reports; `retry` once
  after its own failure and once after its failing check) merges the `report` and `sources` Artifacts of the Task's context into one
  `report` and its `sources`, then `citations` (`research.citation-check`, criteria `citations-v5`) → `accept`. The last Item of a
  research of many `investigate` Items; a Task with no report in its context is answered `"answered": "none"`, which fails the check.
- [plan.yaml](plan.yaml) — `propose` (`repo.read`, never `repo.write`, `tier.standard`) reads the Intent in the
  Task's context, `PLAN.md`, and the repository's Items (`.system/items/*.yaml`), and writes the output `items`: a YAML
  stream of `item@1` documents accepted by `itemSchema` (each with the Intent's 12 hex as `intent`). Only YAML is
  proposed: the Task's base must track `.system/items/` (a `.gitkeep` is enough) or admission of `check` refuses → `check`
  (`plan.items-check`, `plan-items-v1`, refusing output that does not parse or omits the Intent's 12 hex) → `accept`. It writes nothing to the repository: the caller shows `items` to the
  operator and only after the operator agrees writes them. The scheduled session never runs it.

### Observable outcomes and failures

- An unknown bare name is refused, naming the bundled names and the path alternative.
- A bare old name (`hygiene`, `integrate`, `plan-items`, `code-checks`, `checks`) is refused, naming its new name (wf-4).

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

No other package knows the directory of the files; they reach them through `bundledWorkflowPath`.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `isWorkflowName` (`^[a-z0-9][a-z0-9-]*$`), `bundledWorkflowsDir` (this package, or `SYSTEM_CODE`'s `packages/workflows`), `bundledWorkflowPath(name)` and the table of old names. |

### Compatibility policy

Criteria versions and Artifact kinds are not deleted (old records must replay), except `citations-v1`, removed on
2026-11-16 by the operator, and `classification@1`, removed on 2026-12-01 by the operator with the Classifier (rm-1);
a Work pinned to either cannot be retried, and `work replay` reads events only. A change across a release boundary is
expand then contract, with a registered removal Item (the Q0 rule above: a new criteria version is pinned only in a
later release). Nothing else keeps fallbacks or aliases.

### Guardrail rule

(operator, 2026-11-15, Q8): each Escaped defect or recurring failure ends in an enforced test, type, lint, API or
check that is proven to block it; prose is allowed only when that is impossible, with the reason.

### Tests

[tests/README.md](tests/README.md): `workflows.test.ts` covers the directory of the bundled Workflows, bare names and
the refusal of an unknown one. Both repository Workflow files and every preflight refusal are tested in
[work](../work/tests/README.md) (`workflow.test.ts`). The Q0 rule is pinned by
`packages/verifiers/tests/criteria-pins.test.ts`.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ADR-0002](../../docs/decisions/ADR-0002-work-primitive-configured-workflows.md) — Work as the primitive, Workflows as configuration.
- [Workflow composition](../../docs/architecture/workflow-composition.md) — the vocabulary and preflight rules.
- [work](../work/README.md) — the compiler, `readWorkflowFile` and the controller.
- [Accounts and workers](../../docs/operations/accounts-and-workers.md#the-web-canary) — the web canary that runs `research`.
- [Recovery](../../docs/operations/recovery.md#a-check-the-base-fails-too) — a check the base fails too.
- [GLOSSARY](../../GLOSSARY.md) — Ability, Role, Tier and Land.

-----

<a id="model-experience"></a>
## Model Experience

Direct consumer: a Worker reads its step's instructions from the pinned Workflow (for example `implement` in `develop.yaml`), and a caller session sees the context-pack headings through the MCP `instructions` of [mcp](../mcp/README.md); the template is above.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Removed criteria** — a Work pinned to `citations-v1` or `classification@1` cannot be retried.
- **New criteria versions wait one release** — see the Q0 rule above.
