---
id: RES-0030
type: research
status: active
date: 2026-12-03
summary: Activity-filtered project discovery from Orchestration Atlas, with signals and maintenance risk.
related: [RES-0025, RES-0026, RES-0027, RES-0028, RES-0029]
---

# Actively maintained orchestration projects: Orchestration Atlas screening

**Read on 2026-12-03; the Atlas data is its snapshot of 2026-12-01.** The upstream
[Orchestration Atlas](https://github.com/erson/orchestration-atlas) is a discovery
and *maintenance-signal* dataset, not an independent security or quality audit.
Use [interactive explorer](https://erson.github.io/orchestration-atlas/),
[metrics.json](https://github.com/erson/orchestration-atlas/blob/main/data/metrics.json),
[projects.csv](https://github.com/erson/orchestration-atlas/blob/main/data/projects.csv)
and [methodology](https://github.com/erson/orchestration-atlas#methodology).

The Atlas snapshot inspected was generated 2026-12-01T22:55:25 UTC;
individual repos were fetched on staggered dates over up to a week.
The README reports 645 projects tracked, 638 available, 448 active within
30 days, 69 recent within 90 days, and 113 slow. Atlas distinguishes
**last commit on default branch** from GitHub `pushed_at` (which also
changes when a different branch is pushed). Some repos, including Beads,
are not in Atlas even when independently active: absence is *not* evidence
of inactivity.

## Selection protocol (apply again for any actual dependency)

**Discovery screen:** active within 30 days, meaningful 90-day commits,
recent release cadence, multiple non-bot contributors, source available,
clear role relevant to System. Favor verified usefulness, not sheer count.
Consider maintainer concentration (`top_author_share`) and response to
human issues; a popular one-maintainer project is a different risk than
a widely maintained library. Exclude archived and sunset as production
dependencies. A valid low-churn stable tool should not be dismissed solely
for infrequent commits, but fast-changing agent runtime dependencies need
prompt security/compatibility patches.

**Source verification:** inspect commit history, tags, changelog, tests,
open/closed issues, releases, dependency pins, actual license file, API
stability and reported incidents before selection. Atlas features are
keyword hits in README/topics/description, not source code checks. All
project metrics below are *Atlas snapshots*, not live values.

## Shortlist from the metric sample

| GitHub repository | Commits/90d | Human contributors (historical) | Top author share | Focus for System |
|---|---:|---:|---:|---|
| [Orca](https://github.com/stablyai/orca) | 16,737 | 464 | 38% | External sessions and workspace UX |
| [Orchestrator.inc](https://github.com/OrchestratorInc/agent-orchestrator) | 2,303 | 136 | 11% | CI/reviewer-to-owner feedback |
| [Gas City](https://github.com/gastownhall/gascity) | 2,230 | 193 | 65% | Control nodes, formula compiler |
| [Zeroshot](https://github.com/the-open-engine/zeroshot) | 468 | 22 | 37% | Typed graph and independent verification |
| [Sortie](https://github.com/sortie-ai/sortie) | 1,891 | 9 | 81% | Durable issue/retry/reconciliation |
| [Paseo](https://github.com/getpaseo/paseo) | 1,664 | 238 | 91% | External session SDK; maintainer concentration |
| [OpenHands](https://github.com/OpenHands/OpenHands) | 1,166 | 456 | 10% | Execution backend and evaluated runtimes |
| [Paradev](https://github.com/ParadevAI/Paradev) | 2,019 | 141 | 49% | Worktree and review UI |
| [Emdash](https://github.com/generalaction/emdash) | 894 | 133 | 27% | Remote agent UX |
| [Jean](https://github.com/coollabsio/jean) | 913 | 58 | 91% | Headless web UI; concentrated upkeep |
| [Agent Substrate](https://github.com/agent-substrate/substrate) | 1,049 | 128 | 11% | True child-process sandboxing, egress/identity |
| [Paperclip](https://github.com/paperclipai/paperclip) | 4,696 | 243 | 70% | Intent/issue hierarchy, task policy, budgets, provenance |
| [LoopForge](https://github.com/Tencent/LoopForge) | 531 | 15 | 41% | Typed delivery LOOPs, scripts, human gates |
| [T3 Code](https://github.com/pingdotgg/t3code) | 11,903 | 474 | 45% | Multi-provider sessions/remote UI |
| [herdr](https://github.com/herdrdev/herdr) | 410 | 87 | 72% | Terminal detach/reconnect, supervision |
| [Ruflo](https://github.com/ruvnet/ruflo) | 3,273 | 87 | 91% | Swarm MCP/hooks, candidate UX ideas only |

Counts are from the Atlas data file dated above, not independently
validated against commit metadata or normalized by repo age. In particular,
large monorepos, generated commits and rapid release automation may
inflate activity. Validate *subsystem-specific* activity and maintenance
before introducing any production dependency.

## Activity is a gate, not the objective

Suggested qualitative ranking for **System research**, not an absolute tool
ranking:

| Tier | Projects | Specific reason |
|---|---|---|
| Deep | Zeroshot, Gas City, Beads (independently checked), Paperclip, Sortie, Orchestrator.inc | Verification graph, ready/claim/Intent model, workflow policy and CI feedback |
| Targeted | Agent Substrate, LoopForge, OpenHands | Explicit sandbox + delivery policy mechanics; may exceed single-host needs |
| Optional/runtime | Orca, Paseo, Jean, Emdash, Paradev, T3 Code, herdr | Good alternatives for execution/UI only when current CLI is deficient |
| Discovery | Ruflo, Orkas, other broad swarms | Large feature surface; verify contract relevance before copying |
| Avoid as critical dependency | Vibe Kanban (sunsetting), AgentAPI (archived/deprecated), archived tools | Maintenance or replacement uncertainty |

**Beads separate check:** [repo](https://github.com/gastownhall/beads)
was active and unarchived in live GitHub metadata inspected 2026-12-03,
but not present in the Atlas metrics keyed list. Compare against
[RES-0028](RES-0028-beads-vs-system-work.md), never invent Atlas counts.

**New focused additions:** Paperclip and Agent Substrate stand out beyond
the original RES-0025 catalog. Paperclip's task execution policy and
typed goal/issue graph are candidates for acceptance and status studies;
Agent Substrate describes actual zero-trust runtime boundaries, but a
Kubernetes-first microVM stack is not a justified default for one System Host.
LoopForge supports conditional routing and human gates and is worth a
source-level graph comparison; its GitHub license metadata was
`NOASSERTION` at this inspection despite README license claims. Confirm
the authoritative license file before reusing source.

## Re-run the screen before implementation

- Check `data/metrics.json` date and per-repo `fetched_at`; explicitly
  flag stale records.
- Inspect GitHub default-branch commit history at a **pinned SHA**, releases,
  contributors, test/build status, issue/PR response and license.
- Rank by target mechanism (e.g. Review policy and Proof, not all agents).
- Define a reproducible baseline/negative test and choose native/adapter/fork/
  new plugin according to [RES-0027](RES-0027-orchestration-adoption-experiments.md).
- Do not infer source safety from commit frequency, stars or AI-written docs.
