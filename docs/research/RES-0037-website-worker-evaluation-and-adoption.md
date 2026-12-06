---
id: RES-0037
type: research
status: active
date: 2026-12-06
summary: System-specific reuse-first evaluation and measurable 5-to-10 Work adoption gates for website Workers without duplicating existing browser infrastructure.
related: [RES-0036, RES-0027, RES-0030, ADR-0018, ADR-0026]
---

# Website Worker adoption: build less, measure the real bottleneck

**Exploratory research only (2026-12-06). No implementation authorization, accepted ADR change, stable-release scope change or new planned milestone.** Sources: [RES-0036 landscape](RES-0036-website-as-worker-landscape-20261206.md), [ADR-0026](../decisions/ADR-0026-website-workers-are-a-ui-map-and-a-tab.md), [existing adoption protocol](RES-0027-orchestration-adoption-experiments.md). **The Charter** ([purpose.md](../requirements/purpose.md)) and [stable gate](../requirements/stability.md) remain authoritative.

## Exact System purpose and what is NOT the product

> **System is the gate and ledger for work one operator delegates to AI Workers. Work persists. Workers change. Humans govern.**

System's two primary products-in-use are **Software Development** (verified changes on exact commits) and **Scientific Research** (inspectable source-backed findings and reproducible analysis where applicable). Their verifier/authorization requirements remain domain-specific. The headline is *verified Items merged per operator act*, supported by verified success, recurring failures, escaped defects and operator attention. A website is **one optional source of Worker execution**, not the canonical state holder or judge of completion.

Therefore System does **not** aim to be:
- a competing Playwright/Patchright fork, independent browser engine or browser cloud;
- a general-purpose ChatGPT/Claude subscription-to-API proxy or resale gateway;
- a replacement for Browser Use, Steel, Browserless, LiteLLM, official provider APIs or MCP tools that already work;
- a second Work scheduler, pool registry, artifact store, policy authority or autonomous UI-map fixer;
- a continuously expanding platform before it has passed real-use stable qualification.

**The requirement is 10 useful, authorized Works progressing with durable, verified outcomes, not '10 Chrome instances' or '10 pages opened'.** Distinguish active Works, ready steps, running attempts, busy browser tabs, browser processes, Accounts, Site quotas and verified completed Items. Those values are NOT interchangeable.

## What System already ships — do not rebuild

From source and accepted ADR-0026 on dev on 2026-12-06:

| Existing mechanism | Implementation / tested scope | Not yet established |
|---|---|---|
| Work scheduler and Worker slots | Host controls attempts and caps per Worker; runtime-web Account overrides maxConcurrentAttempts | Aggregate browser memory-aware admission across 5–10 live attempts |
| BrowserSession | [session.ts](../../packages/runtime-web/src/session.ts): one headed Chrome + private Xvfb per Account, tab per attempt; last tab release closes browser | Warm idle browser surviving across work bursts is **not** implemented |
| Concurrent tabs | One composing tab at a time via lock + bringToFront; others can wait/read concurrently; fake Site 3-way measurement in ADR-0026 | Compatible and permitted live-Site parallel limit, request quota effects, 10-way tail latencies |
| Profiles | One profile/health record per Account, refuse conflicting profileDir; login locks whole Account | Measured memory isolation and recovery at 10 Accounts |
| Provider adapters | Site-neutral Procedures; external schema-checked YAML/JSON UI maps; ask request/error normalization | Live tested Gemini/DeepSeek maps: **not shipped** |
| Recovery & evidence | Partial screenshots, send-unknown avoidance, browser exit, canary, verifier | Continuous live multi-account soak; leak and correlated site incident under load |
| Stability | [stability.md](../requirements/stability.md) qualifies Claude Code and Codex, not runtime-web | Website Worker is deliberately **outside** the stable release gate |

**Specific anti-duplication rule:** an upstream pool is not justification to add another pool. The existing BrowserSession holds the Account Chrome. More session lifetime, resource accounting, different backend or lease records are *extensions justified by evidence*, not a rewrite of scheduling.

## Decision tree: reuse, adapt, build, or do nothing

