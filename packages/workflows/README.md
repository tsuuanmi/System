# Workflows

Workflow definitions are **data** (ADR-0002): `system.workflow/v1` YAML files
read at admission and pinned as a `workflow-spec@1` Artifact. Editing a file
changes future admissions only. `src/index.ts` is the one reader of them: `bundledWorkflowPath(name)`, `isWorkflowName` and the names an old Workflow had; it finds the files beside itself, or under `SYSTEM_CODE` (an install's `current` link). `readWorkflowFile` (a file or bundled name, with the Sub-workflow files it uses) is `@system/work/workflow-files`.

The canonical Workflows are `develop.yaml`, `maintain.yaml`, `research.yaml`, `research-source.yaml`, `plan.yaml` and
`brainstorm.yaml`, `merge.yaml`, `land.yaml` and the Sub-workflow `checks.yaml`.

**The Item's line is the brief.** The Task of an Item is the Item's line (ADR-0020 decision 2): the Item names its files, its tests and what shows it is done, and the Workflow is `develop.yaml` unless the line ends with `(workflow: <name>)`, which picks that Workflow. A context pack is for a Task that names no Item.

**Context pack.** A develop Task that names no Item has instructions in prose under six headings, so
the Worker reads the named files first instead of exploring (no Task field; a Task
without them works as before): `Goal`; `Files to change and why`; `Tests to add or
update`; `Invariants not to change`; `Out of scope`; `Done when`. `develop.yaml`'s
`implement` reads the files named first, widens only when they are not enough, and
says in its result when the pack is wrong. An Item fits one Worker attempt (about an hour): a Done when with several independent parts is split into several Items by the caller (web-3, work:a216a2f9, ran out of its 60 minutes doing three parts). The MCP `instructions`
([packages/mcp-server/src/mcp.ts](../mcp-server/src/mcp.ts)) tell callers to write it for a Task that names no Item.

A step's `capabilities` are of three kinds, defined in the
[GLOSSARY](../../GLOSSARY.md) (Ability, Role, Tier). Abilities used here: `repo.read`,
`repo.write`, `web.search`, `web.browse`; Roles: `develop.implement`, `brainstorm.*`; Tiers: `tier.economy`, `tier.standard`, `tier.frontier`.
`repo.write` is also what makes
the working tree a step's output. The old names (`code-write`, `web-search`,
`research.web`, `code.develop`) are unknown capabilities: a step needing one is refused at admission.

