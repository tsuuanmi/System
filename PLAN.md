# PLAN.md — System: finished milestones, open work and the standing decisions

> **Status:** updated 2026-11-27. Open work is the Item files of [`.system/items/`](.system/items/) (ADR-0033; STATUS.md was deleted at itemf-10) (state derived by `system status`)
> and section 3 below. Each finished milestone is one line in section 1; its checklist, evidence and decisions as
> written then are in [PLAN.md at `97a1adb`](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md) (sections 3 to 3h), and for the older ones in
> [PLAN.md at `aaa38f6`](https://github.com/tsuuanmi/System/blob/aaa38f616c53b31003629fdb67a53bec1a06d80f/PLAN.md). The closed records of sections 2 to 4 (FL-close history, DP and RC close, the dated log of 2026-11-19/20 and the review records) as they stood on 2026-11-27 are in
> [PLAN.md at `4f6cb24`](https://github.com/tsuuanmi/System/blob/4f6cb243f59581379e1e3babd8cd38708531dd81/PLAN.md). This file is not an ADR or an alternate source of product requirements.

## 0. Read and align

**Stable-use focus (operator, 2026-12-03; Intent `701b95cf11b4`, scope by `095ad8bd1a0c` of 2026-12-07; Charter philosophy 14):**
use System on real Software Development and Scientific Research tasks and
fix what they reveal, before new features. The gate a release passes to be
called a stable release, its frozen scope and its window are in
[stability.md](docs/requirements/stability.md); the window has not started.
Ideas from RES-0025 to RES-0035 stay research: none is an open Item, and
this note authorizes no Work.

- [Product Charter](docs/requirements/purpose.md) (which holds the MVP scope), [accepted ADRs](docs/decisions/README.md)
  and [GLOSSARY.md](GLOSSARY.md) define product and architecture truth. Recheck the current state before changing code.
- **Deferred MVP-1 items** (operator, 2026-11-08): sandbox, egress denial, and a plugin unload with Work in flight
  (MVP failure tests 3 and 4) wait for a Worker that runs untrusted code or content. Judged not met (2026-11-16):
  Workers run only the operator's own repositories with lockfile-pinned dependencies; rb-5's secret scan and rb-4's
  permission-flag tests come before a sandbox. Operator, 2026-11-18: the trigger is met for a spike (sb-1, section 3):
  a dry-run push from an attempt's environment authenticated with the operator's SSH key, and Workers read web pages.

**Standing decisions of finished milestones** (each has this one home; the reasoning is in the pinned file):

- Only a human verifies again, approves or denies; operator touches go down through bounded, declared automatic
  re-runs, never by giving an agent that authority (RO, operator, 2026-11-11). A load gate on the checks waits for a measure.
- A Claim never expires and `force` is the only takeover; stall means no timeout that aborts; Item dependencies are
  `(after: ...)`, a DAG within one repository; three Outside failures in a row on a step hold the Work; a changed
  verifier or an inconclusive verdict on the merge commit needs an Approval of that commit; the human/agent boundary is
  advisory within one OS user ([ADR-0011](docs/decisions/ADR-0011-human-caller-needs-a-terminal.md)) (CM, 2026-11-14).
- ROI of an Item is what it improves in later Items (Items merged on their first Work, cost per merged Item, operator
  minutes per Item, Escaped defects) over its own cost and operator minutes. Invariants are prose in a Task and the
  changed tests are disclosed, never frozen tests or a model review (model review: see ADR-0013). Order after TR: bootstrap, then unattended scale (TR, 2026-11-14).
- Bootstrap is read-only first (`plan`, `check`; `apply` waits); the first checks file is a draft a human commits,
  because admission refuses a Work without one; several repositories on one Host are accepted under today's limits:
  GitHub `origin`, `dev`, one token (BS, overnight session 2026-11-15, the operator may change them).
- Capabilities are an Ability (declared by the Runtime adapter), a Role (`<workflow>.<part>`, granted in the profile)
  or a Tier (`tier.*`); a rename is expand, then contract; the citation verifier stays as strict as it is (NM, 2026-11-15).
- A `checks.yaml` key or verifier version is pinned a release after the one that added it, because the running Host
  refuses what it does not know (Q0, Escaped defects 3 and 7; [verifiers README](packages/verifiers/README.md)).
- Unattended-scale isolation: bubblewrap, the same OS user (the shared server gives no root), `$HOME` hidden with an
  allow-list, a per-attempt clone with read-only alternates, network kept, CLI Workers and the Scheduled session
  (2026-11-15; decided as
  [ADR-0016](docs/decisions/ADR-0016-the-gate-is-enforced-by-reachability.md) on 2026-11-27).
- Property-based and formal verification wait for an Escaped defect of their kind. pstack (MIT, Lauren Tan) is reused
  selectively as Worker procedures and a source for Guardrails, never as a control plane or a substitute for System's
  verdicts; copied files keep attribution and the upstream commit (FL, 2026-11-15). The Guardrail rule (Q8) is in
  [workflows/README.md](packages/workflows/README.md).
- A task's context pack is written by the caller who read the code, not by a plan step (FL, 2026-11-15; `develop.yaml`).
- Release boundary (RB, operator, 2026-11-16/17): the `upgrade` check (rb-1) rehearses the update from `main`, path-limited; a git `pre-push` hook (rb-2) covers hand pushes; TR's close criterion stays and RB is its path.
- Q31: the failure-cause question gains `flaky` and `process` (cls-3). Q34: `docs` runs the impact check (dc-1). Q35: the headline measure and Escaped defects come from records (ms-1).
- Q36: open work lives in STATUS, not in a session's chat. Q37 (replaced by ADR-0044 decision 7): an Item is split only where its parts are independent; a good Item is one whose requirement is clear. Q38: a `toolShare` above 1 is investigated (tool-1).
- From the grilling of "Verified Feedback Loop v2" (2026-11-16): no new measures, no confidence in failure classes, no recovery-decision component in the core (a recovery rule is a Workflow declaration); a Task's Done when is guidance and only a Verifier's criteria gate. rb-3, rb-4, cls-4 and cls-5 are the fixes; `outside.test.ts` holds the b131dd34 and c6e7cba1 cases.
- Dependencies and priority (2026-11-17): `after:` names only a real dependency; priority was the order of lines in STATUS.md (now the Item files); independent Items run in parallel, each in its own worktree. Intent is an Artifact (in-1 to in-3); the scheduled session runs on System only until DNA has open Items.

## 1. Finished milestones

| Milestone | What it gave | Where |
|---|---|---|
| MVP-0 | Work and Artifact IDs that survive restart, Worker takeover, effects with intent and outcome, two YAML Workflows on one controller | PR #2 (`8b6a4c8`), [MVP-0 plan](https://github.com/tsuuanmi/System/blob/709942819e56c57452bf72c2db019c845fca1d74/PLAN.md) |
| B0–B4 Brainstorm | Three Worker attempts (Claude, Codex, synthesis) from one brief; the B3 result is in [brainstorm composition](docs/architecture/brainstorm-composition.md); the concurrency fixes | PR #2, [section 2 and 5](https://github.com/tsuuanmi/System/blob/aaa38f616c53b31003629fdb67a53bec1a06d80f/PLAN.md#2-execution-checklist-and-gates) |
| P | Stance per proposal by default, System publishes its own PRs and merges into `dev` ([ADR-0008](docs/decisions/ADR-0008-dev-integration-branch.md)) | PRs #5–#7 |
| H (releases R1, R2) | One long-lived Host ([ADR-0007](docs/decisions/ADR-0007-one-long-lived-host.md)), parallel steps per Account | PRs #8–#28, [H](https://github.com/tsuuanmi/System/blob/aaa38f616c53b31003629fdb67a53bec1a06d80f/PLAN.md#h--one-long-lived-host-adr-0007-as-amended-prop-0004-accepted) |
| O | Goals, `system mcp`, the Orchestrator, completion notices (ADR-0009, retired; Goals removed in DF) | [O](https://github.com/tsuuanmi/System/blob/aaa38f616c53b31003629fdb67a53bec1a06d80f/PLAN.md#o--orchestrator-and-goal-adr-0009) |
| A (with the speed pass F), D, L1 | Faster checks (2 min 28 s), the Host restarts itself on new code, the remote sign-in races | PRs #31–#33 |
| OC | A replaceable Orchestrator: decisions, the brief, live progress, stalls, Sub-workflows (PROP-0006, retired) | PR #39, [OC](https://github.com/tsuuanmi/System/blob/aaa38f616c53b31003629fdb67a53bec1a06d80f/PLAN.md#oc--a-replaceable-orchestrator-and-the-checks-as-a-sub-workflow-prop-0006) |
| CQ | Worker policy, `paths` checks, the merge queue by leased push (PROP-0007, retired) | PR #42, [CQ](https://github.com/tsuuanmi/System/blob/aaa38f616c53b31003629fdb67a53bec1a06d80f/PLAN.md#cq--worker-policy-faster-and-clearer-checks-and-a-merge-queue-prop-0007) |
| After CQ | Profile patches merge by `ref`, fflate 0.8.3, the Host-exit backstop, reads while the Host waits to upgrade | PRs #45, #46, #59, #62 |
| W, WW | The ChatGPT Website Worker (W) and Website Workers: Runtime `web`, generic Procedures on a UI map, Power by tier, the canary, `citations-v2`, `research-fanout`; built by System Works on branch `web-workers` | PRs on branch `web-workers`, merged into `dev` 2026-11-09 at canary 94% ([PLAN.md at `6af50a7`](https://github.com/tsuuanmi/System/blob/6af50a7/PLAN.md); PROP-0005, retired) |
| DF | System develops System: Items in `STATUS.md` and `system status`, claims, tests first (`feature.yaml`: red check, tests frozen), a check the base fails too is held, one retry per failing check, `work wait` and `system mcp` across Host restarts and updates; 11 System Items merged by System Works in its last two days with no operator touch; DNA (Rust) the second repository; DF3 passed on the session takeover of 2026-11-09, whose questions became df-24, df-28 and df-31 (operator, 2026-11-10: no second run) | [DF at `ea71d80`](https://github.com/tsuuanmi/System/blob/ea71d80/PLAN.md#3-df--dogfood-decided-2026-11-08) |
| SC | Several Accounts per Runtime: Account identity and the provider's account ID (sc-1), roles `code.develop` and `code.tests` (sc-2), quota readers (sc-3), routing by Headroom under a Ceiling (sc-4), and the first remedies for outside failures (sc-7 to sc-13) | [SC in the pinned file](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md), PRs #160 to #186 |
| RO | Robust to outside failures: 10 Items in a row (ro-7 to ro-16) with no Outside failure, measured from `work report` (ro-5); routing by Headroom with no preferred Account (ro-7), `status` shows the final Artifact (ro-10), research prefers the web Runtime (ro-12), MCP across an update (ro-13); the tests step moved to Claude Code (operator, 2026-11-13). Core 3,982 lines, docs 4,283. ro-15 failed on its change and moves to SS | [RO in the pinned file](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md), PRs #196 to #212 |
| CM | Continuation and merge integrity: the Host carries waiting Works on after a restart (effects still wait for a run), three Outside failures in a row hold a step, the merge re-check is a bound verification, Item dependencies `(after: ...)` and the `statusmd` check, a human caller needs a terminal (ADR-0011), the Host never picks an Item (ADR-0012) | PRs #249 (release), Works listed in [RES-0012](docs/governance/retired.md) in the pinned file |
| DG | First-attempt acceptance: first measure 12 of 14 Items merged by their first Work (86%), 4 System defects fixed (dg-6 to dg-9), stopped for review with dg-10 and dg-11 open (operator, 2026-11-10) | PRs #145 to #172, [DG in the pinned file](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md) |
| SS | The scheduled session: `claude -p` run by a systemd user timer with `tools/night-session.md` (6 Items or about $15 a night, writes no Items, never releases), the night report stored and sent by the launcher; canonical Workflows `develop`, `hygiene`, `research`, `brainstorm`, `code-checks`; frozen tests and the red check deleted | `168199e`, PRs #218 to #234, [SS in the pinned file](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md) |
| TR | Trust: a Task names invariants and System lists the changed tests (tr-1), research format fixes (tr-2, tr-7), failure classes (tr-3), `research-source.yaml` (tr-4), `DOC-LEN-001` at 120 characters (tr-5), the release procedure (tr-6) | release `41cbfea`, PRs #264, #268, [TR in the pinned file](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md) |
| BS | Bootstrap: `system bootstrap plan` and `check` (read-only), the zero-checks verdict is inconclusive, MCP instructions, a draft of the first checks file | PR #272, [BS in the pinned file](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md) |
| NM | Capability names: Abilities declared by Runtime adapters, Roles in the Workflows, the profile moved to the new names (2026-11-15) | [NM in the pinned file](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md) |
| FL | Flow and verification: focused tests in implement (fl-1), a context pack per Task (fl-2), the unit-test slowdown found (fl-3), attempt summaries (fl-4), `afterInstall` checks and the install verdict (fl-5, fl-6), Guardrails for Escaped defects 1, 3 and 4 (fl-8 to fl-10), the five measures (fl-11); first install Verdict passed (work:e31e50fd) | close `a96b498`, release `edb4058`, [FL in the pinned file](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md) |
| 2026-11-16/17 (RB, classes, Intent, measures) | About 40 Items, rb-1 to rb-5, lim-1, flaky-1, mcp-1, mcp-2, in-1 to in-3, cls-1 to cls-5, ms-1, ms-2, def-2, dc-1, install-1, tool-1, rsn-1 and others (STATUS.md in git history): the `upgrade` and `secrets` checks, the `docs` impact check, failure classes from structure, `flaky` and `process` causes, the Classifier component, Intents, defects and confirmations as Artifacts, the headline measure from records | `dev` merges to close commit `3ab10ae`; simplification pass in the next merge |
| DP, RC (2026-11-18) | Deep modules: Host client, Item gate, Verification, structured failure causes, `WorkState` facts, next-move, Account admission, one attempt lifecycle, Runtime adapters; `controller.ts` 1,322 → 1,031 lines; dp-1..dp-12. Root causes of recurring failures: rp-1, flaky-2, rc-1, rc-2, rc-3, and the time-dependent intent test fix in work:5fd0b709 | release PR #411 (b98e992) |

Who built them: PRs #5–#36 were System Works, apart from #34 and #35 (the operator's sessions); OC, CQ and the PRs after CQ
were built by the operator's sessions directly; since DF, System Works build System's own Items.

## 2. Growth and feedback budgets (Charter 11 and 12)

Record the measures at the end of every milestone. The measures of effect (Verified Success Rate, Recurring Failure Rate,
Escaped Defect Rate, Cost per Verified Work, Time to Verified Resolution) and the headline measure (verified Items merged per operator touch) come from `system work report --since <date>`, not by hand;
Escaped defects are recorded with the MCP tool `defect_add` (`escaped-defect@1`), and `--escaped <n>` is only an override the report labels. The active core's lines and the docs' are a trend recorded here at each milestone, never a gate ([ADR-0015](docs/decisions/ADR-0015-changeability-is-measured-not-budgeted.md)); `work report --since` shows the core's lines at the range's start and end. Older columns: [PLAN.md at `97a1adb`](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md#2-growth-and-feedback-budgets-charter-11-and-12); the FL-close columns and paragraphs: [PLAN.md at `4f6cb24`](https://github.com/tsuuanmi/System/blob/4f6cb243f59581379e1e3babd8cd38708531dd81/PLAN.md).

| Measure (trend) | DP close (2026-11-18) | 2026-11-27 (counted from the tree at `4f6cb24`) | 2026-12-02 start (`7458724`) → end (`2a5f876`) |
|---|---|---|---|
| Active core, lines (`.ts` of `packages/work/src` and `packages/artifacts/src`) | 5,117 (4,840 before DP) | 5,639 | 7,059 → 7,088 |
| All package source, lines (`packages/*/src` `.ts`) | 17,098 (2026-11-17) | 19,303 | 22,429 → 23,469 |
| Docs under `docs/`, lines (files) | 3,624 (35) (2026-11-17) | 5,058 (52) | 5,491 (54) → 5,657 (56) |

Restructuring of 2026-12-02 (Intent 207bc2d27ebf, [ADR-0024](docs/decisions/ADR-0024-no-system-app.md); releases `7458724` to `2a5f876`: tmo-1..3 and the flaky fixes, the check speed-ups, releases A and B, wave 3), counted with `git grep -c ''` on both commits, the core by the definition of `packages/work/src/core-lines.ts` (the same figure `work report --since 2026-12-02T00:00:00+07:00` prints): the core grew 29 lines, all package source 1,040, docs 166 lines, test lines 29,474 → 31,236 (`*.test.ts` under `packages/`, 180 → 196 files), and packages with a `package.json` fell 21 → 19 (`git ls-tree` of each commit). Lines grew while packages and dead code went, so the trend is judged by the effects below, not the lines. Operator-facing effects measured the same day: the checks of a pull_request Work 193 s → 119 s (`parallel: 4`, chk-par-2), build about 53 s → about 15 s (`tsc -b`), a one-package lint 17-20 s → about 8 s, a test-support-only unit 92 s → about 30 s. These were carried directly by the operator, so they have no Works and are not first-Work merges.

Formatting of 2026-12-03 moves the baseline of every line count above: Biome (`biome.json`, lineWidth 160) put one property per line, so the format commit `0d32f95` alone took the core 7,582 → 9,326 lines, all package source 23,088 → 27,962 and test lines 32,090 → 41,364 with no change of behaviour (counted with `git grep -c ''` on `824d5c3` and `0d32f95`). Later trends compare against the formatted figures, never across that commit. `.git-blame-ignore-revs` is retired (operator, 2026-12-03); `git blame --ignore-rev <commit>` skips a format commit when one is in the way.

Split of `packages/work/src/controller.ts` (Intent 9fb3be7c648f, 2026-12-03): 1,489 lines → 375 in `controller.ts` and eight concern modules of 29 to 263 lines; no behaviour change, no test edited (the core grew by the module headers, imports and delegates).

**Escaped defects** are counted from records (MCP `defect_add`); the 10 counted by hand up to FL's close: [PLAN.md at `97a1adb`](https://github.com/tsuuanmi/System/blob/97a1adb2756e31eed15434fb9916b83dd2fa7255/PLAN.md#3e-tr--trust-decided-2026-11-14).

Every milestone ends with a **simplification pass**: a System Work (Sonnet) proposes deletions and simplifications (dead
code, unused abstractions, duplicated tests, docs that restate others), and the operator reviews it like any PR. The
Sonnet code review's Standards axis also checks the code against Charter items 8, 11 and 12.
A milestone closes only when every failure class that recurred 3 or more times in its range (`system work report --since <milestone start>`, `recurringClasses`) has a root-cause Item or a recorded reason in the milestone's section (rc-1).

Checks per Work (RES-0018, Item chk-reuse-1): before reuse, 2026-11-26 (29 merged Works), median 3.7 min and p90 14.3 min. After: not yet measured; reuse applies only
where a pass with byte-identical inputs exists (a retry of a reopened step, a Work on a base already checked), so the after figure is taken with
`system work report` over the Works merged since this Item and recorded here with the Work count, next to the before.

Checks run in parallel (Item chk-par-1, 2026-11-27): measured, not adopted. Typecheck, lint, unit and smoke write nothing into the worktree and together took 53 s against 121 s in sequence, but the leak sweep keyed by the one `HOME` and the load on a Host that runs checks of two Works at once block it (reasons in [packages/verifiers/README.md](packages/verifiers/README.md)). Checks per Work are unchanged by this Item: median 3.7 min, p90 14.3 min (the before of chk-reuse-1).

Checks run in parallel, opt-in (Item chk-par-2, 2026-12-02, asked by the operator): the top-level `parallel: <n>` of `.system/checks.yaml` runs up to n checks at once, the setup checks keeping their order; each check is named in its environment, so the leak sweep blames the right one (the first blocker of chk-par-1), and the width is the file's, the load staying bounded by `maxConcurrentChecks` and psi-1 (the second). This repository's real pull_request checks on the change that added it (docs, ratchets, secrets, install, build, typecheck, lint, unit, smoke) took 193 s one after another and 119 s with `parallel: 4`, the same nine passing with about the same time each (load about 8). This repository's file sets the key only in a release after the one that knows it (Escaped defect 7).

Checks of a develop Work (Item i-11, 2026-12-11): a change that already contains the base's tip is now checked on the `merge_group` tier too (lockkind-4 merged with `smoke-full` skipped), so the time a develop Work takes grows by the `merge_group` checks its files select (`smoke-full`, `upgrade`, `install-guide`); a check passed on byte-identical inputs is still reused at publish. Not yet measured.

The `ratchets` check is retired (operator, 2026-12-02): the `as unknown as` baseline in `.system/ratchets` and
`scripts/check-ratchets.ts` are deleted; a debt count that only fails is a petty failure while System is in development
(AGENTS.md "No petty failures"), and `lint` remains the check of the sources.

`DOC-LEN-001`, the 120-character limit on a prose line under `docs/` (tr-5), is retired (operator, 2026-12-03): a hard wrap is not a fact about the work, so the check only failed for a reason unrelated to it (AGENTS.md "No petty failures"); generated index rows are one line each.

The `system` commands `defect add`, `defect withdraw`, `claim`, `confirm` and `intent new` are retired (operator, 2026-12-03): the MCP tools `defect_add`, `defect_withdraw`, `item_claim`, `artifact_confirm` and `intent_new` duplicate them and nothing used them from a shell; the Host operations stay.

`Artifacts.supersededBy` is deleted (operator, 2026-12-02): it had no caller outside its own test (lineage is read from the envelope). The `red:` note of `code.required-checks` is gone too: the key is only accepted, for DNA's checks file, until DNA's Item that drops it.

Item i-57 (2026-12-12; ADR-0044 decision 9, first stop condition) supersedes the 2026-12-07 consequence below that `web.search` belongs to the web Runtime alone: Claude Code declares `web.search` again, on the tools its invocation already allowed, and `research`, `investigate` and `research-lanes` run with `runtime-web` off. Existing Claude Code Accounts become eligible for web research (queries to the provider, untrusted public pages; `sandbox: true` is a filesystem boundary, not an egress allowlist); `system workers --json` shows it. Codex and Antigravity are unchanged ([why](packages/runtime-cli/README.md#abilities-and-grants)). The live Claude Code evidence is a credential-gated smoke (`SYSTEM_REAL_AGENTS=1`, `CLAUDE_CODE_OAUTH_TOKEN`) and is outstanding until run.

The trial of ADR-0044 decision 6 (2026-12-12): `review` and `maintain` with one Worker of the best tier, as Workflow files on the Host (pinned specs `sha256:622106466bec` `review-one` and `sha256:7b69bffba8c5` `maintain-one`), on 20 real Works. Ten `review-one` Works on ten Item changes merged that day: all succeeded, 81 to 324 s, 0.24 to 1.4 million input tokens, 4 to 9 findings each, most confirmed. Three of them ran against the four-Worker `review` too: 24 findings against 30, 117 to 183 s against 261 to 364 s, a third of the input tokens; the four Workers found one real race the one Worker missed (`fillCache`'s shared tmp path, i-33) and the one Worker found three the four did not. Ten `maintain-one` Works on ten disjoint scopes all merged into dev on their first Work (+227 −404 lines), against 3 of 6 for `maintain` (the other three failed in their scouts on the environment). Removing the scaffolding changes `packages/workflows/`, a Gate path, and waits for the operator.

The Workflow `research-source` is retired (operator, 2026-12-07; 11 Works, the last on 2026-11-30): it needed `web.search` and `repo.read` together, which no Account had once `web.search` belonged to the web Runtime alone (superseded 2026-12-12 above: a Claude Code Account now has both, but the Workflow stays retired, as its questions are served better by `critique`); questions about a repository's source go to `critique` (critique-1) and web questions to `research`.

The `system items migrate` command, `migrateItems` and `migrateStatus` are retired (operator, Item i-28): the migration to Item files is done, nothing else called them, and `plan.yaml` now proposes Item YAML only (a base without a tracked `.system/items/` is refused); the stored `status-lines` criteria of earlier plan Works are still decoded by `packages/verifiers/src/pinned-item-lines.ts`.

`ProviderErrorKind` values `conversation_lost`, `input_dropped`, `reconciliation_failed`, `internal`, `egress_denied` and `worker_changed` are deleted (`wfail-4`): ported from System 1, nothing raises them.

## 3. Open work

Items are in [`.system/items/`](.system/items/); this section keeps only the decisions that still bind. Left to the operator (BS):
the role `research.source` in the profile, so that `research-source.yaml` excludes web Accounts. Closed records (DP and
RC's close review and measures, the ROI review, EV's and RB's review records, ID's sources, the sb-1, DNA-intent, IR and
CT log) are in [PLAN.md at `4f6cb24`](https://github.com/tsuuanmi/System/blob/4f6cb243f59581379e1e3babd8cd38708531dd81/PLAN.md).

- **DP and RC:** a defect is a develop Item with a red test, and a restructuring is behaviour-keeping. The pinned-verifier
  `error` in the controller and `hold` in the merge check is deliberate: a merge awaits an Approval. No "judge" term.
- **EV (operator, 2026-11-18):** "reliable" means an evening's Works reach a correct terminal state with no operator
  present and nothing merges that its checks did not pass, judged by the existing measures; model judgement does not
  move into the Host (ADR-0012). A caller may submit Works that write nothing to a repository (research,
  brainstorm, plan-items, critique) without asking, at most 8 a round; a review round with fewer than 3 accepted
  Items ends the self-improvement. Sandbox: ADR-0016's layer; it replaces
  Claude Code's own (sb-1). Reading Item state back from git waits for a second machine or a restore.
  One release per accepted batch. Before a caller asks for `system release approve` on a batch that changes code, it
  runs `critique` on the batch's diff and gives the summary's Artifact ID with the request (operator, 2026-12-07).

### ID — Identity (decided 2026-11-21)

- A product Batch records the product's own measure before and after it; System records the number and owns neither
  the evaluation set nor the error budget. Operator acts stay the headline's unit.
- An Item for System is opened only when a product Batch's records point at it, when it repairs a promised safety
  guarantee, or when it deletes something unused.
- One caller session at a time writes Items and submits Works for a repository (from 2026-11-21).
- Roles by fit: Claude Code implements; Codex is tried on work that does not write to a repository, by configuration
  only; a Codex adapter for web research is an Item only if that is useful.
- The caller session carries DNA's supply loop (evidence, `plan-items`, one Intent, the scheduled session, one release).
  The error budget, adjudication, re-baselining, approvals and releases stay the operator's; the full T2 evaluation
  runs at night or at a release, not per Work; held-out batches are never read by a Work.
- Release delegated (operator, 2026-11-26): to a caller session on conditions: the release pull request's CI passes and
  `system update`'s release check and install check pass; any failure stops the release, records an Escaped defect and
  is fixed through a Work. Never approve, deny or verify again. A caller's release is not an operator act (ms-4).
  Not delegated (operator, 2026-11-27): a release that touches `packages/verifiers/src`, `packages/effects/src` or
  `packages/workflows/*.yaml` (`packages/app/workflows/*.yaml` and `workflows/*.yaml` before 2026-12-01), because those take effect only at a release; a caller's release that touched them is reported as
  a violation (relgate-1) and recorded as an Escaped defect.
  Unless the Operator approved that release commit (operator, 2026-11-28; ADR-0019): then a caller session may merge
  and install it.
- No Item caps (operator, 2026-11-26): the scheduled session and a `/goal` session take every Ready `todo` Item; each
  Item is still one Worker attempt with a test that fails first, and the Operator settles the Intent behind it.
- Reopened by: Items per operator act on product Batches staying under 3.6 after three Batches; DNA Batches whose
  operator minutes are mostly running the loop; ADR-0016's layer failing in a way configuration cannot fix;
  late-caught or escaped defects rising under ADR-0014's tiers.

### RB and later decisions

- revertstore-2 (2026-12-10): the refused-revert rehearsal (`--add-record-key`, added by revertstore-1) was removed: it took 261 s of the `upgrade` check (test file 122 s before, 421 s after); the read-back after the revert stays.
- RB: the unattended-scale spike (isolation in section 0) comes after the Items still open in `.system/items/`. The
  Classifier stays off and report-only after two evaluations failed cls-2's gate (63.4%); keep the code, off;
  re-evaluate past 80 labelled failures and delete packages/classifier then if the gate still fails (Charter 9).
  Contracts are JSON Schema; Jev is not adopted now (section 4).
- IR (2026-11-20): batches 2 and 3 (context-pack and file-overlap warnings, `guardrail.yaml`, a Model check of Done
  when, Triage in shadow, a doc-truth Model check) open only when `recurringClasses` on DNA's Works ask for them;
  rerunning a check stays the operator's (RO). CT: checks in tiers by event, [ADR-0014](docs/decisions/ADR-0014-checks-in-tiers-by-event.md).
- The gate holds unattended (operator, 2026-11-27; Intent 21e4cf418770, ADR-0016; Items gate-2, iso-1 to iso-4,
  relgate-1, cost-1; released as 0d63354 on 2026-11-27). The ID rule for opening a System Item stands. Removing the Item cap on 2026-11-26 waived the
  2026-11-16 condition that isolation comes before raising the Scheduled session's limits; adding repositories still
  waits for iso-1 to iso-3 released. This repository's Gate paths are `.system/checks.yaml` and `.github/workflows/**`.
  Required status checks `build` and `docs` are on `main` (operator, 2026-11-27). `claude-code/c4` runs with `sandbox`
  on since that release (a real attempt, work:69b5e97f, ran under bubblewrap: no `~/.ssh`, no Host state, `hooks/`
  read-only, the repository's Node); the operator decides default on from that night's Verified Success Rate. The `unknown` failure class gets no Item: 66 of its 69 since 2026-11-01 came before
  2026-11-20 (rc-1 catches a recurrence), and Satisfied keeps needing a test a Verifier ran.
- The Scheduled session is a deterministic caller (operator, 2026-11-28; [ADR-0020](docs/decisions/ADR-0020-the-scheduled-session-is-a-deterministic-caller.md), evidence RES-0022;
  Intents d914f2a00517 and 9dceb6383af2; Items sch-1 to sch-7, alog-1, alog-2, sum-1, fin-1, trace-1, cite-1). The measure: every Item Ready at the
  start of a pass ends it merged, held or failed with a recorded cause, and the operator is notified, also when the pass could not start. Not
  taken up, with what reopens each (RES-0022, "Candidates not taken up"): Claude Code, Codex and Antigravity through DSH headless or ACP adapters
  (dropped), DSH headless with a DeepSeek model as a Runtime, resume of a Worker's session, `dsh-sandbox-local` for the layer.
- Next directions, in order (operator, 2026-11-28, second grilling; Intent 023403c7c532): harden the release of 2026-11-28 (Items pass-1 to pass-7, brief-1,
  smoke-1, safeup-1, safeup-2, help-1, ref-1, docimp-1, rel-4, rel-5, agyf-1, agyf-2, rsrc-1, cat-1, fin-2; rel-3 is replaced by rel-4 and rel-5); fewer
  failed rounds, the docs check first; supply of Items; the research Worker; a Schedule that carries one Work, with the web canary as its first use. The
  Schedule runs at most 4 Works at once for the first week. The citation ratio policy stays until the operator has read work:b88bf2af.
- The UI map's model-proposed healing is deleted (2026-12-02): it was disabled in code and never ran (`ui-map@1.9` drops the action's `heal` and the element's `fingerprint`).
- The Website Worker's row was off in the operator's profile from 2026-12-02 (not used) to 2026-12-06; it is on again since release `47f972bf`
  with the two ChatGPT Accounts. Everything of the Website Worker stays in `packages/runtime-web` (its page logic in `src/driver`).
- The Website Worker was reworked in one pass on 2026-12-06 ([ADR-0026](docs/decisions/ADR-0026-website-workers-are-a-ui-map-and-a-tab.md), accepted, carried directly
  by the operator's session): no Site in code (a Site is a UI map file with every binding named), one request as `ask` in the shape of OpenAI's Responses API
  with one set of error codes, a `BrowserSession` per Account whose tabs are the attempts (`maxConcurrentAttempts`), always on a private Xvfb, and a map check
  with the `site-map` skill for a Site that changed. No DeepSeek map is shipped.
  Trend of `packages/runtime-web` against `9f38739f` ([ADR-0015](docs/decisions/ADR-0015-changeability-is-measured-not-budgeted.md)): source `.ts` 5,108 → 6,283 lines
  (the session, `ask` and the Site checker are new), test `.ts` 5,528 → 5,530 lines and 157 → 133 test declarations, 35 of the 133 for those new parts,
  the package's Markdown 681 → 491 lines; the `web` check 130 tests in 160 s → 108 in about 125 s on the same machine.
- The Website Worker's first trial on real Sites (operator, 2026-12-06), in this order: release the rework and turn the row on with the two ChatGPT Accounts;
  write `packages/runtime-web/ui/gemini.ui.yaml` against the live Site with the Site checker (no fake page and no conformance for it until it has passed
  the trial) and register three Gemini Accounts, each its own Chrome profile, with no Role and with `models` named from the live menu; then three rounds of
  five `research` Works sent at once with the canary's question, each pinned to one Account (`--worker <ref>`, one tab per Account), started only when no
  other Work holds a web Account. It passes when at least 14 of the 15 Worker steps are accepted by the citation verifier, no Account goes to
  `needs-sign-in` or `challenged`, and five at once finish sooner than five in a row. After a pass: two tabs per Account under the same criteria, and Roles
  for the Gemini Accounts. After a fail: fix from the evidence of the failed Works and run all 15 again. Not built: an OpenAI-compatible HTTP endpoint in
  front of `ask` (nothing calls it; looked at again after the trial).
  Step 1 is done (2026-12-06): release `47f972bf`, the Site checker clean on chatgpt.com, one real Work accepted on `web/chatgpt/second`.
  Step 2 so far: the draft `gemini.ui.yaml` (`ui-map@1.11`) holds on Gemini's public page with no Account: the checker, a short prompt and a 9.7 KB prompt
  answered through `ask`. That page showed three things the format assumed from ChatGPT, now fixed: a model menu that is itself the list (no
  `showModels`), no element while a paste is taken (`attach.adding`), and an editor that rewrites a paste (list lines become list items), so Gemini's
  prompt is inserted as text. Release `04f4e387` registered the three Accounts. Two are signed in (2026-12-06), and their pages showed three more things
  (`ui-map@1.12`): a page in the Account's own language, where no English name matched and a finished sign-in read as an unknown page (`site.homeQuery`,
  and an `auth.account` that reads the link, not the label); a tip whose backdrop took every click (`overlays`; a click now ends by `settings.clickMs` as
  the map's drift). The signed-in menu lists Auto, Everyday help, Deeper analysis, Code & complex work.
  Release `65ca5681` (2026-12-06) carries it; with it every Account is named by its number (operator, 2026-12-06: `claude-code/1` to `4`, `codex/1`,
  `2`, `antigravity/1`, `2`, `web/chatgpt/1`, `2`, `web/gemini/1` to `3`; no `default`), each keeping its directory by `claudeHome`, `codexHome`,
  `agyHome` or `profileDir`, and the bundled Accounts are `claude-code/1` and `codex/1`. Two Works at once on one Account: both accepted on
  `web/chatgpt/2`; on `web/gemini/1` both tabs ran their turns to the end (model selected, answer read) and all four attempts failed on the outputs,
  because Gemini shows a fence's name nowhere and writes a URL in JSON as a Markdown link to itself (`ui-map@1.13`: `answer.blocksInOrder`; a JSON
  output keeps such a URL alone). Release `2db52717` (2026-12-06) carries it, and the rerun on `web/gemini/1` did not reach it: five answers in a
  row were one of Gemini's own error sentences (now candidates of `answer.error`, so such an answer is a `site_error` and the Account cools
  down), and one attempt met a page with no mode picker. About one read-only load in three came up so, on
  both Accounts, most often the first after Chrome starts, and the next load had the picker: a turn whose model menu does not open now opens the
  Site once more before anything is typed (`reloaded` in the evidence). Release `e785412c` (2026-12-06) carries both; two Works at once on
  `web/gemini/1` then got two more error answers: one read as `site_error` (the Account cooled down for two minutes), one a third sentence, added
  since. Why Gemini answers so is not known: the prompt is byte for byte the one it answered with both blocks at 09:53 UTC, and the seven error
  answers since 10:32 UTC came whether the Works were sent together, alone or 48 minutes later. Typed by the operator by hand, the same prompt was answered, so each
  mode was then asked once through `ask` (11:54 to 11:59 UTC): Auto and Everyday help answered with both blocks; Deeper analysis gave an error
  sentence again (an eighth; by hand on the operator's own computer it answers, so the cause is in System's session with that mode and is not
  known); Code & complex work is not in the Account's plan: choosing it opens an
  upgrade dialog whose backdrop covers the page, which reads as drift of the picker today (open: name it in the map as a model the Account is not
  offered). With the profile's `standard` tier on Everyday help (release `d03b3a0e`), two Works at once on `web/gemini/1` were both accepted on citations
  (36 s and 70 s; the outputs filled in order, the URL plain): Gemini's first accepted Works. The operator then set every tier of the Gemini
  Accounts to Auto for now (2026-12-06). The menu also has a "Thinking level" list, which nothing binds.
  Step 3, the trial (2026-12-06, release `d5f4f354`, all five Accounts signed in, every Gemini tier on Auto): 14 of the 15 Worker steps were accepted
  on citations (5, 4 and 5 of a round); every Account stayed `available`; a round took 49 to 55 s, where its five Works' own times add up to 183 to
  213 s (five in a row were not run). It passes. The one failure (`web/gemini/3`, round 2) sent nothing: the page came up without its mode picker and
  so did the page opened once more, the first time the second load did not have it (`ui_drift` at `model`; the screenshot shows the icons drawn and
  the sidebar still loading).
  The browser, looked at the same day because the operator saw the sign-in window draw its icons as their names: the Chrome the Host runs is the
  managed Chrome for Testing 155.0.8059.39. It names itself to a site as `Chromium 155` with no `Google Chrome` brand (stable Chrome is 158; the
  server's own Chrome on `PATH` is 95, too old to be chosen), has no WebGL or WebGPU on the Xvfb display, and reports 256 cores. The page without its
  picker and the icons as names are one failure: on the signed-out page with an empty profile, 12 of 87 loads on a Chrome that had just started came
  up so (the page cancels a batch of its own requests in its first second), and 0 of 96 loads in a Chrome that stays up (eight in a row, twelve
  times). It is not the engine's default switches (2 of 16 without them, 1 of 16 with) and not QUIC (3 of 16 with it off, 2 of 16 on); opened once
  more, each of five such pages had the picker. Deeper analysis gave its error on `web/gemini/2` and `web/gemini/3` too (eleven of eleven through
  System, about 2 s after the send), so it is no one Account's state.
  Google's own Chrome was then tried on the server (operator, 2026-12-06; its packages unpacked under `$DSH_HOME/system/browsers/google-chrome`, not
  installed): 0 of 36 loads on a Chrome that had just started came up without the picker with Google Chrome 158 and 0 of 24 with Google Chrome 155,
  against 14 of 107 with Chrome for Testing 155 that day, all on the signed-out page. So the brand matters and the version does not (a branded
  Chrome sends `Google Chrome` in `sec-ch-ua`; WebGL and WebGPU stay absent), and it is not the whole cause: signed in, one of eight loads on a
  Google Chrome 155 that had just started still came up without the picker. The three Gemini Accounts are set to Google Chrome 155 with `chromePath` in the profile: the version
  their profiles already have, so the managed Chrome can still open them (158 would upgrade a profile for good, and an unpacked copy does not
  update itself). With it on release `b07206e0`, six Works of six were accepted (three at once, twice), each Account's Chrome kept between its two.
  Deeper analysis does not follow the browser, the Account or the prompt: after eleven errors of eleven it answered three times of four with each
  Chrome on `web/gemini/1` between 13:36 and 13:46 UTC (a one-line prompt), then with neither (and not at 14:41 with Google Chrome); a one-line
  prompt failed on `web/gemini/3` like a Work's. It is the Site's state for these Accounts at that hour, so the tiers stay on Auto.
  An Account may now keep its Chrome between attempts (operator, 2026-12-06): `keepChromeSeconds` on the row or the Account, 0 by default. The
  profile sets 600; on release `296fc219` two Works in a row on `web/gemini/3` were served by one Chrome process, both accepted.
  Gemini asks in a temporary chat (operator, 2026-12-06): the map binds the signed-in page's toggle, so `temporaryChat` is on for a Gemini Account
  unless it says otherwise. The page that comes up without its picker is without that toggle too, so a turn now opens the Site once more when the
  chat cannot be entered, as it did for the model menu. Asked once through `ask` on `web/gemini/2`, a Work's prompt was answered with both blocks
  in a temporary chat (21 s; the address stays the home's). On release `f058a81f`, three Works at once, one on each Gemini Account, were accepted
  in a temporary chat (their stored conversations say so).
  Two web tests that failed in GitHub's runs on trees where they had passed have their causes fixed (#781): a Chrome that died as a tab opened left
  a rejection nobody awaited inside patchright (patched, [patches](patches/README.md); Item webflaky-1's first fix had changed the session), and
  the cancel test raced a clock. Release `b478586c` carries the patch, and the Host loads it at its next start (Item depver-1).
  The managed Chrome is Google's own (operator, 2026-12-06): [chrome.lock.json](packages/runtime-web/chrome.lock.json) pins Google's package of
  155.0.8059.39 with its sha256, and the Runtime fetches, checks and unpacks it with `dpkg-deb` (`@puppeteer/browsers` is gone). The version stays
  the one the profiles have, so none is upgraded; the current stable is a change of the lock on its own, because a newer Chrome upgrades a profile
  for good. The Accounts no longer need `chromePath`.
  The two-tab trial passed (2026-12-07, release `a4bf73a9`, every web Account on the managed Google Chrome 155 with `maxConcurrentAttempts: 2`): three
  rounds of ten pinned `research` Works, two per Account at once, 30 of 30 accepted, a round in 63 to 95 s, no Account `needs-sign-in` or
  `challenged`; in the round of one Work per Account before it, 4 of 5 (one `citations` verdict).
  Roles (operator, 2026-12-07): one Role per part, not one per Account. Brainstorm's two proposals both ask `brainstorm.idea`, and each names the
  other in the new step field `preferOtherProvider`, so the second goes to an Account of another Provider than the first one's when one can take
  it, and says so in its `dispatched` reason when none can (it was an admission refusal). A profile that still gives `brainstorm.idea-a` or `-b`
  has no Account for Brainstorm, and admission says which Role is missing. The Host's five web Accounts take `brainstorm.idea` and `research.lane`.
  The canary's gate holds on the managed Google Chrome (2026-12-07, release `9e434fa4`): 50 runs since the change of Chrome, ten on each of the
  five web Accounts, 48 accepted (96.0%), the Worker step succeeded in all 50; the two others are a `citations` verdict on a Gemini report. The
  report itself had stopped working on the Host: the records had outgrown Node's 1 MiB for a child's output, and a turn's stages `model` and
  `power` have the names of two of the report's counts. Both are fixed. On that release Brainstorm ran on two Providers (`work:1b81ca0e`: the
  two proposals on `web/chatgpt/1` and `web/gemini/2`, the synthesis on `claude-code/1`, 89 s).
  Research on Gemini (2026-12-07, release `9e434fa4`): with questions that need two or more sources, 0 of 3 Gemini Works were accepted. Gemini
  cites the sources of one claim as `[s1, s2]`, and `citations-v3` reads one id per pair of brackets. One sentence in the instructions of
  `investigate` (research and research-source, version 8) asks for one id per pair; given to the Host as a Workflow file, 10 of 10 Works were
  accepted (8 on Gemini, 2 on ChatGPT). Routing never chose Gemini for a research step nobody pinned: its map declared only `web.search`, so
  `prefer: web.browse` took ChatGPT, and with ChatGPT's slots full a Claude Code Account ranked first (a web Account has no quota reader). The
  Gemini map now declares `web.browse` too. Both are [#791](https://github.com/tsuuanmi/System/pull/791), whose release is the Operator's: it changes `packages/workflows/*.yaml`.
  A night's soak on the live Host (2026-12-07, 01:32 to 07:45 +07: a round every ten minutes of `research`, pinned and unpinned, and of
  Brainstorm, the research step carrying the one-id-per-bracket sentence of #791 as a Workflow file; releases `102b873`, `247750e`, `99172f5`,
  `280fc04` and `371514a` were installed between rounds). Research: 120 of 125 Works accepted (ChatGPT 65 of 68, median 45 s; Gemini 46 of
  48, 31 s; `claude-code/2` 9 of 9, taken when ChatGPT's four slots were full: Gemini's map does not declare `web.browse`, #791). Brainstorm:
  20 of 20, median 117 s. On the last release (from 06:12) 40 of 41 were accepted and none failed. Of the 171 web attempts in all Works from
  01:00 to 05:07, 165 succeeded, two were cancelled on purpose and four failed, all of one defect (below). Three Works failed `citations`
  because the model listed a source it never cited (two on ChatGPT, one on Gemini); a verdict had no retry. `research` (version 9) now
  reopens `investigate` once on a failing `citations`, with the verdict as its input `failure` (tried on the Host with a Workflow file: a
  ChatGPT answer that failed for an uncited source passed on its second attempt). One on Gemini was held, the verifier having found too few
  of the quotes' words on the two pages; the operator denied it.
  chatgpt.com shows the answer to one prompt in three ways, and which one is not the reader's doing: at the middle Power level, 44 of 88 answers
  had their outputs as labelled code blocks, 27 were the whole answer as text with its Markdown unrendered (read word for word), and 17 had
  their Markdown rendered with the fences as text. At the first level (Instant) 14 of 15 were blocks. Two Works at once on an Account, a `stable`
  clock of 20 s in place of 3 (3 of 8 blocks), and backticks asked in place of tildes (3 of 6) change nothing. In the third form the page joined
  a fence line to the line next to it in four answers, which failed for a missing output (one Work twice in a row): such fences are now taken
  apart (`joined` in the evidence), and the evidence counts the code blocks the page rendered (`blocks`), so the records tell the forms apart.
  From 05:07 to 07:45 the soak's 40 ChatGPT answers were read as 24 `block`, 11 `rendered` and 5 `joined`, and Gemini's 31 all as `order`:
  every one gave its outputs.
  An output read from the third form is the page's text, not the Markdown the model wrote (no headings or emphasis; a code example in
  it comes with its widget's own words). Decided (operator, 2026-12-07): it is accepted as it is; the outputs are whole and pass their check.
  Checked live that night, each accepted: a Work cancelled mid-turn on each Site (the tab closed within a second, the Account stayed in
  routing); `tier.economy` and `tier.frontier` on ChatGPT (Instant and High selected) and `tier.frontier` on Gemini (Auto); a step on a web
  Account whose inputs are two other web Workers' outputs (pasted as text on Gemini, one attachment chip on ChatGPT; its summary quoted both
  word for word); a report with a fenced code example (kept on Gemini and in ChatGPT's first form); the canary from the install, 5 of 5,
  and again on `371514a` (its report for the day: 58 of 60 runs passed, the Worker step 60 of 60, the gate holds).
  The fixes of the night: fifteen defects from three reviews of the package (#792, #793, #794), the joined fences and the canary reading
  `system workers --json` (#796), `blocks` (#798), and two defects an independent review found in #796 (#800: a fence named `report-notes` was
  read as `report`; a megabyte line of tildes took the reader, which runs in the Host's process, more than 100 s). Reviews of #792 to #794
  found two more: a session disposed before it started its Chrome, and a sign-in, did not wait for the profile's old Chrome to end (#803); on
  a map with no running marker, text that still grew without its done marker did not restart the `answer` clock (#804).
  Decided with the operator after it (2026-12-07). A web Account has no quota reader, so routing ranks every Account with a readable
  Headroom before it once the preferred ones are full: accepted. `web.search` becomes an Ability of the web Runtime alone (superseded 2026-12-12 by Item i-57: Claude Code declares it again) (Claude Code
  loses it, `web.browse` is folded into it, `research` loses its `prefer`), so a research step waits for a web Account. `research-source`,
  which needs `web.search` and `repo.read` together, is retired (11 Works, the last on 2026-11-30) for `critique`: four Workers of three
  Providers read a repository at a ref, each from its own angle, a frontier Worker writes one summary from their findings, and the caller
  reads that one Artifact. `research-lanes` gives the Role `research.lane` its Workflow: two lanes on two Providers answer one question,
  each with its own citation check, and a synthesis is checked again. Both new Workflows are tried as Workflow files on the Host before they
  are bundled. Both were tried (`research-lanes`: 10 of 10 Works accepted, 59 to 104 s; `critique`: on packages/runtime-web, 295 s, 22
  findings); the Items are `rsrcdel-1`, `webab-1`, `lanes-1` and `critique-1`, and the two tried files are commit `7dc49a97` of the
  branch `trial/batch2-workflows`, deleted once the Items are done. The second round of the same day: the stable release gate becomes
  v2 (Intent `095ad8bd1a0c`: `research` is qualified on the web Runtime, `research-source` leaves the list; `stabgate-1` wrote it into
  [stability.md](docs/requirements/stability.md)); the step field `prefer` is deleted (`prefer-1`); the
  bundled Account rows carry the new Roles, on every Claude Code row and not on one Account; `runtime-web` stays off in the bundle. The
  second run of `critique` gave two findings to Claude Code, one to Codex and one to Antigravity; its summary and the first share three
  findings of 22 and 26, so one run does not cover a package. Ten findings the caller confirmed in the code are Items after the batch
  (Intent `74c2c75bd48f`: `websignin-1`, `webcanary-1`, `webcanary-2`, `webconf-1`, `webfence-1`, `webtime-1`, `weblock-1`, `webkill-1`,
  `weblaunch-1`, `webcool-1`). The third round (Intent `98cac3f7a376`): an Account whose page no longer fits its map cools down after
  consecutive `ui_drift` failures, while a timeout or a stall still says nothing (`webdrift-1`); `cooldownSeconds` gets a longer default
  (`webquota-1`); a failure's screenshot is kept and the README warns of what it shows. Two releases: batch 2 is `rsrcdel-1`, `webab-1`,
  `prefer-1`, `lanes-1`, `critique-1` and `stabgate-1`, with the Operator's approval; batch 3 is the twelve runtime-web Items, released
  by the caller. The Critique of batch 2's diff (summary `sha256:42fa2165b68b`) said it was not ready: a `research` Work of the last
  release pinned a spec with `prefer`, which the new strict schema could no longer read (`specprefer-1`), and the new Workflows' tests
  passed with a step rewired to the wrong Artifact (`lanestest-1`); both join batch 2. An Escaped defect of `webab-1`: a smoke test that
  only `smoke-full` runs still expected `web.browse` (#818). Batch 2 was released on 2026-12-07 as `0cf5d1e6` (the second Critique,
  on the final commit, summary `sha256:c6439c4a8f75`, found nothing that blocks; what it left is `lanescheck-1` and `prefercompat-1`).
  The first six Works of batch 3 showed four defects that are not the Items' own, so their Items run before the rest of batch 3 and
  are released with it: a check of the web tests failed twice on a race of the test support's browser-install lock (`webflaky-2`);
  two Works were held for the Operator because a Worker's `Docs-Unchanged:` line outside the last paragraph of its commit message is
  lost (`waiver-2`; until it is released the caller retries the step with the reason); a Worker cannot commit under the Sandbox
  without naming an identity (`gitident-1`); and a Worker's `git stash` is the repository's own (`nostash-1`). A fifth: the Preflight
  cannot run under the Sandbox, which hides the release the install's entry follows. The fourth round (Intent `0ba89dc64736`): a
  sandboxed Attempt reads that release, read-only (`sbxpre-1`); a step without `repo.write` gets a Sandbox that cannot write its
  checkout or the common git directory (`sbxro-1`, after batch 3); red-first is counted from the Workers' reports before any check of
  it is proposed; batch 3 is released in two parts, the fixes of System first. The Critique of the first part (`53ec3702`, summary
  `sha256:f62b19d78664`) said it was not ready, and its release PR (#840) was closed: the profile-lock rule of `weblock-1` fails open
  (a live browser the rule cannot name loses its lock; the rule was the Item line's own), and the drift streak of `webdrift-1` is not
  consecutive. Both are Escaped defects, fixed by `weblock-2` and `webdrift-2` before the first part is cut again; `webpid-1` (a
  reused pid is never killed) is in the second part. The second Critique of the first part (`cf82f211`, summary
  `sha256:dfd5de8419a4`) found both fixes holding and nothing that blocks; what it left is `weblock-3`, `waiver-3`, `websignin-2` and
  `webfence-2`, in the second part. On its two open questions the operator settled (Intent `714b3815c10d`): a drift streak survives
  its cooldown (`webdrift-3` pins it), and a `Docs-Unchanged:` line counts wherever it stands in a Worker's commit message. The
  first Work of `sbxpre-1` failed and said why (the Sandbox cannot show a link); its line was rewritten and the second passed. The
  batch was released on 2026-12-07 in two updates: its first part (`cf82f211`) and then the rest (`951eaa12`; the install runs
  `c6aff285`). The Critique of the second part (summary `sha256:32079e0a6648`) found nothing weaker than the release before it and
  two claims not met in full: the cleanup of a failed launch still trusts a reused pid, and a start time that cannot be read falls
  back to the pid alone (an Escaped defect of `webpid-1`; `webpid-2`); the Attempt's own `system` and the release it may read are
  resolved apart, and the test of `sbxpre-1` runs a stand-in entry, not the Preflight (`sbxpre-3`). Its smaller points are
  `webfence-3` and `websignin-3`. Use on that release showed what the stand-in hid: no Attempt gets the script at all, because
  the Attempt's PATH is added after `attemptEnv` has looked for the install (work:e9f99496; a second Escaped defect of `sbxpre-1`;
  `sbxpre-2`). `prefercompat-1` stopped without a change: its Worker found that without the read path `work replay` no longer reads
  a finished Work whose pinned spec holds `prefer` (work:9fa66ffe). The operator settled it (Intent `a095038f566e`): a stored
  Artifact stays readable for as long as it is stored, N-1 is for a Host, a Work in flight and a config file; `prefercompat-1` is
  cancelled and the read path stays (`specread-1`). The same Intent closes the red-first count of batch 3: of 25 attempts with the
  duty 19 saw the test fail first and 6 did not (all Claude Code; five said so, none claimed a red it had not seen), the tests of
  all six fail on the unfixed source, and four of the six skipped it because the packages were not built; so the prompt says to
  build first (`redfirst-1`), no mechanism checks it, and the caller counts again after about 25 more attempts. The
  Critique of what followed (`951eaa12` to `a6cff409`, summary `sha256:90ac14ec2fcd`) found nothing that stops every Work and one
  thing weaker than the release before: the block removal of `webfence-3` can read an accepted answer as `ambiguous`. Its release PR
  (#870) is closed and `webfence-4` goes first; the rest of what it found is `sbxpre-4`. It also names the trade of `webpid-2`: a
  Chrome whose command line or start time cannot be read is left running and holds its profile's lock, where it was killed before. The
  second Critique of the batch (to `59b02ecb`, summary `sha256:0ec9c48373d6`) reproduced that the rule of `webfence-4` accepts an
  answer with a real second fenced claim; its release PR (#877) is closed too. Two rules that guess where a block stands from the
  text have each failed another case, so `webfence-5` returns the output reader to its released content and the README names the
  limit; the tests the Critique missed are `sbxtest-1`. The batch also carries one line of packages/verifiers/src (`sbxpre-4` made
  two inputs of the policy required), so its release waits for the Operator's `system release approve`. The canary's units were installed on the Host the same day, after `webcanary-1` and `webcanary-2`
  were released, and their first run passed on the five web Accounts (its own two time limits, constants, are deleted, #807). The
  first update to batch 4 (`484e3313`, the merge of #881) switched back: with `--wait 15` its wait ended while the Host drained a
  long publish re-check of another repository; the Host, once draining, kept refusing new attempts until that check ended
  (`updwait-1`; a Host that stops draining when an update switches back is not written as an Item). That night three read-only audits of packages/runtime-web at `e19c9970` (the rules of AGENTS.md, code
  nothing reads and the documents, the tests) were checked against the source and became `webdead-1`, `webdead-2`, `webtext-1`,
  `webtest-1`, `webtest-2`, `webcover-1`, `webcover-2` and `webdoc-1`. Left for a decision: the days a session cookie is kept
  (a constant of packages/runtime-web/src/login.ts), a 1 s wall-clock bound in a parser test, and the fixed `/bin/sh` of the
  display's launcher. The audit also named the display's start and grace clocks and the Chrome download's stall clock as
  constants: wrong, they are defaults of the clocks table (packages/work/src/clocks.ts) since 2026-12-02; what the table's guard
  does not see is a value written in place, nine of them (`clocks-2`). Batch 4 has been
  on the Host since 2026-12-08 00:11 (install `484e3313`; release check work:357445d8, install checks work:231e4d42), and use
  showed its two claims: the Preflight ran inside a sandboxed Attempt and passed (work:5cd52451), and an Attempt of a step that
  may not write the repository had its checkout and the git directory mounted read-only (a finding step of work:9a1e2c77). The caller's review of `webtext-1` found
  that its Item line was wrong: the text `session closed` it took out of the session is Chrome's own protocol error (`webflaky-1`),
  so `webtext-2` restores it (an Escaped defect, before any release); whether such a text, which the browser gives with no code,
  is a fifth exception to the rule on English text is the operator's to say. The canary's run of 00:08 failed in 11 s because the
  Host was upgrading (`hostwait-1`). A Critique of the whole of packages/runtime-web at `225149ae` (work:9a1e2c77,
  summary `sha256:aaad0c53a9e3`, 25 findings, each checked against the source and its history before it became an Item) gave
  `weblaunch-2` and `worklist-1`. Its first findings are about what quarantines or cools an Account and are the operator's to
  settle, with the records as evidence (422 web attempts from 2026-11-28 to 2026-12-07: 19 failed, one `signed out`, no
  challenge, none failed on 2026-12-07): a challenge read once and a sign-out held 3 s during the wait for an answer quarantine
  the Account; the ChatGPT map counts a `cf-mitigated: challenge` header on any response of the page; a paste the Site refuses
  counts as `ui_drift` toward a cooldown; a profile held by a Chrome of this host that this Host did not start fails every
  attempt at launch while the Account stays in routing; the answer wait's clocks in a UI map have no effect, the Runtime's
  defaults being written over them; a refused canary run leaves no record, so the gate does not see an Account that left routing. The
  Pass of 01:00 took `hostwait-1` and `weblaunch-2` by itself, and showed a defect of every Pass so far: a Task made for an Item
  without a `ref` starts from the HEAD of the operator's checkout, that night 141 commits behind the integration branch
  (`carrybase-1`); the Work of `hostwait-1` (work:8a9ff913) was held on a docs check that its stale base fails too, and waits
  for the operator. Until `carrybase-1` is released the caller submits each new Item itself, from the remote's tip. A Pass starts
  no Item whose line names a file that a running Item's line names, so such Items run one after the other. The Critique
  of the night's batch (`484e3313` to `a091ae42`, work:bcad1cb7, summary `sha256:c927ecbe6434`) found one thing that stops an
  unattended Host and two weaker ones, each an Item line's fault and none released: `updwait-1` holds the update's wait open on
  any refusal, so an update never ends on a Host that refuses without draining (`updwait-2`); `webdead-2` took the key
  `unverified` out of the UI map's format, which refuses a map the release before accepted (`webmap-1`); `carrybase-1` passes
  the ref's name where the commit is known (`carrybase-2`). Its two test findings are `webtest-3`. The release waits for the
  four. Red-first, counted again as Intent `a095038f566e` asks, on 29 attempts: under the old prompt (batch 4) 2 of 9 attempts
  with the duty did not see the test fail first; under the prompt of `redfirst-1` (that night) none of 8, and the tests-only
  Items showed their tests red by removing the guarded line, in part. 13 of the 16 attempts still met a missing build on their
  first test run and built then, not before. No mechanism is proposed. The Critique of the four fixes (`a091ae42` to
  `ad650e92`, work:0e467712, summary `sha256:2510c5652d93`) found nothing that makes the Host worse than `484e3313`, and the
  upgrade rehearsal passed at `ad650e92`: the batch is the release PR #904. Left from it: the base of a Pass's Task can be three
  minutes older than the remote's tip (`carrybase-3`); the update's wait starts again without a line in its log, and no test
  shows the rule on a real Host (`updwait-3`). Left for a decision: whether an `UPGRADING` answer alone is progress, or the
  drain must show its attempts ending. The update that installs this batch still runs the wait of `484e3313`. Batch 5 is on the Host since
  2026-12-08 03:16 (install `8b88d617`, release check work:eaf5be75, install checks work:5dea3117; its release PR waited 40
  minutes on an outage of GitHub Actions). Its first use showed that `carrybase-1` to `carrybase-3` change nothing through the
  Host: the handler of `task.new` gives `newTask` the ref `HEAD` when the caller gives none, so the Pass of 03:00 started
  `updwait-3` from the checkout's HEAD again (it conflicted with the tip and recovered by a reopen). The Item line asked for no
  test through a real Host, and neither Critique followed the call from the handler: an Escaped defect, fixed by `carrybase-4`. The Critique of
  `carrybase-3`, `carrybase-4` and `updwait-3` (`ad650e92` to `eab4e8b4`, work:b102a97f, summary `sha256:4b80c5322be5`) found
  nothing that breaks the Host, and the upgrade rehearsal passed at `eab4e8b4`. Two texts still told a caller to give a ref
  (`carrybase-5`). Left for a decision, each older than this batch in another form: an Item is read more than once with nothing
  that compares the reads (the Gate's check, the Pass's instructions and Workflow, the Task's base, each retry); a failed fetch
  leaves a Task on the ref last fetched, with a note the Pass does not read; in a repository without a remote an Item's Task
  starts from the local integration branch, not `HEAD`. Batch 6 is on the Host since 2026-12-08 04:04 (install `82f5b6d0`,
  release check work:66a34915, install checks work:8fe98a9f), by the first update that ran the wait of `updwait-2`. Checked by
  use: from the operator's checkout, 163 commits behind, `system task new --item` with no `--ref` stored a Task whose base is
  the integration branch's tip, and the canary passed on the five web Accounts on `8b88d617`. The Pass of 05:00 then carried
  `webchrome-1` by itself from the integration branch's tip (work:83d29059: no conflict, no reopen, merged in seven minutes;
  the checkout was 164 commits behind); it is on the integration branch and not released. Its Critique (work:ca36840c,
  summary `sha256:1871b32e1431`) found that the fix removes the place before the rename is tried: two processes installing at
  once could remove a whole Chrome. Every caller runs in the one Host process, so it does not show on the Host; it is not
  released, an Escaped defect of the Item line, and `webchrome-2` goes first. The Critique of both (work:a801bbae, summary
  `sha256:1305bbe9a4e9`) found the same kind of gap in the repair `webchrome-2` kept (a check, then a move and a delete, with
  nothing held between them). A place without its executable was never seen in use, so `webchrome-3` takes the repair out: the
  install deletes nothing but its own unpacked directory and says which place to remove. Whether to repair such a place by
  itself is left for a decision. Batch 7 is on the Host since 2026-12-08 06:12 (install `e0120605`, release check work:dca43fbe,
  install checks work:aa659d65): its update was the first to say that it waited on a draining Host, as `updwait-3` wrote. The
  canary's Worker step passed on the five web Accounts on each of the three releases of the night (95 of 95 since 2026-12-07);
  one run on `e0120605` is held on its citation check (work:db344019), and a held canary Work waits for the operator like any
  other, which is left for a decision. Counted for those decisions from the Host's records: of the 500 web attempts on record
  (2026-11-08 to 2026-12-08) 474 succeeded, 2 were cancelled and 24 failed: 17 wrote no output block, 2 on drift at the model
  selection (the day the second Site was added), 2 on the answer wait under its old 900 s clock, 1 on an attachment, 1 signed
  out at the start, 1 on a site error. None failed on a challenge, on a sign-out during the answer wait, on a refused paste,
  on a profile held by another Chrome or on a wait that did not end, the states the open questions of the package's Critique
  are about; the 252 attempts since 2026-12-07 03:36 (+07) all succeeded. A test of the web driver
  failed twice in a day on changes that touch none of it; its root cause is a condition read that waits 30 s for an element
  that has just gone, in the driver and not in the test (`webread-1`, first among the open Items). Read that morning from
  the Host's records (the report's most frequent failure class since 2026-12-05, `load`): since `sbx-6` every Work of the DNA
  repository that ran a code check is held or failed on it, eleven Works from 2026-12-02 on, each on the base as on the change.
  The checks' Sandbox hides the passwd home and shows the PATH entries only, so no path the verifiers row's `checkEnv` names
  reaches a check (the Rust and uv homes, the cargo target directory, the regress data); a Python of uv linked from
  `~/.local/bin` gets its `bin` without its `lib`, and a git installed under `~/.local` loses `libexec/git-core`. The Rust
  checks pass only because the hidden home is a writable throwaway: at every check rustup installs the pinned toolchain and
  cargo fetches and builds every crate anew (the check runs' own output says so). A probe run in the same Sandbox with the
  Host's own PATH shows what is there and what is not. It is an Escaped defect of `sbx-6` (`sha256:14dfc1bba337`); which paths of the
  home a check, and an Attempt, may read or write is left for a decision, and no Item is written before it. The Pass of
  07:00 carried `webread-1` and `clocks-2` by itself (work:409d8e64, work:9a3acfcc; five and twelve minutes). Their Critique
  (work:c675bbce, summary `sha256:9ca1738524c1`) found nothing that blocks a release: one reason text of the clocks table says
  the wrong thing, the new guard would flag a comment, and the new test of the driver has no case that reads true (`clocks-3`).
  It names two things left as they are: a condition on an element matched more than once now reads the first match where the
  read threw before (no shipped map has one), and `UiEngine.text`, read at the model and Power selection, still waits for an
  element that has gone. Batch 8 (`webread-1`, `clocks-2`, `clocks-3`) is on the Host since 2026-12-08 07:43 (install `5fa1f3f9`,
  release check work:6a5f3d5d, install checks work:1cd6db92; the upgrade rehearsal passed at `7176d3ae`). The canary's first
  run on it failed on one Account with `send outcome unknown` (work:3edc3cf6), the first on record: 60 s after the click the
  page showed an empty composer and no turn, and nothing was sent again. The Gemini map has no `attr` or `stableTextMs`
  condition, so the release did not read that page differently, and the next run passed on all five (since 2026-12-07 the
  Worker step passed 104 of 105 runs). Read from the report for the hours since batch 4 reached the Host (2026-12-08 00:11): 75
  Works, 71 of the 72 that ended accepted, 3 reopen rounds, 27 Items merged and four releases without an operator act; no failure
  of the classes `change:docs:` and `change:unit:`, eleven and seven in the three days before, when no Attempt ran the Preflight;
  and 6 Escaped defects in those 27 Items, each of an Item line this session wrote. The operator settled the
  morning's round the same day (Intent `b076cdfffa73`): the five web states and the two read-twice gaps wait until seen,
  `system update` keeps reading `UPGRADING` as progress, `analyze-1` stays (the operator removed it on 2026-12-09, with
  no analysis named for it), Chrome's `session closed` is the fifth exception
  of AGENTS.md's rule on English text, and a map's answer clocks take effect (`webclock-1`). Two answers met facts found
  after the question and are asked again: the canary's inconclusive check is held by ADR-0003 decision 8 for every Workflow,
  and a failure's screenshot is an immutable Artifact in a store that deletes nothing. For the checks' Sandbox the operator
  pointed to a note of the DNA session; a probe in the same Sandbox on this Host showed which of its paths must be writable,
  and `sbxenv-1` binds what `checkEnv` names, read-only unless the row names it writable. System carried
  both Items in minutes (work:3d536596, work:953c5bf7); their Critique (work:f73cd965, summary `sha256:f86a3dc4f8cb`) found
  that neither is ready: a loaded map always holds the driver's own `answerStableMs` (1500), so `webclock-1` moved every
  Account's `stable` clock from 3 s to 1.5 s, where its line said no shipped Site changes; and `sbxenv-1` guards the path as
  written while the Sandbox mounts real paths, keeps `checkWritable` out of the reuse key, and does not say what a bind
  grants. Two Escaped defects, neither released; `webclock-2` and `sbxenv-2` go first. A second Critique
  of the whole range (work:6b2055fb, summary `sha256:f62be21101bd`) found the clocks right and the Sandbox not yet: a
  revert to the release before cannot read a check run that carries `checkWritable` and then fails every check, the
  Host's install directory is not refused, and the guard and the bind resolve a link apart (`sbxenv-3`, an Escaped
  defect of `sbxenv-2`; `webclock-3` keeps a map's own settings in its value). A third Critique (work:2533b913, summary
  `sha256:f17d9fcc08db`) found those fixed and one thing weaker than the release before: an absolute `checkEnv` value
  that is not a path that exists, such as a path list, now refuses every check (`sbxenv-4`, an Escaped defect of
  `sbxenv-3`; `webclock-4` puts the clocks a map file sets into its hash). The upgrade rehearsal at `bff616f4` passed. A fourth
  (work:6be70139, summary `sha256:24ff242c8fe3`) found the re-resolve of `sbxenv-4` weaker than the release before: a
  value that appears after the pre-flight stops every later check. `sbxenv-5` (an Escaped defect of `sbxenv-4`) takes
  the re-resolve out: the checks bind what the pre-flight resolved, and no bind may lie in a writable path, so no check
  can retarget one. Four Critiques of one Sandbox change, each finding something the last Item line asked for, is the
  cost of writing the mechanism into the line; `sbxenv-5` removes code rather than adding a check. A fifth
  (work:89b36745, summary `sha256:f9ef4f3ce178`) found the path test of the new guards, and of the attempts' Sandbox
  since `sbxpre`, taking a child named `..x` as outside its parent (`sbxenv-6`). The refusals of rows the release before
  ran (a value in the Host state or the install directory, a bind inside a writable one) stay: each is a row that
  names what the Sandbox hides, refused before the checkout with the value named; the Host's live row has none of them
  (checked on 2026-12-08: no link, no nesting, nothing in the state or the install). A sixth
  (work:cfce1b5a, summary `sha256:16beb020b49d`) found that the shared path test of `sbxenv-6` widened the attempts'
  Sandbox: a link to exactly the home is bound read-write, which the release before hid (`sbxenv-7`, an Escaped defect
  of `sbxenv-6`). Nothing of the chain is released. The
  seventh (work:68cbb0df, summary `sha256:0beec003efcd`) found that fixed and the attempts' Sandbox equal to the release
  before but for `..x` children, now inside their parent as `sbxenv-6` meant; what is left comes only with
  `checkWritable`, which the Host's row does not set: a check can replace a toolchain directory that lies in a writable
  path (`sbxenv-8`). The severity fell with each round; after `sbxenv-8` the next Critique reads only its diff. The operator
  asked at 11:10 whether System hung: the Host answered at once and every Account was free; a Work of `sbxenv-8` stood
  `admitted, not running` because its `system work submit` was stopped between the admission and the start, which are two
  calls (`submitrun-1`). That admission took about 60 s once; the git calls and `system status` took 3 to 4 s after. Then the Host's commit lane
  stopped: from 11:18 no Work recorded an event, a cancel of an ended Work got no answer, and the Host slept at 0% CPU
  while its only child was the merge re-check of DNA's `het-1` (approved at 11:11). `lanefx-1` found what held it: an approved merge ran its checks inside the lane (DNA's work:90353f84, approved
  again at 11:19). The 60 s admission had the same cause: `sbxenv-8` was admitted at 11:11:22.987, 166 ms after the
  first approval's merge checks of work:90353f84 recorded their outcome.
  The operator had `system work submit` fixed by hand (it admits and starts in one call, `submitrun-1` done directly);
  the Schedule's same two-call submit is `submitrun-2`. The operator allowed a restart at 12:27, which freed the lane
  (`lanehold-1` makes the next hang name its section); after it, a publish the Host found absent at start waits for an
  explicit `work run`, as designed (DNA's `het-1`). The eighth Critique (work:616dbdd8, summary `sha256:87ffe46b94d0`)
  read `sbxenv-8` alone and found its code right: what is left is docs and tests (`sbxenv-9`). The Host's live row and
  PATH, run through the built `envBinds` and `confine` of 51892fac on 2026-12-08, bind every value and refuse nothing,
  as set today and with `CARGO_TARGET_DIR` and `UV_CACHE_DIR` in `checkWritable`.

## 4. Future, not current gates

- [ ] Research quality capabilities (source snapshots, citation consistency, claim-to-evidence checking) as separately
      selected verifiers, and source fetching with content identity (the Website Worker's layer 2). *Trigger: a Research
      Work whose accepted report the operator finds wrong because a source changed or a claim was not supported. Until
      then, V1's ratio policy (unconfirmed quotes are listed, not hidden) is the bar (2026-11-06).*
- [ ] Research on a large outside project's source at a tag (read the named files of a remote repository, such as
      Chromium's, without a full clone). *Seen once, 2026-12-09: chromeai-1 and chromeai-2 through a web Worker could not
      read Chromium 155's source, and the caller read it at chromium.googlesource.com. Trigger: a second Item that needs it.*
- [ ] Optional Skill, LSP, web-fetch or another Worker adapter only if a Work fails for want of one and the pinned DSH
      plugin can satisfy the System contract without duplicating the model loop.
- [ ] Select tests by the import graph of the changed files (Jest `--findRelatedTests`, Vitest `related`, Nx affected).
      *Trigger: the required checks exceed their time budget (Charter 12). Risk: the smoke tests boot the Host through
      `system` and load plugins dynamically, so an import graph misses dependencies.*
- [ ] A check-run planner inside the required-checks Verifier (`packages/verifiers/src/checks.ts` `verify` holds three
      strategies in one closure). *Trigger: `verifiers.test.ts` blocks a change, after dp-6 has taken its "flaky" rule.*
- [ ] Adaptive routing only on a measured need, such as quota exhaustion.
- [ ] A fixed set of reproducible failure scenarios to compare System versions. *Trigger: a change to a retry or
      recovery rule that needs a before/after comparison the Host's records cannot give.*
- [ ] A model review step in a separate optional Workflow. *Trigger: an Escaped defect that a review of the diff would
      have caught; the last ones sat on the release boundary, which RB addresses.*
- [ ] Website Worker: a repair turn in the same chat when the model leaves out an output block (about 6%; WW6m, not
      decided); a long-lived Chrome per Account; a second Site; `digest`. *Trigger: measurement asks for it.*
- [ ] The verifier's timeout and leftover-process handling on Ubuntu 26.04: a timed-out check reports exit 137, and three
      tests in `packages/verifiers/tests/verifiers.test.ts` fail there. CI is pinned to `ubuntu-24.04` until then.
      *Trigger: install-1, or an operator machine on 26.04.*
- [ ] Jev (TypeSafe AI) or another hosted decision model as a Classifier backend. *Trigger: the economy-model Classifier
      fails cls-2's gate; first confirm its data retention terms and verify the report's citations.*