| Observed need / bottleneck | First option: reuse what already exists | Candidate experiment | Build new mechanism only if... |
|---|---|---|---|
| Too many Chrome launches between short attempts | BrowserSession already reuses Chrome while tabs overlap | Measure optional warm-idle TTL for the existing Account session; compare 0s vs 30s vs 120s | Repeat launch time materially limits **verified** throughput and memory/credential risks are controlled |
| Too much RAM with 10 Website attempts | Host slots, private Xvfb, Chrome; tune actual admitted concurrency | Instrument process-tree PSS, peak cgroup memory, CPU/PSI, idle/active tab counts; compare 2x5 vs 5x2 Accounts | Existing scheduler cannot enforce safe aggregate resource ceilings without a narrowly scoped guard |
| Many independent browser clients need sessions | DSH Worker registry already routes accounts; session.ts already owns tabs | Study [Octo-Lex pool](https://github.com/Octo-Lex/ChatGPT-Web2API/blob/master/src/chatgpt_web2api/mcp_driver_pool.py) for capacity/races | A demonstrated caller exists and Host slot semantics cannot express the lease safely |
| Browser process management becomes operationally fragile | Existing Chrome/Xvfb, cleanup, account health | Compare [Steel](https://github.com/steel-dev/steel-browser) or [Browserless](https://github.com/browserless/browserless) in an **optional** standalone spike | End-to-end failure rate or operator time beats a smaller native fix, including service/deployment costs |
| A new AI Site changes DOM | Existing Site UI map + schema + read-only site-check + site-map skill | Author/recheck one Site map after operator authorization | The existing map vocabulary cannot express the Site after a conformance test |
| Need generic web search/crawl rather than hosted AI worker | Existing research workflows and other authorized sources | Measure [Crawlee](https://github.com/apify/crawlee) or a separate lightweight backend on public, permitted fixtures | A real Work requires generic browse beyond existing capabilities; do not change ADR-0026's headed-account contract |
| Need model API access | Official provider API/approved MCP connectors; optionally existing gateway such as [LiteLLM](https://github.com/BerriAI/litellm) | Compare an authorized API Worker with website runtime on real task cost/reliability | No supported integration is available and a separate approved contract is documented |
| Nothing is measurably broken | Existing runtime-web optional/off; run real qualified Works | Record baseline and stop | **Never** for roadmap novelty |

Avoid a monolithic new `BrowserBackend` abstraction until two actual implementations need the **same** interface. The minimum seam, if triggered, is an *optional runtime-web transport* hidden behind current WorkerPort / ask contract; no second registry or authority. Respect [ADR-0017](../decisions/ADR-0017-plugin-boundaries-follow-dsh-seams.md), [ADR-0018](../decisions/ADR-0018-runtimes-plug-into-the-worker-registry.md), [ADR-0025](../decisions/ADR-0025-packages-sit-in-layers.md) and Charter philosophy 13 (Everything Is A Plugin: logical contracts, not necessarily packages).

## Experiment protocol (run before any implementation PR)

Apply [RES-0027 evidence levels](RES-0027-orchestration-adoption-experiments.md): E0 upstream marketing -> E1 pinned source/tests -> E2 reproducible isolated spike -> E3 real Host + fake site -> E4 permitted real-account canary -> E5 sustained results with failure and rollback. No claims of 10-way website concurrency without E4/E5 and documented provider authorization.

### EXP-WEB-00: immutable baseline and authorization gate

1. Pin System **dev commit**, browser executable/version, patchright-core version, host kernel/CPU/RAM/limits, UI-map hash, Account count and every test fixture. Record baseline **before** making changes.
2. State the provider, account authorization, terms of use, usage limits and allowed channel. Prefer the official API when automation through the consumer website is restricted. OpenAI's [2026-01-01 personal Terms of Use](https://openai.com/policies/terms-of-use/) restrict automated/programmatic extraction and bypassing restrictions. Do not run prohibited live tests or use rotation/stealth to evade rules.
3. Verify that 10 'Works' means 10 admitted and active Works, with an honest breakdown of ready/running/waiting/verified counts. Identify whether browser steps are even on the critical path for Software Development and Scientific Research.
4. Use the existing fake Site and fixed synthetic prompts to avoid a live provider for concurrency/fault tests. Preserve Work, Artifact, outcome and verifier records.

### EXP-WEB-01: 1/2/3/5/10-attempt scale curve (no code replacement)

Use the existing ADR-0026 design. Fixtures should cover a mix of one/five/ten active Works, 1/2/3/5/10 simultaneous website attempts, 1x10 vs 2x5 vs 5x2 **only where authorization and Accounts exist**, and an all-CLI comparison. The number of requested attempts is not evidence all actually ran.

Measure per run, with at least 5 repetitions on identical host/fixtures (expand if variance is high):

| Metric | Measurement, not an estimate |
|---|---|
| Correctness | Task input/output Artifacts, exact-turn correlation, correctly filled slots, verifier verdict, failure code, send-unknown count, cross-tab mixing |
| Latency | p50/p95 launch, compose-wait, send-to-done, end-to-end **verified** Work time, queue time |
| Resource | Peak/proportional-set-size (PSS) of Chrome + Xvfb process trees, cgroup memory peak/events, CPU-seconds, PSI, file descriptors |
| Recovery | Browser/Xvfb orphan count, restart/kill behavior, profile-lock state, cancelled tab cleanup, ability to start a new valid Work |
| Account health | Challenge/login degradation, rate-limit detection, overlapping incident de-duplication, number of retryable vs terminal failures |
| Operator cost | Minutes/acts to recover or inspect errors; extra dependency/process maintenance overhead |

Report **both** cumulative aggregate and per-Account results; do not sum RSS across Chromium processes as if shared pages were unique memory. A browser can use fewer processes and still use more resources. Quotas and Site timing can dominate throughput.

### EXP-WEB-02: failure-injection, lease and policy invariants

Test on fake Site/real Host where appropriate:

- Ten simultaneous acquisitions never exceed configured capacity, including while another tab is **CLOSING**.
- Every attempt owns exactly one tab; one Work cannot read or type into another tab; Account/session keys do not leak across profiles.
- Compose lock is released on success, rejection, cancellation and timed-out/abandoned composition; no permanently stuck queue.
- Kill browser/Xvfb during launch, send, answer and close. Every pending attempt ends with correct failure and partial evidence; the next attempt does not attach to a stale generation.
- Kill Host or unload the runtime with in-flight tabs; no live orphan Chrome/Xvfb or unverified double send, and no unauthorized process is killed.
- Profile locked by a separately started browser is *refused*, not killed or adopted; sign-in is not started while active attempts own the Account.
- Site changes model/menu, signs out, requires challenge, rate-limits, returns ambiguous answer or omits output block: fail closed and preserve evidence; never simulate success or automatically replay uncertain sends.
- Memory pressure throttles **admission**, never silently kills an already-running Work. A pressure hold is visible in status/evidence.
- No new upstream adapter may take over Work admission, verification, credentials, effect authority or Git publication.

Borrow **negative tests** from [Octo-Lex pool](https://github.com/Octo-Lex/ChatGPT-Web2API/blob/master/tests/test_pool_closing_slot_race.py) and [session tests](../../packages/runtime-web/tests/session.test.ts), not a second owner of browser state. Check upstream exact paths/commit before transplanting tests.

### EXP-WEB-03: one narrowly targeted alternative at a time

Only after EXP-WEB-00/01/02 establish a bottleneck, compare three treatments on the **same** fixture:

1. **A = current System**: ADR-0026 unchanged.
2. **B = minimal System change**: e.g. measured warm-idle TTL or resource-aware admission inside existing session/Host, with no extra background service.
3. **C = existing external implementation**: e.g. optional Steel connection, or a tested Browserless session if licensing and isolation permit; no replacement of Work ledger.

For a generic browse task, Lightpanda/Moli/Kitesurf may be C, but **not** on a signed-in headed ChatGPT Website Worker that requires Chrome. Test compatibility separately against real required features; no extrapolation from vendor RAM or crawl benchmark.

A high-level competitor's '10 parallel requests' claim is E0 until a hard-concurrency, real-session, failure and latency test shows what it measures.

## Gates: what justifies adoption versus stopping

**Hard failures (reject or rollback immediately):** output from wrong turn/tab/account; unverified send retried; unauthorized effect; lost Work/Artifact/evidence; orphaned Chrome/profile corruption; privileged policy or provider-terms violation; browser replacement without site map parity; failure or crash silently reported as verified success.

**Candidate quantitative targets (proposed, NOT observed):**
- Ten admitted Works can progress without resource collapse or a permanently starved queued Work; declared active/queued counts match the Host's records.
- Zero observed session/Account cross-talk, duplicate uncertain sends, orphan processes, unverified acceptance and permission violations across test matrix.
- Verified success rate and p95 time-to-verified-result are **not worse than A** for the same fixture and representative task mix.
- Prefer a change only when it improves the identified bottleneck materially: proposal threshold **>=20%** repeatable improvement in peak memory/PSS *or* p95 verified latency/operator time, with no new hard failure or undue maintenance burden. This is an **experiment selection heuristic**, not a production SLO or a gate overriding the Charter.
- Source, tests, docs, dependency/license check, rollback, observability, owner and resource budget are recorded. Unknown CPU/cost remains **unknown**, not zero.
- An external service must beat the *minimal native* treatment after accounting for daemon RAM, auth, installation/upgrades, failure modes and vendor lifecycle.

If experiments fail to demonstrate a net benefit, **stop** and leave Chrome/BrowserSession as it is. Document why the tested alternative lost. Re-evaluate only when production evidence changes.

## Decision log and ordered follow-on PRs (not approved Work items)

| Phase | Deliverable | Go/no-go |
|---|---|---|
| R0 (this research PR) | RES-0036 inventory + this reproducible protocol; no runtime changes | Research merge is **not** an implementation mandate |
| R1 baseline PR (if requested after stable usage) | Add only metrics and fake-Site scale/fault tests missing in current suite; capture runbook and raw results | No new engine; clear baseline 1/5/10 and bottleneck |
| R2 smallest experiment PR | One measured warm reuse **or** resource admission fix, against current Session, behind a switch if needed | Must beat R1 and survive negative tests |
| R3 external-adapter spike (only if R2 insufficient) | Isolated optional Steel/Browserless/engine prototype with one contract + rollback | Better than existing and R2 without second control plane |
| R4 decision | Promote proven change by separate ADR if it changes ADR-0026 contract; otherwise document rejection | Operator approves scope and timing |

**Stable release protection**: [stability.md](../requirements/stability.md) already freezes qualified Claude Code/Codex and develop/research workflows; runtime-web is out of scope. No new browser feature should enter a stable candidate except to fix a demonstrable blocking defect allowed by that gate. Development of System is not the substitute for using System on DNA/T2D and real research tasks.

## Reuse-before-build checklist for a reviewer

- Is this issue actually obstructing a verified Software Development or Scientific Research outcome? Show Work/Attempt IDs or a reproducible fake-Site fixture.
- Does [session.ts](../../packages/runtime-web/src/session.ts), [ask.ts](../../packages/runtime-web/src/ask.ts), the Host's existing slots or [site-check](../../packages/runtime-web/src/site-check.ts) already provide it?
- Is there a maintained external standard/library to use **without duplicating** the Worker registry, credential authority or Verifier?
- Is the new thing one independently testable capability, with its own negative case and **no unjustified extra package/process/registry**?
- Are upstream SHA, license, issue response, security/support, version pin, measurable cost, migration and rollback recorded?
- Did it preserve exact-turn evidence, cancellation, immutable Artifact IDs and no-double-effect behavior?
- Did a comparison against **unchanged System and smallest native fix** show a measured improvement?
- Is the change really authorized for the provider and compatible with Charter P3?
- If it adds no observed value, has the PR been stopped rather than expanding the roadmap?

**Recommendation:** keep the already-shipped Account-scoped headed Chrome session as baseline; prioritize observed bottlenecks and negative tests, not a browser rewrite. Learn from Octo-Lex's state-machine invariants, Steel's lifecycle tools, and Browser Harness's tab ownership; choose adoption only when repeatable evidence beats the existing implementation without broadening System's product purpose.
