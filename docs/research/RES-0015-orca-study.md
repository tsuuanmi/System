---
id: RES-0015
type: research
status: active
summary: What System can port or learn from Orca (stablyai/orca, MIT) in four rounds - round 1 (2026-11-26, commit 196cf89, nine Research Works and five subagent studies), round 2 (2026-11-26, the day's own failures, six Works and seven studies), round 3 (2026-12-07, nothing to port) and round 4 (2026-12-10, commit b3008630, fourteen Works and an upgrade plan) - with the Items the operator settled from them and what was not taken.
related: [ADR-0003, ADR-0011, ADR-0015, RES-0022, RES-0034, RES-0035, RES-0047, ADR-0012, ADR-0013, ADR-0020, ADR-0028, ADR-0029, ADR-0039]
---

# What System can take from Orca

**Research as of 2026-12-10; evidence for a decision, not the decision.** One record of four rounds of the study of
Orca, ordered by subject. It replaces three records (RES-0016, RES-0046 and the first form of this one; the ledger
holds their last commit). Where a later round corrected an earlier statement, only the later form is kept and the round
is named. The operator's decisions are in [What the operator settled](#what-the-operator-settled); every other
candidate is open.

Orca is an Electron "agent IDE" that runs Claude Code, Codex and other agent CLIs, with coordinator/worker
orchestration, bots fed from Slack, Linear and GitHub, automations and multi-account quota. MIT, Copyright 2026
Lovecast Inc.; about 32,600 tracked TypeScript files at round 1. Code copied from it keeps the MIT notice and the
commit, as pstack's does (PLAN section 0).

## Sources

| Round | Date | Orca commit | System commit | How it was studied |
| --- | --- | --- | --- | --- |
| 1 | 2026-11-26 | `stablyai/orca@196cf89e5fc6fde04b6c5e007001fd1a1919d497` | `dev` `b0162e4` | nine Research Works, five read-only subagent studies, the operator's grilling |
| 2 | 2026-11-26 | `196cf89` | the stored Artifacts and records of that day | six Research Works, seven subagent studies, a scan of the stored Artifacts |
| 3 | 2026-12-07 | `f322e816` | records of 2026-11-26 to 2026-12-08 | four read-only lanes (branch `docs/orca-study-round-3`, commit `bb37627b`; pull request #970, closed) |
| 4 | 2026-12-10 | `stablyai/orca@b300863024c281fd0cdbb4738b270afd61195a9e` (948 commits after round 3, 5,299 after round 1) | `dev` `aa10b685`, live Host release `aa10b685` | fourteen Works, four Sonnet fact sheets of System, the operator's grilling |

Rounds 1 and 2 ran a repository-only variant of `workflows/research-source.yaml` (`web.search` dropped so that Codex
Accounts qualify; verifier `research.citation-check`, `citations-v3`) on a Task whose base is the Orca commit. Round 4
ran a Workflow file kept outside the repository (`orca-source`, spec `sha256:2091c006fd2f`: one `investigate` step
with `repo.read` and `tier.frontier` on a clone at the commit, then `research.citation-check` version 7 with
`citations-v5` on pinned `raw.githubusercontent.com` URLs), and two web questions. A citation check confirms that a
quote stands at its URL, not that the claim built on it is true (RES-0034 V-06). The study's questions to a Work in
rounds 1 and 2 are listed in the next section. Nothing in Orca was run in any round and no candidate was built or
tested; sizes are estimates. In round 1 the briefs described lim-1 and mcp-1 as open, from STATUS.md's checkboxes;
`system status` reads them as done, so every round-1 recommendation was checked against System's code at `b0162e4`
and what System already has is listed under [Orca and System](#what-orca-is-in-systems-terms).

## Evidence

A report marked *unverified* failed its citation check on bookkeeping only (a source cited but missing, or listed but
never cited) and is used as such. The Worker (Runtime/Account) of each Work is in its Work record.

| Round | Question | Work | Verdict | Report |
| --- | --- | --- | --- | --- |
| 1 | Orchestration (tasks, dispatches, gates, recovery) | `work:c7522776-844b-5645-940a-9fa0ed64db2a` | pass | `sha256:ee9f9fa425e850b4facfb524b02da225122f7520a035e4fb85ba595bc14de2d0` |
| 1 | Accounts and quota | `work:db35ed84-5be5-57e3-a167-b97869ab6c30` | pass | `sha256:94c48600da9f67378fcbb44487b5dce9387880865034b175097142a38a860cd2` |
| 1 | Engineering process | `work:3a672ce4-a44e-5446-b302-0f8465a2a316` | pass | `sha256:58d14726c9a8a60234eba32f794600ff43293447cde66538978eac96765a70da` |
| 1 | Worktrees to pull request | `work:32b85577-0c73-5934-b560-a02de317c306` | pass | `sha256:570784223f10b6bac16aeff187fc9c9036ee647b055f12e7580c7392495b4e61` |
| 1 | Bots and evaluation harnesses | `work:a0a91e22-fe2d-549b-af12-a66dab429693` | pass | `sha256:125a7143a508ee5ad9704ef9489f8118f05d348e48729cf5b463282f16d02e2b` |
| 1 | Launching and supervising agent CLIs | `work:a5202a84-2c9b-5215-ad9c-7c585f8469b6` | pass | `sha256:e8046c887b6b11e3297c83acfeead5b2f12cabc6962970fdaa8e7461ac17080a` |
| 1 | Durability, recovery, update | `work:6455a2e8-69a2-5f57-9f1d-c3af5cc88ba4` | pass | `sha256:29af2ffe4a4208af1b3dfccb88a37822f2809f1a1e6611db32bb422a87457d8d` |
| 1 | Automations, skills, plugins | `work:a5920959-4a14-5d7f-993a-b111ff62b9df` | fail (unverified) | `sha256:6344c312a1b9b64c31d43b666ca72a8fd1a9e6f80bef556290864ceb33257cff` |
| 1 | Remote hosts, credentials, authority | `work:afd8bdd1-b5c3-5402-8e96-933f1354602b` | fail (unverified) | `sha256:d084e5eef453f97cffa8da2c34a5ca149828f5ab3773acc6a6ee1f3ec8de3170` |
| 2 | Parallel workers and conflicts | `work:7fda0a3e-13cc-5c89-a0b5-69ef27fc3dcb` | pass | `sha256:59090cac12ed5704fe24cb736eebf38906e37bb553fc691122aa03524d019a1b` |
| 2 | Worker preamble and completion | `work:b96e99db-95d1-5d11-9527-0318f49000c3` | pass | `sha256:4c9aad8d452c5e73ab8872c3166863cd620a2334b1d13ef2d65a2e7c232e641e` |
| 2 | Evaluation harnesses | `work:3a32be7d-98ce-5d5c-8ad3-1568684e3a1c` | pass | `sha256:0fd7f427b7bbd0985450ab9b3cc330aced986aa62b59faa34375289b95a698ea` |
| 2 | Cost accounting | `work:4dff39db-e815-5eb4-94e4-962bb6d4cda8` | pass | `sha256:322d261ec497373d03657976ff6ad829e5a67c2d8d4ce37e6104a1399946a9a4` |
| 2 | Skill guides and agent instructions | `work:c836eda2-4aa2-5c0b-b822-16c71f73de8f` | pass | `sha256:12d0c05a0844b7aaabfac8b6c3f8abbe329fb7026b9c1031856432022a5e60a1` |
| 2 | Keeping docs current | `work:a5d7f83e-3484-5f38-9a12-8728ddaeef60` | fail (unverified) | `sha256:bb38aef644c534b09a8bfb7991fb3c478150ef8a0041d94b4d9402327fde5cc4` |
| 4 | Sessions and stored history | `work:d5e48756-210f-5971-9064-1df175aba45e` | pass, 36 of 36 | `sha256:d1118e0b85da` |
| 4 | Agent protocols (ACP, stream parsers) | `work:ae8d0813-485a-51eb-8977-febbaf4cbe47` | pass, 45 of 45 | `sha256:e9f71b437440` |
| 4 | Quota, usage and cost | `work:dc788bee-3787-5d92-9e32-26b58287f58d` | pass, 34 of 38 | `sha256:7e85373bfb7e` |
| 4 | Automations and schedules | `work:ef75d3ab-66b2-5b31-82ab-b90b1b917244` | pass, 48 of 48 | `sha256:0263f1e05abf` |
| 4 | Coordination and planning | `work:b9d51ba6-c4fd-555a-a568-fd2bebd2fdaf` | pass, 38 of 38 | `sha256:608eae7877a6` |
| 4 | Working environment and its doctor | `work:5156f831-42a7-5b39-999a-1767ab67999e` | pass, 55 of 56 | `sha256:abfd235fe34a` |
| 4 | Approvals given from afar | `work:9691b8ce-3ac0-5a77-b17e-101408be756f` | pass, 41 of 41 | `sha256:612d654aa606` |
| 4 | Orca's own process and tests | `work:6afaae0d-5447-5a02-884a-d54e77750017` | pass, 28 of 28 | `sha256:0cd6324f7418` |
| 4 | Skills, MCP and plugins | `work:c1624e29-f339-5f8f-a530-62e573d7e15b` | pass, 72 of 74 | `sha256:0712583b3713` |
| 4 | Crash, restart and update | `work:ff63e3eb-c418-5381-9805-86da79a21887` | **fail twice** (57 of 60; see [the citation check](#the-citation-check-and-the-failure-count)) | `sha256:c3eb27023fba`; the check's evidence `sha256:739dd73e2d42` |
| 4 | Research and analysis tools | `work:3855eb2d-01cc-500b-9e7c-a547de3293d2` | pass, 30 of 30 | `sha256:c4e9e5890390` |
| 4 | Releases of December (web) | `work:4549528c-d182-5501-9a0e-609a88c4ef59` | pass, 4 of 4 (thin) | `sha256:761b609e8668` |
| 4 | Another machine over SSH (added after the operator asked) | `work:555b82c0-39bf-537c-80ed-e4980e1ec752` | pass, 47 of 47 | `sha256:01b7114566ec` |
| 4 | What users report (web, two lanes) | `work:2c7b00ed-eb22-5355-bc42-cabd2d9d5b65` | pass, 34 of 36 | `sha256:bbf7cce5ba45` |

Subagent studies (no citation check, file and line references only), stored as Artifacts. Round 1: CLI and MCP
surface `sha256:139aaf9dae8f20e693cbab9a5503a964fe2d45db02718258c81d5f8fb0dd4d77`; conversations and memory
`sha256:47d3f2ddef4b3591aafeb7eaf31d5fed5e77c5e0e487d24120c66e539c364001`; attention and mobile
`sha256:b7ec53ac5bd71b5ad84f83de2a705065f8c97db0f73ab9412d0003dc1dda206b`; git history
`sha256:5c23113046fb9c3ee6faa1bf30ff6754f51a74fb38911c07a18709a32d8efad6`; docs and design review
`sha256:199a9f1e3f409fa1e6d620c5dd4687e59405340c95910386145a75973365fe84` (unverified). Round 1, after the grilling:
Antigravity CLI facts `sha256:9038baf7f7ecd52be42e0a48961918c1a12e96d6c7b77779d08f4f869dade15f`; the DSH plugin
[V1ki/dsh-plugin-subscriptions](https://github.com/V1ki/dsh-plugin-subscriptions) at `407256c`
`sha256:13e392f5ead1d4daa29dd81959a76a08ba0db7b83d7974dbfb107b9ab80283f9`; an audit of System's Work lifecycle against
Orca's mechanisms `sha256:da5af11f1b928f8bbbbc0b913757558c53d51e69a975a2472de369f362b72479` (all unverified).
Round 2: why Codex and agy end without their output
`sha256:e3a1a28d50477689984443d0e95e9cfdfcefc1dd4955b972d18b76e01c0753aa`; conflict and docs-impact hot spots in
System's records `sha256:636d5896c4fa8afa125a72019ac67147b37069ffb29a4b90d14b65c808b77c13`; the fix loop after a failed
check `sha256:7c45d7542dc80e8a54275698fa2322a1e86c66ee1a40f81d7471e82f4b352904`; secret redaction
`sha256:45adcda6fb8d4166e5ba818f518dea916614e5f1613898a74510cd5dc0e983d2`; a ratchet design
`sha256:6723173aa87872c43ba1ed96aade9d88ac8d597ce0c2dd32756444da62cfc7e7`; worker environments
`sha256:890d0b1bf0136bf1286d72d6e15f88b7a4043dbdc60d875198c9a7e4e368e981`; decision prompts for the operator
`sha256:db4125fcc908babfee59aa158f6908d1393d967fc2628de3e112ff903d690676`. Round 4 has four such studies, one per
System side of a lane. The caller session spot-checked the files behind the main round-1 candidates
(`claude-limit-line.ts`, `plugin-content-hash.ts`, `ephemeral-vm-recipe-env.ts`, `ratchet-baseline.mjs`,
`worker-approval-access.ts`, `operation_unknown`) and, in round 2, the claims behind the settled Items.

## What Orca is in System's terms

- **No agent loop of its own.** A bot is Claude Code or Codex with a preamble and the `orca` CLI as its tools. Same
  stance as System.
- **No verification bound to an artifact.** "Tested pull request" means the worker's own tests and CI read by
  `gh pr view`; a completed task is a worker's free-text report. System's Verifier bound to an Artifact ID and its
  merge queue are stronger; nothing to take there. What no tool in Orca's users' reports solves is knowing the result
  is right, which is where System differs: a verdict on an exact Artifact, one writer per Item, a human approval.
- **No agent sandbox.** Remote means another machine, VM, WSL distro or paired host; the agent runs as that user and
  can reach the Secret Service over D-Bus (unverified). System's deferred bubblewrap design is original work.
- **Mutable handoff.** Conversation context moves as text at a per-chat temporary path; Orca's "artifact" is a
  mutable, expiring shared document. The opposite of ADR-0003.
- **Strong on control-channel identity and uncertainty.** Request receipts that answer `operation_unknown` after a
  restart instead of re-running, explicit `start_unknown`/`stop_unknown` worker states, generation fencing of late
  results, caller identity taken from the transport. Its auto-scheduler is retired (`coordinator-start` refuses),
  which supports ADR-0012.
- **Process for a large agent-built codebase.** About 300 commits a day over 8 sampled days, 27% with agent trailers,
  0.6% reverts, most within two days; a cached changed-paths gate and about 40 ratchets whose baselines only shrink
  (max-lines baseline 347 to 8 lines in three months). Round 4: of 41 reverted pull requests in 14 days, 37 had
  tests; the median from merge to revert is 4.8 hours; it removed 93% of its test files on 2026-11-21 and the count
  grew back; it fixed stale price tables four times in two weeks; its design reviews (`docs/*-review.md`) open with
  the verdict, name the reviewed head commit, grade findings P0 to P2 and list what was not verified; its AGENTS.md is
  about 60 lines of rules plus "read before changing X" pointers (one purge, `16cd1e0c757`, 2026-10-07, deleted 64
  reference pages), the same shape as System's. 25 of 52 backticked repository paths under its `docs/` no longer
  resolve; its plugin JSON Schemas are generated from Zod with versioned names and `$id`, with no CI check against a
  fresh generation.
- **Agents and quota.** It does not use ACP for Claude Code or Codex; each of its ACP agents needs its own dialect,
  and it uses ACP for Antigravity only. It removed its `agy -p /usage` reader on 2026-11-26 ("agy supports outside
  clients only through ACP, and headless agy runs have been reported to get Google accounts flagged"); it came back on
  2026-12-01 off by default behind a risk notice, after "the Antigravity team asked outside tools not to check usage".
  It reverted "keep chats alive through a restart" three times since 2026-11-26 and declines live handover on Linux.
  Telegram, Slack and Discord approvals record a connector key, not a person; only the paired phone authenticates, and
  it authenticates a device. Its December releases go toward account switching on a usage limit, phone pairing and
  chat connectors; System routes by Headroom before the limit and takes an Approval through `system mcp`.
- **Its users** (round 4, web lanes) report lost or stuck sessions after crashes and updates, false "done" states,
  merge pain from overlapping ownership, and quota burned several times faster by parallel agents.
- **Another machine over SSH.** Orca installs a long-lived server there (`orcad`, versioned directories, update and
  rollback, a legacy relay still bridged) and keeps the repository, worktrees, terminals and agents there, the laptop
  keeping the UI over a tunnel; most of it exists because a terminal must outlive the client. It copies no sign-in
  (git and the agent CLIs are signed in by hand there), runs the agent in no Sandbox, trusts an unknown host key on
  first contact and checks no digest on files that come back. One rule is System's own, at a new boundary: over the
  system `ssh`, a command whose channel close was not confirmed is an unconfirmed end, because the local `ssh` exiting
  "cannot prove remote command termination". [RES-0047](RES-0047-javis-os-study.md) records a user whose Claude plan
  account was locked after running unattended on a VPS (one report, cause not stated).

**Already in System (round 1, not proposed)**, as read at `b0162e4`:

| Orca mechanism | System today |
| --- | --- |
| Refuse a reused request ID with different arguments | `packages/work/src/host.ts` refuses a `commandId` used with different arguments |
| Codex quota from `codex app-server` `account/rateLimits/read`, windows told by length | `packages/agents/src/quota.ts`, gated on verified Codex versions |
| An Account whose quota is unreadable is a last resort | `rankByHeadroom` in `packages/work/src/headroom.ts` |
| Output Artifact, step transition and notification in one record append | `observeWorker` in `packages/work/src/controller.ts` |
| Claude "You've hit your … limit · resets …" parsing | lim-1, done |
| Reconnect of `system mcp` after a Host restart | mcp-1, done |
| Environment doctor with remediation | `packages/app/src/doctor.ts` |
| A release current only after its install check | `packages/install/src/pending-install-check.ts` (upd-1) |
| Worker environment from an allow-list, throwaway HOME | `baseEnv` in `packages/agents/src/runtimes.ts` |
| Wilson interval for evaluation reports | `packages/classifier/src/eval.ts` |

`scripts/docs.py` already covers broken links, reachability and typed edges, so a docs rule on those is not proposed.

## What System took, by subject

Item state lives in [.system/items/](../../.system/items/) and PLAN.md. The round that found each is in brackets.

- **Antigravity as a Worker and quota.** ag-1, q-1, ag-2, ag-3, qw-1 [1]; agyhome-1 [2]; agyusage-1 [4]. q-1 gates on
  the shape of Codex's quota answer and not on a CLI version string (the lesson from the plugin below). GLOSSARY
  gained Quota wait and Idle, and Provider now names who holds an Account's quota.
- **A Work's lifecycle.** pid-1 (record pid, process group and start time at spawn; a pid whose start time differs is
  exited; round-1 candidate 2) , idle-1, st-1 [1]. System lacked a recorded quota wait (it lived only in `live`), an
  Idle signal and process identity beyond the pid.
- **What a Worker is given and returns.** redact-1, ctx-1, finish-1, reopen-1 [2]. See the findings below.
- **Hot spots in the docs.** runbook-1 [2].
- **The citation check and the failure count.** citetext-1 [4; Escaped defect `sha256:0686eca830d8` on citev5-1],
  failcount-1 [3, 4], reportcause-1 [4].
- **Crash, update and revert.** revertstore-1, apprkill-1 [4].

Round-2 findings that became Items (checked against System's code by the caller session):

- **Logs are stored unredacted (redact-1).** An attempt's log is stored as an immutable Artifact after bounding only
  (`packages/agents/src/lifecycle.ts`), while a Claude Code Worker holds its OAuth token in its environment; a tool
  that prints the environment would put the token in a permanent Artifact. A scan of the 4,394 stored Artifacts and
  the Host's store found no token-like string. Orca applies one redactor (`src/shared/observability/redactor.ts`) to
  traces, bundles, crash reports and agent-protocol logs.
- **The Antigravity home is the attempt's HOME (agyhome-1).** Account a1's home held 665 MB of a pnpm store under
  `.local/share` after a day of attempts: state persists across attempts and Works, unlike Claude Code and Codex.
- **A Worker is not told its context Artifacts' IDs (ctx-1).** The plan-items comparison of the DNA Batch was not a
  model failure as first read: Codex asked for the Intent's ID, found none in `in/context/context-1.json`, wrote
  nothing and said "Blocked"; Gemini Carbon wrote an invented hash; Claude Opus wrote the right one. A comparison of
  Runtimes for planning waits until the Task carries the ID.
- **Workers end without a structured result (finish-1).** The installed CLIs accept a final-result schema
  (`codex exec --output-schema` and `-o`, `agy --json-schema`) and an effort flag; System passes none. Orca drives both
  interactively and treats only the agent protocol's `end_turn` as success, so it offers the idea, not code.
- **A reopened step sees one line (reopen-1).** The reopened implement step receives the verdict, whose reason is one
  bounded line; the check-run Artifacts with the command and output tails are not in its inputs. Of 13 reopened Works
  since 2026-11-20, those that succeeded at once had a reason naming the failing test. Orca's fix loop is a prompt
  contract (two attempts, then the owner), with no log passed either.
- **The runbook is a hot spot (runbook-1).** Since 2026-11-10: 14 merge conflicts (host/src/operations.ts 4, host
  README 3, STATUS.md 2, eight of the 14 in prose files) and 7 docs-impact failures (workflow-composition.md 4,
  runbook.md 3). Since 2026-11-01 the most-changed files by distinct Items are PLAN.md 85, STATUS.md 43, runbook.md 24.
  Orca keeps per-topic reference pages and small files (a shrink-only max-lines baseline).

### System's records read first (round 4)

`system work report --since 2026-12-01`: 1,061 Works, Verified Success Rate 0.90, recurring failure rate 0.83 (132 of
159), Escaped Defect Rate 0.119 (36 of 303 merged Items), unassisted rate 0.76, 145 operator acts (54 Intents, 36
releases, 55 touches), cost known for 397 of 956 accepted Works ($196.05, Claude Code only).

- **`load` 49 is 24 events**, still counted twice (a hold on an inconclusive verdict; Item failcount-1). 16 of the 24
  are the check Sandbox hiding a toolchain or a cache (sbx-6 and what followed it), 2 a red `dev`, 2 a crash in a
  smoke test, 4 unexplained. Since 2026-12-09 the class is at 6 of 230 Works.
- **Escaped defects**, 39 Items since 2026-12-01: 13 a wrong or under-specified Item line, 12 no test of the
  behaviour, 7 a test only in a later tier, 4 environment, 3 other; 10 were found by a Critique.
- **Usage**: every Claude Code attempt has a cost; Codex and Antigravity attempts have tokens and no cost (`partial`,
  125 attempts); web attempts have none (571).
- **The stable gate** ([stability.md](../requirements/stability.md)) has no box checked; S3 asks for a crash that loses
  nothing and for one update and one rollback exercised.

### The citation check and the failure count

**The citation check fails a true quote in a source file (round 4, citetext-1).** The crash-and-update Work failed
twice on source `s8`, a C file served as `text/plain`. The quote stands at line 251 of that file at the pinned commit;
the check's own evidence (`sha256:739dd73e2d42`) holds the page's hash, `wordRatio` 0 and an empty passage. `normalize`
in `packages/verifiers/src/citations.ts` removes `<[^>]+>` from every page whatever its content type, so in a source
file everything between a `<` and the next `>` is dropped: the 12,763 characters of that file become 6,879, without
the quote (reproduced by the caller with the same two expressions). Under `citations-v5` a readable page with none of
the quote's words is a **fail**, so the Work was reopened once ($13.17, then $1.62) and ended failed. The seven
unconfirmed quotes of the three other lanes that passed are in TypeScript files and are probably the same cause (not
checked one by one).

**`load` 30 was 15 verdicts (round 3)**, each counted again by the hold that follows it; 12 of the 15 were the check
Sandbox hiding a toolchain under the home, 3 a red `dev`. That is Item failcount-1, and the GLOSSARY entry for
Outside failure says what the cause `load` is.

Other observations of round 4: a question about a repository, answered with citations, has no bundled Workflow since
`research-source` was retired (2026-12-07); `critique` returns findings, not an answer, and all four rounds needed
one. Three lanes ran on Codex and Antigravity and report no cost, so the study's cost is known for ten of thirteen
Works ($32.28). One web attempt wrote no output block and was retried on another Account by the Workflow. `work_report`
through `system mcp` is larger than the calling session accepts in one result.

## What the operator settled

**2026-11-26, round 1.** Intent `sha256:2cb5277823f2c14955ec1a1c94e0bb7b0cef24cedd57c6a1206f88368bc95345`
(Antigravity Workers, and what System learns from Orca to run many Accounts and a Work's lifecycle). Round-1
candidates 1, 2 and 7 were settled as Items, the rest not.

- **Antigravity.** `agy` 1.4.6 has headless `-p` with `stream-json`, `--mode`, `--sandbox` and `--model`, but not the
  per-home flags Orca passes (`--gemini-dir`, `--app-data-dir`); its quota answer (`/usage`: buckets with
  `remaining_fraction` and `reset_time`, 5h and weekly) fits Headroom. Hence a spike first.
- **Quota reading.** The plugin reads private provider HTTP endpoints with the stored OAuth token, imitates the CLIs'
  user agents and writes rotated tokens back; its Antigravity reader is off by default for terms-of-service reasons.
  Not taken; q-1 gates on the answer's shape.

**2026-11-26, round 2.** Intent `sha256:f3003547e10c7e96ec63c75137f5836d337e7e206d4a42028c33cc8bc811a812`: redact-1,
agyhome-1, ctx-1, finish-1, reopen-1 and runbook-1.

**2026-12-10, round 4.** In a grilling session over this record and [RES-0047](RES-0047-javis-os-study.md); Intent
`c411581e02a8` (`sha256:c411581e02a8a3c9ff6c9279e37d439fe58eec4c965dedb2960c973f7eb898ac`).

| Settled | Carried by |
| --- | --- |
| Nothing is ported from Orca; new capabilities stay in the candidates below with their triggers | no Item |
| The citation check removes tags only from an HTML page | citetext-1; Escaped defect `sha256:0686eca830d8` on citev5-1 |
| The upgrade rehearsal shows what a revert does to the store | revertstore-1 |
| An Approval and the pinned criteria survive a killed Host | apprkill-1 |
| The tool probe before a verify is deferred until `load` is counted once and read by cause for a week | failcount-1, reportcause-1 |
| An Approval names its Hold: a requirement for ADR-0039's Items when they open | no Item |
| Antigravity: no quota read, `agy -p` attempts stay, no ACP adapter | agyusage-1 |
| The repository-source Workflow stays outside the bundle; red-first stays a prompt; the timer stays `Persistent=false`; one stall tier | no Item |
| Pull request #970 is closed and its results are carried here | this record; failcount-1 |
| A step on another Machine: the decisions and that no Item opens before the stable release | [ADR-0040](../decisions/ADR-0040-a-step-may-run-on-another-machine-over-ssh.md), proposed |

Measured before the Items were written, on release `6c11d27f` in a scratch home: a Host that finds one Work record it
cannot parse exits with code 1 and names the record; `system doctor --json` says the Host is not answering and the
required row `work` is not mounted; the record stays in the store. A revert to a release that cannot read the store
is therefore refused by the Host not starting, which `system update --to` answers by switching back.

What System has on a step on another Machine (the evidence behind ADR-0040): no decision before it (ADR-0007 is one
Host per machine; ADR-0001 defers a distributed control plane; the stable scope would read it as a new integration
and a change of authority). Two seams exist, `WorkerPort` (a whole attempt; the `web` Runtime uses it) and `Spawner`
(one process; Workers and checks share it). Everything else is local: the worktree is added from a local repository
path, a process is known by its pid and `/proc` start time, the Sandbox command is built from local paths and hides
`~/.ssh`, credentials are local files or environment, the result is read from a local directory; `command: ssh host
claude` in an Account row would not work. The one purpose on record is load: on 2026-11-20 the shared machine stood at
a load average of about 274 on 256 cores and checks timed out (ADR-0014).

## Candidates that are not Items

Round 1 verdicts: **PORT** copies or adapts code with attribution; **LEARN** takes the idea only. Candidates 1, 2 and
7 are Items (above).

| # | Candidate | Verdict | Orca source | Gap in System | Trigger |
| --- | --- | --- | --- | --- | --- |
| 3 | Ratchet with a checked-in baseline that may only shrink, for one debt measure, as a check in `.system/checks.yaml`; round 2: `as unknown as` casts in packages/*/src (8 today), not a size budget, so compatible with ADR-0015 | PORT | `config/scripts/static-analysis/ratchet-baseline/ratchet-baseline.mjs` | growth is a trend (ADR-0015) but nothing stops one change from adding debt | none recorded |
| 4 | `nextSteps` in a Host error's data, printed as `Next step:` lines by the CLI and returned through MCP | PORT idea | `cli-error.ts` | refusals carry prose only | none recorded |
| 5 | Content hash of a Workflow directory (sorted path and bytes, symlinks refused, size caps) recorded at admission beside `fileHash` | PORT | `src/main/plugins/artifacts/plugin-content-hash.ts` (unverified) | the directory as read has no single ID | none recorded |
| 6 | CLI flag floors: a per-Runtime table of flag to first CLI version; `--version` unknown still launches, too old is an Outside failure | LEARN | `agent-cli-model-requirements.json`, `claude-cli-flag-support.ts` | only quota reading is version-gated | none recorded |
| 8 | A suspended machine is not a stalled attempt: subtract suspend time from quiet seconds | LEARN | `src/main/hang-watchdog` | `live.quietSeconds` counts wall time | none recorded |
| 9 | Missed-run grace for the scheduled session: a run that starts too late records "missed" | LEARN | `runScheduledOccurrence` (unverified) | systemd timers decide; nothing is recorded when skipped. Round 4: Orca runs the latest missed slot once within a grace period; the timer has `Persistent=false`, tested as such; no missed Pass is on record, so this is a choice, not a defect (settled: stays) | a missed Pass on record |
| 10 | Worker cost from transcripts: Codex cumulative `total_token_usage` as per-turn deltas; Claude usage deduplicated by message ID (Orca's own Claude sum does not dedupe) | PORT (Codex), LEARN | `session-scanner-codex-parser.ts` | compare with what the Runtime summaries count (tool-1) | none recorded |
| 11 | Report-only `docs.py` rule that a backticked path that looks like a repository file exists at the checked commit | PORT idea | Orca's `docs/` (unverified) | none | none recorded |
| 12 | Plugin JSON Schemas generated from one source, with a check against a fresh generation | LEARN | Orca's Zod schemas | matches cls-1's "one source of truth" rule; the lesson is the missing check | none recorded |
| 13 | A review Artifact opens with the verdict, names the reviewed head commit, grades findings and lists what was not verified | LEARN | Orca's design reviews | none | none recorded |
| 14 | Split or narrow docs/architecture/workflow-composition.md | hot spots | 4 docs-impact failures | | none recorded |
| 15 | Split packages/host/src/operations.ts, then packages/app/src/cli.ts | hot spots | 4 conflicts on operations.ts | | none recorded |
| 16 | A docs-impact preflight command for Workers, from the same resolver as the `docs` check | docsync (unverified) | structured missing-doc paths | | none recorded |
| 17 | Every attempt records a usage outcome (known, partial, unavailable with a reason); port Orca's Claude and Codex usage parsers | cost | 11 of 41 Works had unknown cost | | none recorded |
| 18 | A Role × Runtime × Model report from Work records with Wilson intervals; infra failures and conflicts outside the denominator | evals | | | none recorded |
| 19 | A held Work states the question, options and the command per option; no agent may answer it (ADR-0011) | asks | | | none recorded |
| 20 | A check run records the Node version and path it used; a missing `checkEnv` path fails fast (no per-run cargo directory: no failure recorded, and it would discard the cache) | worker environments | | | none recorded |
| 21 | Declared write paths per Task, overlap shown before dispatch, `merge-tree` preview in the queue; larger | conflicts | | | none recorded |

Round 4, Stage 2, measure before any mechanism:

- **Red-first stays a prompt.** Orca's process lane proposes a mechanical check (the changed tests fail without the
  source change). System had one and deleted it, and PLAN.md twice records "no mechanism" after counting (none of 8
  attempts skipped red under the prompt of redfirst-1). Orca's own record does not support a mechanism either (37 of
  41 reverted pull requests had tests). Count again as PLAN.md says; the larger cause of Escaped defects is the Item
  line (13 of 39), which ADR-0029 carries.
- **Hours from merge to detection** for each Escaped defect, from records System holds (Orca's median is 4.8 hours;
  System reports the rate and not the delay).
- **Failures of class `unknown`** per Runtime. System reads the CLI's own status first (`api_error_status` 429 and
  401) and the vendor's words only at one boundary (`vendor-text.ts`); Orca reads each CLI's stop reason. The count
  says whether a typed stop reason is worth reading.
- **Stage 1 rows not taken up**: before the first check of a verify, run each tool a check's command starts inside the
  same Sandbox (`--version`), so that a `load` verdict names the tool (Orca runs `--version` on git and gh; its doctor
  only looks on `PATH`); `check-run.ts` runs only pnpm and tests that `*_HOME` paths exist. Deferred as settled above.
  An Approval names the Hold it was shown (`approval.decide` takes the step and subject the client displayed and is
  refused when the Work awaits something else; Orca fences an approval by item revision; `decide` takes the Work's
  `awaiting` step at the moment of the call, `packages/work/src/approval.ts`); a requirement for ADR-0039.

Round 4, Stage 3, after the stable release, each with its trigger:

| Candidate | From | Trigger |
| --- | --- | --- |
| A dated price table as an Artifact, so a Codex or Antigravity attempt has a cost estimate that names its table; an unpriced model is unknown, never 0 (round 3 declined a Codex price table: about 5% of attempts had partial cost) | quota lane | the operator wants cost per verified Work compared across Providers; today 125 attempts are `partial` |
| Search across stored attempt logs by text (a scan first, an index only if the scan is slow), results named by Artifact ID | sessions lane | a third diagnosis that reads Works one by one; rounds 3 and 4 both classified `load` that way |
| Per citation: the final URL after redirects and the extraction method; a PDF or document source turned to text by a named converter | research lane | PLAN.md's research-quality trigger, or a Research Work whose PDF source cannot be read |
| Resolved tool paths and versions in the check environment digest (ADR-0028) | environment lane | a verify-again that missed a changed toolchain |
| Antigravity through `agy acp` (ADR-0020 rejected ACP for the three CLIs on token counts) | protocols lane | none recorded (settled: not taken) |
| A skill set pinned and hashed per attempt | capabilities lane | a Work fails for want of a skill (PLAN.md, Future) |
| The citation fetch connects to the address it checked (DNS rebinding) | research lane | already a known limit in the verifiers' README |

Round 3 kept, each with its reason not to take it then: re-pinning a Task whose base moved (no data tied `conflict`
to base age); a scan of test sources for sleeps (it would flag the condition wait and miss the recorded races);
running the whole `unit` set beside the selection (no Escaped defect was a selection miss); naming the Work that
turned the base red (3 events in 12 days). Round 4 candidates 2 and 3 of Stage 1 became revertstore-1 and apprkill-1;
a bundled Workflow for a question about a repository's source stays outside the bundle (settled).

## Not to take

- **An agent that approves.** With `coordinatorApprovalsEnabled`, a coordinator agent may allow a worker's approval
  request; only prompts marked person-only are protected (`worker-approval-access.ts`); decision gates resolve by run
  access, not by a person. This contradicts "only a human approves"
  ([ADR-0011](../decisions/ADR-0011-human-caller-needs-a-terminal.md)). Round 4: the gates are answered by whoever
  coordinates the run.
- **Approval by channel.** Slack answers are authorized by the connector link, not the person; Telegram and Discord
  record a connector key; phone answers are a second approval channel.
- **Completion by report, failure counts against the task.** A worker's `worker_done` text settles a task, a lost
  worker counts towards a circuit breaker, and a worker's report releases dependents. System keeps verdicts on
  Artifacts and infrastructure loss as an Outside failure.
- **A coordinator or a model scheduler.** Orca's coordinator entry points are retired. System's plan Workflow, pinned
  Item graph and human commit are stricter (ADR-0012).
- **Resuming a Worker's session, a session journal, idle compaction, in-session nudges.** They keep an agent loop
  alive; System re-runs a step from its Artifacts (ADR-0020 decision 8, measured in
  [RES-0022](RES-0022-dsh-plugins-cli-driving-and-the-scheduled-session.md)).
- **ACP or an agent server for Claude Code and Codex.**
- **Model-written memory, mutable handoff paths, Orca Cloud relay, webhooks, marketplace and kill list, Electron
  hang watchdog, renderer validation.** Each conflicts with deterministic replay, ADR-0003 or the single Host, or
  serves a desktop product.
- **Tests as the exception, and cutting tests to speed up.** Orca commits a test only for costly regressions.
  System's Charter 12 keeps "every behaviour change comes with a test that failed first"; Orca's criteria for a
  *good* test (real code, hard-coded expectations, fails when reverted, no mock-call asserts) are already System's
  practice.
- **Login-shell `PATH`, shared dependency directories, a plugin marketplace, the desktop updater.** Desktop concerns,
  or the cause of `load` and not its cure.
- **Reading provider quota over private HTTP with a stored token** (see the settled plugin finding).

## Not verified

- Every report marked *unverified* above, and the four round-4 fact sheets' file and line references beyond the rows
  named here. The reports whose citation check failed were used for their bookkeeping-only failures; of the crash
  lane's, `s8` was confirmed by hand and the two other unconfirmed quotes were not.
- The releases lane rests on four sources.
- The Stage 1 rows on the store and the Approval rest on fact sheets (Sonnet, not read again by the caller except
  where an Item anchors a line). The rehearsal asserts nothing about the store after the revert; its updates do store
  Works (the release check under the old release, the `afterInstall` check under the new one). What a Host does with
  a record that fails its schema was measured by hand (above); what `system update --to` does after that refusal was
  read in its tests, not run. No smoke test approves a held Work and then restarts the Host; in process,
  `packages/work/tests/host.test.ts` (resumeok-1) covers an Approval followed by the next Host and asserts the status
  and the effect, not the pinned criteria.
- The lane's own sketch for a step on another machine (no server there; one batch `ssh` per step with a pinned host
  key; the pinned commit as a `git bundle` and the result as a bundle and a tar the Host hashes; bubblewrap there with
  a throwaway home) was not checked against the code; ADR-0040 states what the operator settled.
- Statements about System's code are as each round recorded them, on their date; none was re-checked.
- Nothing in Orca was run.