- [develop.yaml](develop.yaml) — the default for any change to a repository:
  `implement` (`repo.write`, `develop.implement`, `tier.standard`; works test-first:
  the tests for the new behaviour fail for the right reason, then the code, the
  existing tests that pin changed behaviour updated, the repository's checks run
  before it finishes) → `ship` (uses `ship.yaml`: steps `ship.checks` and `ship.publish`, the
  checked commit to `system/<work>`, one draft pull request) → `accept`. `implement`'s `retry` names `ship.checks` and
  `ship.publish` (sc-7: a conflict or a failing check on the merge reopens it on the
  base's new tip); it sets `rerunUnchanged` (sc-9: a flaky check is re-run on the same change, not failed as "no change"; version 9). Version 10: `implement` also runs the docs checks (`scripts/docs.py check`, `sync --check`, `impact <base> --waivers .system/docs-waivers`) against its base when the repository has `scripts/docs.py`, so a stale doc is fixed inside the attempt; the instructions changed, the criteria did not, so no criteria version is pinned. Version 11: `satisfied` counts only from an attempt that started from the Task's base and changed nothing; the controller drops it from a reopened attempt (one given a `previous` change) and from one that changed files, and the instructions say so. Satisfied (ro-15; version 4): `implement` may also write the optional
  output `satisfied`, naming existing tests (`<test file> "<test name>"` per line)
  that show the Item already holds at the base; then `satisfied-check` runs exactly
  those tests on the Task's base, `ship` and `accept` are skipped, and a
  pass ends the Work succeeded with the result "satisfied", publishing nothing.
- [merge.yaml](merge.yaml) — the Work that merges a Batch branch `m/<name>` into `dev` (ckt-8, [using System](../../docs/operations/using-system.md)); not for an Item's line: `system milestone merge m/<name>` and the MCP tool `milestone.merge` submit it. `implement` (`repo.write`, `develop.implement`, `tier.standard`; its working directory is the tip of `dev`) runs `git merge --squash` of the branch and resolves conflicts, `ship` (`with: { event: merge_group }`: the `on:` event whose checks run) verifies the exact result and merges it into `dev` (`merge: true`; `retry` on `ship.publish` once), `accept`. A failing `ship.checks` leaves `dev` unchanged.
- [land.yaml](land.yaml) — Land (land-1, [GLOSSARY](../../GLOSSARY.md)): merge a change that already exists, with no Worker. The input is a `git-tree` change Artifact made elsewhere (a Work whose publish was refused or held, a person); `ship` (`uses: ship.yaml` on `$work.input`) runs the repository's `pull_request` checks on that exact commit, with the criteria pinned from the change's parent commit (`code.required-checks` pins from a Task's base, or from a change's parent), and merges it into the base only when they pass; `accept`. Use it when a change passed or was repaired outside the Work that made it, so it never reaches a branch by a push by hand; `system work submit --workflow land --input <change>` or the MCP tool `work.submit`. A failing check merges nothing.
- [maintain.yaml](maintain.yaml) — `scout-docs`, `scout-code` and `scout-tree`
  (`repo.write`, `tier.economy`, in parallel, read-only) → `plan` (picks what
  is worth doing) → `implement` (`retry` on `ship.checks` and `ship.publish`, sc-7, and `rerunUnchanged`, sc-9; version 6: the same docs checks as develop.yaml version 10, instructions only, no criteria change) → `ship` → `accept`: one pull
  request of cleanup for any repository that has `.system/checks.yaml`. It fits a change that keeps behaviour.
- [ship.yaml](ship.yaml) — the shared tail of develop, maintain and merge: `checks` (`code.required-checks` on the input change, `event: $with.event`) → `publish` (`git.publish`, `merge: true`); steps `ship.checks` and `ship.publish`. The using step passes `with: { event: ... }`.
- [checks.yaml](checks.yaml) — `checks` (`code.required-checks`
  on the input change, criteria pinned from its base). On its own, on a task with a base, it checks that commit as it is.
  `system work retry <work> --step ship.checks` verifies the same change again in Work that uses `ship.yaml`.
  A new criteria version is pinned in a Workflow only in a release after the one that added it, because `system update` checks a release with the running Host's verifiers.
  A check that fails on the change and on its base, and again on both after one re-run (sc-13), is `inconclusive` (df-25): the Work is held for approval, not retried (before `publish`) ([recovery](../../docs/operations/recovery.md#a-check-the-base-fails-too)).
- [research.yaml](research.yaml) — `investigate` (`web.search`, `tier.standard`, `prefer: web.browse`, one `retry`;
  outputs `report`, `sources`) → `citations` (`research.citation-check` on
  `sources`, with the `report` as an input; criteria `citations-v3`) → `accept`. `investigate` goes to an Account whose
  Runtime has `web.browse` (a `web` Account) and to any other capable Account
  when none can take it (unavailable, signed out, limited, no free slot, or its attempt failed and it
  left routing); `prefer` ranks without requiring, so a Host with no such Account still runs it; version 7.
- [research-source.yaml](research-source.yaml) — same steps, verifier and criteria as `research.yaml`, but `investigate` needs `web.search` and `repo.read` (so a web Account cannot take it) and has no `prefer`, and reads the Task's repository checkout, citing public repositories by pinned `raw.githubusercontent.com/<owner>/<repo>/<commit>/<path>` URLs. Use `research.yaml` for questions answered from the web, `research-source.yaml` for questions about a repository's source.
- [brainstorm.yaml](brainstorm.yaml) — `idea-a` (`brainstorm.idea-a`) and
  `idea-b` (`brainstorm.idea-b`) each write a `proposal` from the brief alone,
  with a stance each (pragmatist, skeptic);
  `synthesis` (`brainstorm.synthesis`) reads both exact proposals and writes a
  `summary`. No verifier: success means the three outputs exist. The bundle
  gives `idea-a` and `synthesis` to Claude Code and `idea-b` to Codex.

- [plan.yaml](plan.yaml) — `propose` (`repo.read`, never `repo.write`, `tier.standard`) reads the Intent in the Task's context and the repository's `STATUS.md` and `PLAN.md`, and writes the output `items`: proposed Item lines in STATUS.md's grammar (`- [ ] <id> <text> (intent: <12 hex>) (after: ...)`, `after:` only for real dependencies, new ids, a Done-when clause in each). It has no verify or accept step (an accept step needs a verify step, and a verifier that runs `status-parse.ts` would be a new Host capability). It writes nothing to STATUS: the caller shows `items` to the operator and only after the operator agrees submits a docs Work (`develop.yaml`) that adds the lines. The scheduled session never runs it.

A Workflow is submitted by its bare name (`research`, the file `research.yaml` here) or by a path.

```sh
system work submit --workflow research --input <artifactId>
```

[`packages/runtime-web/bin/web-canary`](../../packages/runtime-web/bin/web-canary) runs it on a fixed question for the
`web` Accounts ([accounts and workers](../../docs/operations/accounts-and-workers.md#the-web-canary)).

Compatibility policy: criteria versions and Artifact kinds are not deleted (old records must replay), except `citations-v1`, removed on 2026-11-16 by the operator, and `classification@1`, removed on 2026-12-01 by the operator with the Classifier (rm-1); a Work pinned to either cannot be retried, and `work replay` reads events only.
A change across a release boundary is expand then contract, with a registered removal Item (the Q0 rule
above: a new criteria version is pinned only in a later release). Nothing else keeps fallbacks or aliases.

**Guardrail rule** (operator, 2026-11-15, Q8): each Escaped defect or recurring failure ends in an enforced test, type,
lint, API or check that is proven to block it; prose is allowed only when that is impossible, with the reason.

The vocabulary and preflight rules are in
[workflow composition](../../docs/architecture/workflow-composition.md).
