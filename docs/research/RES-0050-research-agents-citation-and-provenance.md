---
id: RES-0050
type: research
status: active
date: 2026-12-12
summary: How research-agent systems split work, keep sources and check citations, the standards for source capture and provenance (WARC, Crossref, PROV, RO-Crate, PRISMA), and twelve ranked proposals for System's research path.
related: [RES-0031, RES-0034, RES-0035, RES-0048]
---

# Research agents, citation checks and provenance standards: what System's research path can take

**Research as of 2026-12-12; evidence for a decision, not the decision.** Written by one research agent of the overnight review ([RES-0048](RES-0048-overnight-plugin-review-20261212.md)) from the pages it names; it ran none of the external systems. Code Anchors are of `dev` at `be185aa4`.

Date of reading: 2026-12-12. "Upstream documents" = I read their abstract or README through a fetch tool; I ran none of it.
Fetch limits: several pages returned only an abstract; where a detail was not on the page I say "not confirmed".

## 0. What System does today (read from source)

- `packages/workflows/investigate.yaml:14`: `retry: { onFail: [investigate], max: 1 }`. No verifier, no accept (header: "There is no verifier and no accept").
- `packages/workflows/synthesise.yaml:13`: `retry: { onFail: [synthesise, citations], max: 1 }`, then `citations` verifies `$steps.synthesise.sources` with `criteria: citations-v5`, then `accept`. The Worker "does not browse".
- `packages/workflows/prompts/investigate.md`: the Worker writes `sources` as `{"answered", "sources":[{"id","url","quote","claims"}]}`; each quote is "a sentence copied word for word from the page".
- `packages/verifiers/src/citations.ts:321` `version: '8'`; `:148` `KNOWN_CRITERIA: ... 'citations-v5'`. It fetches every URL again at verify time (`:291` `response = await fetch(url, { redirect: 'manual', ...`) and records `contentHash: sha256:...` (`:313`), but not the page text. A quote match is a loose word-order match (`looseMatch`, LCS in a window 1.5 x quote length, threshold `minWordMatch` 0.8). Header: "`inconclusive` when fewer are (the page may have changed: this never proves what the Worker read)".
- `packages/verifiers/README.md:455`: "**DNS rebinding** — a host that changes its answer between the lookup and the request is not covered" (also RES-0034 line 320).
- Already in RES-0034/0035 (so not new): the citation pass proves "quotation is at its URL", not that the claim follows (V-06, SCI-02); uncited sentences are not detected (SCI-05); unreadable and unconfirmed counts should sit beside the Verdict (SCI-03/04); "fetched text kept" is named as a candidate oracle in the RES-0035 table ("hash kept, text not"); no computed-result Workflow (V-07, SCI-07); a model "may flag, never pass".

So the NEW material below is: how other systems split roles and merge, atomic claim checking, reference-existence and retraction checks, capture formats and sizes, output formats, and cheap evals.

## 1. Mechanisms table

