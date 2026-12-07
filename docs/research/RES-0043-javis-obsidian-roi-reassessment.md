---
id: RES-0043
type: research
status: active
date: 2026-12-07
summary: "Build-vs-buy ROI reassessment of Javis memory/wiki retrieval for an existing Obsidian vault, reprioritizing candidate System packages against official CLI, Bases, Web Clipper and existing MCP/REST integration."
related: [RES-0038, RES-0039, RES-0040, RES-0041, RES-0042, ADR-0017, ADR-0025, RES-0034, RES-0035]
---

# ROI reassessment: Javis knowledge capabilities versus building Obsidian packages

**Research-only update to PR #854, not an instruction to install an Obsidian plugin, grant a Worker full-vault access, or modify stable-release scope.** The operator uses Obsidian already. Reassess the earlier four new-package candidates in [RES-0041](RES-0041-javis-new-packages-knowledge-obsidian.md) against existing software. **This note supersedes that proposal's priority labels**, not the operator's permission to propose packages under Everything Is A Plugin.

## 1. Javis: which mechanisms actually produce value?

Read from Javis [main pinned at 9769ca2b10a4](https://github.com/blogminhquy/javis-os/commit/9769ca2b10a4a9a08238c549ea5afb201ca775fb) on 2026-12-07. **The code comments and tests are upstream author evidence, not performance results reproduced on System.**

| Javis implementation | Upstream evidence | Transferable capability | Caution for System |
|---|---|---|---|
| [wiki_recall.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/wiki_recall.py) + [tests](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/tests/python/test_wiki_recall.py) | A 203-page Wiki index of roughly 20,000 chars becomes a short `map` (default 1,500 chars); `search` returns at most 6,000 chars by default; `read` resolves a page or heading, and graph links add one-hop context. A budget cut declares omissions. Tests cover symlink escape, accented queries, missing pages, source scope and truncation. | **Lazy scoped retrieval + explicit source references and omission reporting.** | 20,000→1,500 is **92.5% fewer characters for the map stage only**, not 92.5% fewer tokens per Work, not a benchmark on System and not proof of answer correctness. |
| [agent_recall.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/agent_recall.py) + [tests](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/tests/python/test_agent_recall.py) | Upstream reports a former 52.8 KB assistant memory (~16k tokens) pasted each turn. New tiers separate always-on rules, 1,500-char map, relevant 6,000-char recall, optional self-lookup. Small memories (≤12,000 chars) stay whole. | **Policy/context/knowledge separation**, threshold-based retrieval, no irrelevant note preload. | Vault notes must **never become operator policy or system instructions**. The reported memory is Javis's assistant history, not System's measured baseline. |
| [memory_index.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/memory_index.py) + [incremental tests](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/tests/python/test_memory_index_incremental.py) | SQLite FTS5 index is rebuildable from Markdown, scope-aware and incrementally refreshes only changed source files; Vietnamese diacritics normalized. A test checks a 3,000-file index with search under one second, in its test environment. | **Disposable indexing + traceable byte/line provenance**. | Do not automatically introduce an index if existing Obsidian search/CLI meets workload. A speed assertion in a test is not a production load study. |
| [learn.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/learn.py) + [git_brain.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/git_brain.py) | Read-only model produces a JSON manifest, trusted Python does writes, scans secrets/injection, applies file locking and Git-scoped undo. | **Proposal → human review → controlled effect + conflict detection.** | Auto-learning from chat into Wiki can poison evidence and adds privacy/sync risk; low near-term ROI until manually reviewed knowledge retrieval demonstrates value. |
| [skill_finder.py](https://github.com/blogminhquy/javis-os/blob/9769ca2b10a4a9a08238c549ea5afb201ca775fb/server/skill_finder.py) | Rank skill descriptions and lazily expand only relevant ones; comments report 95–96% hit rate in two small upstream sets (one not published). | Context budget and capability discovery may benefit general Workers. | Not an Obsidian-specific package; results are author-reported, and DSH/agent Skills should be checked before duplication. |

**Most reusable lesson:** **retrieve the right passage when needed; keep original source available; surface omissions; never confuse recalled text with proof**. Its value is cross-domain (repo decisions, scientific papers, protocols and prior experimental failures), not specific to one Obsidian vault.

## 2. Existing Obsidian capabilities change build-vs-buy economics

| Existing option | Supported capability | Opportunity for System | Limitation |
|---|---|---|---|
| [Obsidian Bases](https://obsidian.md/help/bases) and [core plugins](https://obsidian.md/help/Plugins/Core%2Bplugins) | Local Markdown + Properties, graph, links, tables/cards/filters | Use as the human UI and organizing layer; no new knowledge dashboard/index UI. | Not a Work Verifier or evidence-authority engine. |
| [Obsidian Web Clipper](https://obsidian.md/help/web-clipper) | Browser capture with templates | Avoid writing a generic source clipping extension. | Captured source can become stale; immutable provenance still needed in System. |
| [Official Obsidian CLI](https://obsidian.md/help/cli) | `read`, `search`, `backlinks`, `base:query`, `outline`; Obsidian 1.12+ desktop | Try the simplest controlled read-only local workflow. | Requires running/launching desktop Obsidian, not appropriate as the only VPS interface. |
| [Local REST API with MCP](https://github.com/coddingtonbear/obsidian-local-rest-api) | Existing community plugin with authenticated REST + MCP, vault search/read/write and **conditional writes via ETag/If-Match** | Reuse instead of implementing a full Obsidian API/MCP server or file-write conflict system. | External plugin trust/permissions, network and token exposure require review. **System's `@system/mcp` is a Host-to-agent MCP server, not already a client to arbitrary Obsidian MCP endpoints.** |
| [Obsidian Headless Sync](https://obsidian.md/help/sync/headless) | Separate beta CLI sync through Obsidian Sync | If a remote Host must read vault snapshots, evaluate this transport rather than implementing sync. | Obsidian Sync subscription, backup, conflict constraints; do not run desktop and headless Sync on the same device. |

**Important:** Reusing an existing tool is not equivalent to enabling it in a Sandbox. Any System integration must explicitly identify the bridge, read scope, credential holder, network/egress policy, caller authority and negative tests. An agent's unrestricted native MCP write tools are **not** a substitute for System's EffectPort gate and reconciliation.

## 3. Revised ROI rankings: incremental value **after** existing Obsidian tools

Scores are qualitative **decision priors (1–10)**, not user telemetry or financial returns. Effort is an illustrative *relative* scale, not a commitment. ROI is conditional on repeated usage and measured failures.

| Approach | Incremental value | Build/maintenance | Tentative ROI | Decision |
|---|---|---|---|---|
| **No new package:** Obsidian built-ins + read-only trial through vetted CLI/MCP bridge | Immediate access to notes and linked sources | **Very low** in a local pilot; integration may be harder in the isolated Host | **9/10 for local pilot**, lower for unattended VPS | **FIRST**: instrument baseline; no full-vault grant |
| **Thin scoped read-only adapter** (module or DSH capability in existing integration) | Exact note scope, provenance refs and predictable authority | Low–medium | **7/10 if source access is needed** | Build only the narrow missing security/interop seam; package not assumed |
| **`@system/knowledge`** versioned note/source contract | Shared source identity between vault and retriever, typed citations | Low–medium | **4/10 alone; 7/10 with two real consumers** | First keep schemas in owning package; split when distinct contract reuse requires it |
| **`@system/recall`** independent source-aware retrieval | Bounded context, indexed large vault, one-hop links, searchable source hashes | Medium | **8/10 if measured repeated retrieval misses / context overload; ≤3/10 otherwise** | **Best conditional NEW package**, cross-source, not Obsidian-only |
| **Full `@system/obsidian`** replacement reader/writer/MCP/sync | Most features already available from Obsidian/Local REST API | High + plugin/runtime compatibility overhead | **2/10 now** | **DEFER**; preserve candidate for an actual missing capability |
| **`@system/curation`** auto-wiki/memory and write engine | Less manual summarization, more proposed knowledge | High + provenance/approval/sync hazards | **3/10 now** | **DEFER**; use manual notes and proposal Artifacts |
| New Obsidian UI, graph engine, sync backend | Duplicates Bases, graph, clipper and Sync | Very high | **1/10** | **REJECT** without novel measured need |

The high ROI target is **Source-aware Context Retrieval**. It can later be a registered `RecallPort` / `@system/recall` plugin with interchangeable sources: Obsidian, existing Work Artifacts, repository docs, literature notes. It must not create a second "verified" record or place Wiki text above operator policy.

## 4. Business-case example: how to calculate payback without inventing data

Use the operator's own measured minutes saved per **verified Work**, not a token-reduction percentage alone.

```text
Net operator minutes saved/week =
  (lookups per week × minutes saved per successful lookup)
  - extra review/correction minutes/week

Payback (weeks) =
  (build + initial integration + migration/testing hours)
  / (net hours saved per week - expected maintenance hours/week)
```

**Illustration ONLY:** 20 repeated lookups/week × 2 minutes saved = 40 minutes/week (0.667 h). An 8-hour bounded adapter prototype pays back in about **12 weeks**, before maintenance; a 60-hour custom platform takes about **90 weeks** under the same use rate. If the denominator is zero or negative, no payback. The sample values are assumptions, **not** measured System/Obsidian performance, and the example says nothing about correctness until source-grounded task outcomes are checked.

For System the primary goal is still **verified Items merged per operator act**, paired with *escaped defect rate* and *correct, complete retrieval of evidence*. The "cheap" path that causes one wrong citation, leaked private note, or lost note edit may be worse than doing nothing.

## 5. Recommended next decision protocol (no premature implementation)

**R0: no-package baseline** — 10 Software Development + 10 Scientific Research tasks/questions, selected before the test; include prior ADR decisions, debugging lessons, GWAS papers and reusable protocols only if they are already in the approved vault. Record how often and how long a human or Worker opens the right note, exact source match, missing/irrelevant note rate, operator interventions, context chars/tokens and confidential-scope refusals. No automatic ingestion or writing.

**R1: reuse existing Obsidian tooling** — repeat same work/query set using a sandboxed, **read-only scope-limited** CLI or existing MCP bridge. Do not let retrieved Markdown become privileged instructions. If results meet needs, stop here: **no new package**.

**R2: bounded-retrieval prototype** — only if R1 has a reproducible problem, compare lazy `map/search/read` against R1, with fixed budgets and full-source access. Include accents/Unicode, duplicate basenames, modified notes, stale index, missing citations, disallowed note paths, symlink escape and malicious prompts embedded in text. Compare top-k retrieval precision/recall and end-to-end Work outcomes, not solely speed.

**R3: new package decision** — approve `@system/recall` or a narrower module only if R2 improves **verified** outcomes or operator minutes without worse source recall/security and has a distinct lifecycle/port. Implement under separate ADR-0025 layer update and contract/real Host tests; avoid L3-to-L3 imports.

**Stop immediately** for cross-vault private data exposure, unauthorized write, unsafe Effect replay, missing original evidence, or false Research source attribution.

## 6. Implication for PR #854

Retain [RES-0041](RES-0041-javis-new-packages-knowledge-obsidian.md)'s four possible packages as design alternatives, **not** a four-package roadmap. Reorder practical work:

1. **P0:** native Obsidian + a scoped read-only integration baseline, **no package**.
2. **P1 conditional:** source-grounded bounded retrieval, possibly **`@system/recall`** if measured.
3. **P2 conditional:** stable shared knowledge contract, possibly **`@system/knowledge`** if multiple independent implementations require it.
4. **P3 deferred:** full **`@system/obsidian`** adapter and **`@system/curation`**.

The System stable-release v2 scope **explicitly excludes new plugins**; these are proposals to reconsider **after qualification**, unless an observed release blocker leads to a separately approved decision. See [RES-0040](RES-0040-javis-adoption-evaluation.md) for the already proposed E5/E6 tests.
