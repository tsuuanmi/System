---
id: RES-0036
type: research
status: active
summary: Third round of the Orca study (stablyai/orca at f322e816, 2026-12-07) - four read-only lanes checked against System's records of 2026-11-26 to 2026-12-08; nothing is ported now, `load` is half as large as reported, and the one Item is failcount-1 (a hold on an inconclusive verdict counted as a second failure).
related: [RES-0015, RES-0016, RES-0034, ADR-0014, ADR-0015]
---

# What System can take from Orca, round 3

**Research as of 2026-12-08; evidence for a decision, not the decision.** It follows
[RES-0015](RES-0015-orca-study.md) and [RES-0016](RES-0016-orca-study-round-2.md), whose Items are all done. Orca
(MIT, Lovecast Inc.) was read at `stablyai/orca@f322e816d46f6d8cde3292290bd306b1ff398f8e`, 4,351 commits after the
`196cf89` of the earlier rounds. The operator settled Intent
`sha256:a5c4e04ab77a873e7c3ef20ba24eab1d470a5fbc7ef44dab2670c573ae852550`; its Item is failcount-1 in
[STATUS.md](../../STATUS.md). Everything else below is a candidate.

## Sources

Four read-only subagent studies (Sonnet, no citation check, file and line references only), one per lane of the
operator's question: Worker lifecycle and recovery; dispatch, parallel work and conflicts; evidence and verification;
providers, runtime and workspace. A fifth read System's own records: `system work report --since 2026-11-26`, the
Works of each recurring class, and `system defect list`. The caller session checked the claims behind each verdict
below against System's code at `dev` `14cb0c4d`; nothing in Orca was run.

## System's records, read first

`system work report --since 2026-11-26`: 1,099 Works, Verified Success Rate 0.90, Escaped Defect Rate 0.093,
recurring classes `load` 30, `conflict` 29, `change:docs:` 12, `change:unit:` 12, `flaky` 3.

- **`load` 30 is 15 events.** `failures()` (packages/work/src/failures.ts) adds a hold on an `inconclusive` verdict as
  a failure with the verdict's own fields, so each such verdict counts twice (failcount-1). Of the 15: 12 are the
  check Sandbox hiding a toolchain under the home (`No module named 'encodings'`, git without `libexec`; Escaped
  defect sbx-6, carried by sbxenv-*), on 7 bases; 3 are a red `dev` (two docs-impact, one smoke-full).
- **The 3 `flaky` failures are races** (an assertion right after a file is removed, a slow pipe, a Host restart) in
  tests that wait with `until()`, the condition wait of packages/testing/support/memory.ts.
- **Of 38 Escaped defects** recorded since 2026-11-26: 30 had no test of the behaviour (17 found by Critique or
  review), 4 had a test in a check that runs only on `merge_group` or `release` (ADR-0014), 4 other; none was a test
  the `unit` check's package selection left out.
- `change:unit:` verdicts name the first failing test for 1 of 11; the others carry only the assertion operator.

## Lanes

| Lane | Orca | Verdict |
|---|---|---|
| Lifecycle | Supervises interactive TUIs in PTYs; liveness and turn rules are regex over screen text (`src/main/runtime/agent-state-rules/*.json`); a late result is fenced by process incarnation (`workers/lifecycle/worker-exit-observation.ts`) | Nothing to take: System already treats an unprovable probe as alive (`processAlive` in packages/attempt/src/process.ts) and holds an uncertain launch |
| Dispatch | Per-worker worktrees; no file scope, overlap check, merge-tree or landing queue; `merge_ready` is a no-op (`coordinator/coordinator.ts`) | Nothing to take for `conflict`: System has `conflictsWithRunning`, the merge-tree check and reopen on the new tip |
| Evidence | Changed-path gate and pass cache, shrink-only ratchets, ast-grep flaky rules, shadow runs of test selection, golden journeys; no docs-impact gate | Not taken: the records above show none of these would have blocked a recorded failure; the pass cache's key is already System's (`check-reuse.ts` holds Node, pnpm, manifests and lockfile) |
| Runtime | Per-CLI adapters, quota readers, a Codex price table (`src/main/codex-usage/codex-model-pricing.ts`), VM-per-workspace providers (`src/main/environment-providers`) | Price table kept as a candidate; remote VMs are a second host layer |

## Candidates not taken

| Candidate | Source | Why not now |
|---|---|---|
| Codex price table: tokens to `costUsd`, an unknown model stays `partial` | `codex-model-pricing.ts:9`, `codex-usage-cost-estimate.ts:29` | 62 attempts (about 5%) have partial cost; a hand-kept table goes stale silently |
| Re-pin a Task whose base moved on the paths its Item names | `coordinator-task-dispatch.ts:83-92` (Orca counts commits behind) | No data ties `conflict` to base age; splitting hot files (RES-0016) is the measured lever |
| A test that a late result of an earlier process cannot settle a re-launched Attempt | `worker-exit-observation.ts` | `restart` 2; write it only if a defect shows the gap |
| Scan test sources for sleeps, polling, wall clocks, `.skip` | `config/ast-grep/rules/flaky-tests` | Would flag `until()` and not the recorded races, so it is no Guardrail |
| Run the whole `unit` set beside the selection and record `missedFailures` | `ci-unit-selection-review.mjs:44-95` | No Escaped defect was a selection miss |
| Name the Work that turned the base red in an `inconclusive` reason | `main-push-lint` workflows, `push-attribution.mjs` | 3 red-`dev` events in 12 days |

## Not to take

- No new or renamed package for lifecycle, orchestration, verification, providers, workspace or runtime: attempt,
  work and schedule, verifiers, runtime-cli and git hold them, and the stable scope adds no plugin
  ([stability](../requirements/stability.md)).
- Regex rules over an agent's screen text, remote VM providers, ACP adapters and a load-based launch admission.

## What the records point at instead

The largest measured lever is the 30 Escaped defects with no test of the behaviour, 17 of them found by Critique or
review after the merge. That is a separate question from Orca, left to its own Intent.