| Mechanism | Who uses it (source, date read) | System today |
|---|---|---|
| Lead plans, 3-5 subagents in parallel, each with its own context; separate CitationAgent adds citations after the report | Anthropic multi-agent research system (https://www.anthropic.com/engineering/multi-agent-research-system, 2025-06-13). Simple task 1 agent 3-10 calls; comparison 2-4 agents; complex 10+. Multi-agent used about 15x chat tokens; token use explained about 80% of BrowseComp variance | `investigate` x 10-20 Works then `synthesise`; no separate citation step: Worker writes the quotes itself |
| Planner makes sub-questions, crawler agents per question in parallel, context filter, publisher | GPT Researcher (https://github.com/assafelovic/gpt-researcher). README: "Each resource is summarized and tracked back to its source"; how citations are linked to claims is not described there; its eval is of a context filter on 28 tasks (not of reports) | Same shape; System's per-claim `claims` list is stricter than what GPT Researcher documents |
| Supervisor + parallel researchers, summarise search results, compress findings, final-report model | LangChain open_deep_research (https://github.com/langchain-ai/open_deep_research). Evaluated with Deep Research Bench RACE score; full runs about $20-$100 | Compression step has no counterpart; `synthesise` sees whole reports |
| Code actions instead of JSON tool calls; text browser + text inspector; GAIA 55.15% vs OpenAI 67% | HuggingFace open deep research (https://huggingface.co/blog/open-deep-research, 2025-02-04) | System does not run a loop; out of scope |
| Perspective-guided question asking, grounded conversation, outline, then article | Stanford STORM (https://arxiv.org/abs/2402.14207, 2024-02-22; NAACL 2024). Evaluated on FreshWiki with outline metrics and Wikipedia editors. Editors named "source bias transfer" and "over-association of unrelated facts" as open problems | `brainstorm` is not this; perspectives could be an `investigate` Task variant (config only) |
| Agent loop: paper search (about 12 papers), top-k chunks (k=30) reranked by LLM into contextual summaries, answer from top 5-15 summaries, citation traversal (cap 12 papers) | PaperQA2 (https://arxiv.org/abs/2409.13740, v2 2024-09-26; details from the HTML v2). LitQA2: 248 questions; PaperQA2 85.2% precision, 66.0% accuracy, abstained on 21.9%. A response is correct when the cited DOI matches | Abstain option exists as `answered: none/partial`; no DOI use |
| Retrieval over 45M open-access papers, self-feedback loop; GPT-4o "hallucinates citations 78 to 90% of the time" per abstract | OpenScholar (https://arxiv.org/abs/2411.14199, 2024-11-21); ScholarQABench 2,967 queries, 208 long answers | URL+quote check catches invented pages; no check that a cited paper exists by DOI |
| Hypotheses generated, critiqued, ranked in tournaments, asynchronous workers | Google AI co-scientist (https://arxiv.org/abs/2502.18864, v1 2025-02-26). Agent names and Elo not confirmed on the abstract page | Not a goal; hypothesis ranking is outside the Charter MVP |
| Idea, code, experiments, paper, simulated review; under $15 per paper | Sakana AI Scientist (https://arxiv.org/abs/2408.06292, 2024-08-12); an automated reviewer is the quality signal | No Workflow runs experiments (RES-0034 V-07) |
| Literature review, experiments, report; human feedback at each stage; 84% cost cut | Agent Laboratory (https://arxiv.org/abs/2501.04227, 2025-01-08) | Closest to System's "caller as checkpoint" |
| RL-trained browsing model; cites specific passages; admits hallucination, weak source authority, weak uncertainty (updates to 2026-02-10) | OpenAI deep research (https://openai.com/index/introducing-deep-research/, launched 2025-02-02). GAIA pass@1 67.36 | Quote + word-match is stronger than "cites passages" on its face |
| Screening criteria, extraction fields, "supporting quotes from the paper and an explanation", human override, CSV export | Elicit systematic review (https://elicit.com/blog/systematic-review/, dated 2025-02-20 on page) | Same quote-per-claim idea; no screening table |
| Atomic facts checked against a knowledge source | FActScore (https://arxiv.org/abs/2305.14251, 2023-05-23, EMNLP 2023): "percentage of atomic facts supported"; estimator error under 2% (upstream claim) | `claims` list per source is a manual decomposition; not checked per claim |
| Split answer into facts, check each by search queries; more than 20x cheaper than human annotators; 72% agreement on about 16k facts | SAFE (https://arxiv.org/abs/2403.18802, v1 2024-03-27, NeurIPS 2024) | none |
| Citation quality metrics (precision, recall) with automatic scoring correlated with humans | ALCE (https://arxiv.org/abs/2305.14627, 2023-05-24). The page did not state how it scores (NLI use not confirmed) | none |
| FACT: extract statement-URL pairs, dedupe, scrape page, LLM judge, report Citation Accuracy and Effective Citations (supported citations per task) | DeepResearch Bench (https://arxiv.org/abs/2506.11763, 2025-06-13; FACT details from https://github.com/Ayanami0730/deep_research_bench). 100 PhD-level tasks, 22 fields | System already does the page-fetch half deterministically; the "judge supports claim" half is missing |
| Short, hard-to-find answers, checkable against a reference | BrowseComp (https://arxiv.org/abs/2504.12516, 2025-04-16): 1,266 questions; also in https://github.com/openai/simple-evals | Could grade `investigate` on a fixed question set |
| Retraction data by DOI: `update-type:retraction`, retracted works carry `updated-by`, `source` is `publisher` or `retraction-watch`; CSV in a git repo updated each working day; Crossref bought the database September 2023 | Crossref (https://www.crossref.org/documentation/retrieve-metadata/retraction-watch/, read 2026-12-12) | none |
| WACZ: zip with `archive/*.warc`, `indexes/` CDXJ, required `pages/pages.jsonl`, `datapackage.json` listing a SHA-256 and size for each file, recommended `datapackage-digest.json`; WARC stored uncompressed-again is forbidden | https://specs.webrecorder.net/wacz/1.1.1/ (read 2026-12-12) | `contentHash` of bytes only |
| Wayback availability API: `GET archive.org/wayback/available?url=&timestamp=` returns one `closest` snapshot with `url`, `timestamp`, `status`; page "last updated in 2013" | https://archive.org/help/wayback_api.php | none |
| Robust Links (data-versionurl, data-versiondate on links) | Could not fetch the spec (host not found on both tries). I know it from memory only: unverified | none |
| Perma.cc | Site returned 403; not read | none |
| PROV-O: Entity, Activity, Agent, `used`, `wasGeneratedBy`, `wasDerivedFrom`, `wasAttributedTo`; W3C Recommendation 2013-04-30 | https://www.w3.org/TR/prov-o/ | Artifacts already carry producer and inputs |
| RO-Crate 1.2 (Recommendation 2025-06-04; 1.3 listed as newest): `ro-crate-metadata.json` is JSON-LD, context `https://w3id.org/ro/crate/1.2/context` | https://www.researchobject.org/ro-crate/specification/1.2/index.html. Page showed only titles; minimal contents not confirmed | none |
| PRISMA 2020 flow diagram: counts of records identified, screened, excluded with reasons, included; templates CC BY 4.0 | https://prisma-statement.org/prisma-2020-flow-diagram | `synthesise` joins 10-20 Works with no counts of what was dropped |

Not confirmed (no page read): Co-STORM, Undermind, Consensus, dzhng/deep-research, GAIA, ScholarQA, SciFact, CodeMeta, CITATION.cff, Snakemake, Nextflow, DVC, Quarto, pre-registration, OpenAlex `is_retracted` (its docs page did not mention it). Treat any statement about them as unverified.

## 2. What a verifier can check deterministically, and what needs a model

Deterministic (no model, fits a Verdict bound to an exact Artifact, criteria, version):
- URL resolves and is readable (exists today).
- Quote appears in the captured text (exists; improve by checking against the stored capture, not a second live fetch).
- The page at verify time has the same hash as at capture time: a changed page is `inconclusive`, not a failure.
- Every `[id]` in the report has a source and every source is cited (exists, `completeness`).
- Every sentence of the report that makes a claim carries an `[id]`: partly deterministic (a sentence with no bracket) but "makes a claim" needs a rule; a rule "every non-heading, non-list-intro sentence in sections other than 'Where the reports differ' carries a bracket" is cheap and testable.
- A DOI in a source exists (HTTP lookup `api.crossref.org/works/{doi}`: 200 vs 404), its title matches the title the Worker wrote, and it is not retracted (`updated-by` with a retraction type). Exact title/author match after normalisation is deterministic.
- Two sources listed once per page; ids numbered anew.
- Counts: sources total, readable, confirmed, unreadable (derivable; RES-0035 SCI-03/04 ask for them).

Needs a judge (model or person):
- That the claim follows from the quote (FActScore, SAFE, ALCE, FACT all use a model here). Per RES-0035 line 163 a model "may flag, never pass".
- Whether a source is authoritative (OpenAI deep research lists this as a known weakness).
- Whether `answered: full` is true.
- Whether two reports really disagree.

## 3. Source capture: what is small enough per source

System today stores a hash only. Options by size, smallest first (my estimate, not measured):
1. Extracted text of the page as the verifier saw it (already held in memory at `citations.ts:313`), capped by `maxBytes` (2 MiB per `V2_CRITERIA`), plus URL, final URL after redirects, HTTP status, content type, fetch time, sha256. Text pages are typically tens of KB. One `source-capture@1` Artifact per source, immutable, content-addressed. No new standard needed; it mirrors a CDXJ/pages.jsonl row.
2. A WARC record (WARC is the format inside WACZ). Upstream documents say WACZ is a zip of WARC plus index plus `datapackage.json` with SHA-256 per file. Costs: raw bytes, so up to `maxBytes`. Gives replay in standard tools.
3. Wayback pointer: store the `closest.url` and `timestamp` from the availability API next to the hash. Costs one request and gives a third-party copy; the page says the doc dates from 2013, so treat the shape as stable but not guaranteed.

Recommendation: option 1 now, with a field that names the format ("text-extract@1") and leave WACZ for later. Reason: the Charter asks for a named standard before inventing; option 1 is a strict subset of WARC metadata (target URI, date, digest, status) and can be wrapped into a WARC later without loss of the hash.

## 4. Proposals, ranked

Common rule: each stays optional; none changes a stored record's schema in place (Escaped defect (a) in the brief): a new Artifact kind or a new criteria name, never a changed `sources` shape.

### P1. Keep the fetched text: `source-capture` Artifact per source (a verifier change plus new Artifact kind)
- Answers: `citations.ts` header "the page may have changed: this never proves what the Worker read"; RES-0035 table "hash kept, text not"; a later reader cannot see what the page said. Also lets `synthesise` quotes be re-verified offline (the `synthesise` step re-fetches 20+ pages that the 10-20 investigate Works already fetched).
- Standard reused: WARC/WACZ field names (target URI, date, SHA-256 digest); content-addressed Artifact IDs already in System.
- Kind: verifier (criteria `citations-v6`, verifier version 9) + new Artifact kind `source-capture`, `classification` per existing rules.
- Files: `packages/verifiers/src/citations.ts` (`fetchText`, result schema `citationCheckSchema` gets an optional `captureId`), `packages/verifiers/src/index.ts`, `packages/verifiers/tests/` (verifiers.test.ts).
- First failing test: a fake fetch serves page text P; after `verify`, `artifacts.get(result.captureId)` returns an envelope whose content text equals P and whose hash equals `contentHash`. Second test: the same quote verified a second time against the stored capture passes while the live fetch now returns 404.
- Size: text only, cap `maxBytes`. Needs the operator to decide the storage class (a public page is `classification: 'public'` as in the criteria Artifact).

### P2. Verify against the capture instead of re-fetching in `synthesise` (Workflow change plus P1)
- Answers: the same URL is fetched 20+ times for one research (once per investigate Work, once in `synthesise`); each fetch can fail or differ, and `inconclusive` appears for reasons unrelated to the Work (AGENTS.md "No petty failures").
- Standard: none new; Artifact IDs as handoff (Artifact-first invariant).
- Kind: Workflow config + verifier criteria `citations-v7` that accepts `captureId` in each source and reads the Artifact first, live fetch only when absent.
- Files: `packages/workflows/synthesise.yaml`, `packages/workflows/prompts/synthesise.md` (carry `captureId` through), `citations.ts`.
- First failing test: a `sources` file whose single source has a `captureId` and an unreachable URL passes with `reason` saying "from capture".
- Depends on P1; the `investigate` Work has no verifier, so its captures would need to come from a verify step added to `investigate` (a second proposal, see P9).

### P3. DOI existence, title match and retraction check (new verifier capability, optional)
- Answers: OpenScholar's abstract reports 78-90% hallucinated citations for GPT-4o (upstream claim, 2024-11); System's quote check catches a made-up URL but not a real page whose bibliographic claims are wrong. Science Workflows will cite papers.
- Standard: DOI, Crossref REST API (`/works/{doi}`; retraction via `updated-by` and `update-type:retraction`, per https://www.crossref.org/documentation/retrieve-metadata/retraction-watch/).
- Kind: new verifier capability `research.reference-check` (a separate verifier, so `citations-v5` Artifacts stay readable), listed in `synthesise.yaml` as a second verify step only for Workflows that opt in.
- Files: new `packages/verifiers/src/references.ts`, register in `packages/verifiers/src/index.ts`, tests in `packages/verifiers/tests/`, a `packages/workflows/research-science.yaml` (new file, config only).
- Deterministic checks: DOI string found in the source URL or quote (regex on a format System does not own is allowed only for DOI syntax, which is a specified format); lookup returns 200; normalised title equals the title in the `sources` entry (a new optional `reference` field `{doi,title}`); no retraction update. Verdict: `fail` on 404 DOI or retraction; `inconclusive` on Crossref unreachable (never a pass).
- First failing test: a fixture Crossref response with `updated-by: [{type:"retraction"}]` gives `fail` naming the DOI; a 404 gives `fail`; a timeout gives `inconclusive`.
- Needs the Crossref polite pool convention (a mailto in the User-Agent); take it from config, not a constant (AGENTS.md). Unknown: Crossref rate limits (not read). OpenAlex `is_retracted` is unconfirmed, so use Crossref only.

### P4. Per-claim support judging as a flag, not a pass (verifier, model-judged, advisory)
- Answers: RES-0035 SCI-02 (quote at URL, claim says more or the opposite, passes) and SCI-P1.
- Standard: FActScore / SAFE / FACT pattern: statement-URL pairs, page text, judge verdict "supported / not supported". All three use a model judge.
- Kind: verifier capability `research.claim-support` whose verdict is at most `inconclusive` when the judge says "not supported", and `pass` is never returned on judge output alone (matches RES-0035 line 163). The Verdict evidence lists the pairs.
- Files: new `packages/verifiers/src/claim-support.ts`; the existing sources file already has `claims` per source, so no schema change; a `Model check` plumbing already exists in System? Not read: check how other verifiers call a Worker before writing.
- First failing test: a source with quote "The drug reduced mortality by 5%" and claim "The drug cured the disease" gives a flagged result when the stub judge says unsupported; a stub judge saying supported leaves the Verdict equal to the deterministic one.
- Cost: one cheap-tier call per source (20-60 calls per synthesise). FACT's default judge is a small model (GPT-5.4-mini per its README), so tier.economy is plausible.

### P5. Coverage rule: uncited sentences are listed (verifier, deterministic)
- Answers: RES-0035 SCI-05 ("uncited sentences are not detected").
- Standard: ALCE-style citation recall is the share of statements that carry a supporting citation; the deterministic half is "has a citation at all".
- Kind: verifier criteria `citations-v6` addition `maxUncitedShare`; evidence lists the uncited sentences; `fail` over the threshold, else pass with the list in the reason.
- Files: `citations.ts` next to `citedIds` and `stripCode`; tests.
- First failing test: a report with three claim sentences, one without a bracket, `maxUncitedShare: 0` fails naming the sentence; headings, the "Where the reports differ" heading and a line "The reports agree." are exempt.
- Risk: false failures on legitimate transitions; start with evidence only, make it fail later (keep consistent with "Never treat a Work failure as reason unrelated to the work").

### P6. `synthesise` writes a PRISMA-style count block (Workflow change, config + prompt only)
- Answers: `synthesise` merges 10-20 Works and silently drops sources ("leave out a source the report does not cite", prompt). A reader cannot see how many reports, sources, dropped, and why.
- Standard: PRISMA 2020 flow counts (records identified, excluded with reasons, included) from https://prisma-statement.org/prisma-2020-flow-diagram. System needs only the counts, not a systematic review claim: name it "flow counts", do not call the output a PRISMA review.
- Files: `packages/workflows/prompts/synthesise.md` (add a final section "Flow": reports received, sources received, sources dropped with one reason each, sources kept) and a deterministic check that the numbers equal the counts of the context (this check is a P7 item). Prompt-only is a 10-minute Work but unchecked numbers are the kind of claim AGENTS.md says not to trust.
- First failing test: workflow prompt test in `packages/workflows/tests/` that the prompt file contains the section name (cheap), plus the verifier test in P7.

### P7. Count-consistency check for synthesise (verifier, deterministic)
- Answers: P6's counts being right. Counts in the Flow section must equal: number of context `sources` entries, number of distinct URLs kept, number dropped.
- Standard: none; it is an internal consistency check.
- Kind: verifier criteria addition; needs the context sources as `inputs` (today only `report` is passed: `synthesise.yaml` `inputs: report: $steps.synthesise.report`). Files: `synthesise.yaml`, `citations.ts`.
- First failing test: a Flow section saying "kept 12" with 11 sources fails naming both numbers.

### P8. Provenance output: `ro-crate-metadata.json` or a PROV-JSON block from `synthesise` (new output, low cost if generated by code, not by the Worker)
- Answers: a research output that a reader outside System can inspect without System: which question, which Works, which source captures, which Verdict, which verifier version.
- Standard: RO-Crate 1.2 (Recommendation 2025-06-04; JSON-LD, `ro-crate-metadata.json`) with PROV terms (`used`, `wasGeneratedBy`, `wasDerivedFrom`). I could not read the RO-Crate minimal-contents section, so a first step must read it before writing a schema; the PROV-O terms are confirmed above.
- Kind: new optional plugin (a "research-export" command or a Workflow output generated deterministically from the Work record, not by a model). Do NOT ask the Worker to write it: a model writing provenance is a claim, not a record (Evidence over claims).
- Files: a new package or a command in an existing CLI package; reads Work events, Artifact envelopes; output is a derived file, not a new truth.
- First failing test: given a stored Work with 2 sources and 1 Verdict, the export is valid JSON, every `@id` for a source is its `sha256:` Artifact ID, and re-running gives byte-identical output (determinism invariant).
- Cost: bigger than one hour; split: (1) the data mapping table in a doc, (2) exporter.

### P9. Evidence for `investigate` Works: run the citation verifier as an advisory step (Workflow change)
- Answers: `investigate.yaml` header says "a finished Work means the two outputs exist, not that they are right". 10-20 such Works feed `synthesise`, where one dead source costs a retry of the 20-source synthesis. Anthropic's post uses a separate citation stage after research; checking early shortens the retry.
- Standard: none (same verifier).
- Kind: Workflow config. Add `citations` verify step to a copy `investigate-checked.yaml` or to `investigate` with `accept` not requiring it (advisory), so the Verdict and counts are recorded but a `fail` does not block.
- Files: `packages/workflows/investigate.yaml`; workflow tests.
- First failing test: workflow load test that `investigate` has a `verify` step with `capability: research.citation-check`; the `accept` requires it or not per operator decision. Check whether ADR rules about Workflow changes (verifier selection is config) allow this: they do per AGENTS.md "verifier selection live in config".
- Trade-off: doubles the fetches (cured by P1/P2).

### P10. Cheap self-eval: 20 fixed questions, run weekly, report three numbers (eval set, not a plugin)
- Answers: RES-0035 says "No labelled Research case exists." Anthropic's post says to start with "about 20 real-world queries" and a single LLM-judge rubric (factual accuracy, citation accuracy, completeness, source quality, tool efficiency) (2025-06-13).
- Standard: BrowseComp-style short verifiable answers (arXiv 2504.12516) so grading needs no model: each question has a short reference answer; grade by exact normalised match on a final line `ANSWER: ...` that the Worker writes. Add 5 questions with known false premises to test abstention (PaperQA2 abstained on 21.9% of LitQA2).
- Kind: fixtures + a script under `scripts/` or `packages/testing`; run as a scheduled Work, not part of `.system/checks.yaml` (time budget).
- Numbers per run: answer correct, share of sources readable, share of quotes confirmed (the verifier already yields these; `work report` could print them, but RES-0035 says the standing decision is that `work report` adds no measures; keep it in a separate report).
- First failing test: the grader returns `correct: false` for a wrong answer and `abstained: true` for `answered: none`.

### P11. Perspective lanes in `research-lanes` (config only)
- Answers: `research-lanes` asks the same question on two Providers. STORM (arXiv 2402.14207) gets coverage by asking from different perspectives; GPT Researcher by sub-questions. Same-question-two-Providers tests provider disagreement; different sub-questions test coverage. System already does coverage with N investigate Items plus `synthesise`; so this is mostly a documentation proposal: a Task template that writes the 10-20 sub-questions from a checklist of angles (definition, evidence for, evidence against, newest results, methods, limits).
- Files: `packages/workflows/README.md` Item template section only.
- No new code. Lowest priority; the Charter says use before expansion.

### P12. Wayback pointer next to the hash (verifier extra)
- Answers: a capture that only System holds is one copy; a third-party copy lets a reader see the page when the live page is gone.
- Standard: Wayback availability API (`archived_snapshots.closest.url/timestamp/status`), https://archive.org/help/wayback_api.php.
- Kind: optional verifier extra `archive: true` in criteria; must not fail a Work (AGENTS.md no petty failures): record nothing on error.
- First failing test: fake API response yields `archiveUrl` and `archiveTimestamp` in the result entry; a 503 leaves the entry unchanged and the Verdict unchanged.
- Low value if P1 exists; keep as a later item.

## 5. Ordering and dependencies

P1 -> P2 (capture before offline verify). P3, P5 independent. P6 needs P7. P4 after P1 (judge reads the capture). P8 after P1 (captures give stable IDs). P9 after P1 for cost. P10 independent and the cheapest way to know whether any of this helps.

Suggested first three Works: P1, P3, P5. They answer a recorded gap (RES-0035 SCI-02/SCI-05 and "hash kept, text not"), reuse a named standard (Crossref/DOI, WARC fields), and each has a failing test that runs without network.

## 6. What I could not establish

- Robust Links spec, Perma.cc: pages unreachable (DNS failure, 403).
- Whether Crossref rate limits or an API key apply to System's volume: not read.
- Whether any of PaperQA2, STORM, GPT Researcher checks a quote against the fetched page: not found in the pages I read; PaperQA2 and GPT Researcher document source tracking and summaries, not a quote check. "No one else does a deterministic quote match" is therefore not shown, only "I did not find it".
- ALCE's exact scoring method and the PRISMA stage names: the pages I read did not state them.
- How a Model-judged verifier would be hosted inside System today (P4): I did not read how existing verifiers call a Worker.
- I did not run any of the upstream systems.
