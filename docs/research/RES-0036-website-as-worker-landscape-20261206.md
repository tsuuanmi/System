---
id: RES-0036
type: research
status: active
date: 2026-12-06
summary: Dated inventory of website-as-worker bridges, browser infrastructure and lightweight engines, screened for reuse, maintenance and relevance to System.
related: [RES-0030, RES-0037, ADR-0018, ADR-0026]
---

# Website as Worker: reuse and maintenance landscape (2026-12-06)

**Research, not a replacement decision or a shipped feature.** Companion: [RES-0037](RES-0037-website-worker-evaluation-and-adoption.md) (evaluation and adoption gates). Canonical product intent is the [Charter](../requirements/purpose.md), not this inventory. The [stable release gate](../requirements/stability.md) remains unchanged.

## Question and product boundary

Which projects already turn **an authenticated AI website into a task-executing Worker**, or provide robust browser machinery, such that System can reuse their mechanisms rather than build another general-purpose browser controller or LLM gateway?

System's actual goal is **one operator's durable, verified outcomes in Software Development and Scientific Research**, measured primarily as *verified Items merged per operator act*. Website Workers are an **optional execution adapter**, not a product, subscription-to-API resale service, new scheduler, model gateway or second authority. A step result is not accepted merely because the website replied. Artifact IDs, failure/effect semantics, authorization and exact-subject verification remain System-owned.

Distinguish three different problems:
1. **Website as Worker**: System sends a step to an AI website and captures its answer.
2. **Browser as a tool**: an AI agent controls an ordinary website, often through MCP/CDP.
3. **Browser infrastructure**: Chrome/session lifecycle, limits, remote control, profiles and observability.

A project solving (2) or (3) does **not** by itself implement (1). An HTTP endpoint marketed as OpenAI-compatible does not prove semantic parity with a real API.

## Current System baseline — read before proposing changes

On System's **dev** branch on 2026-12-06, [ADR-0026](../decisions/ADR-0026-website-workers-are-a-ui-map-and-a-tab.md) is already accepted. The actual implementation in [runtime-web](../../packages/runtime-web/README.md), [session.ts](../../packages/runtime-web/src/session.ts), [ask.ts](../../packages/runtime-web/src/ask.ts), [sites.ts](../../packages/runtime-web/src/sites.ts), [site-check.ts](../../packages/runtime-web/src/site-check.ts) and [site-map skill](../../.agents/skills/site-map/SKILL.md) already includes:

- One genuine **headed Chrome on private Xvfb per Account**, one tab per attempt, multiple attempts on an Account via maxConcurrentAttempts; composing is serialized and the active tab is brought forward. It is **not** one Chrome launch per attempt while attempts overlap.
- Site-specific interface bindings in versioned validated YAML/JSON **UI maps**, a site-neutral Procedure engine and an ask shape inspired by the Responses API; no second HTTP gateway is required.
- One signed-in profile and health record per Account, capability-based routing, login/recheck, explicit error categories, screenshots/structural evidence and Work-level verifiers.
- Cancel and unload cleanup, browser death handling, and a canary. Three simultaneous fake-site attempts were measured; the acceptable **live** per-Site concurrency and 5/10-attempt memory budget were *not* established by that result.
- A Chrome is stopped after the **last active tab**; **warm idle reuse across separate bursts is NOT shipped**. This was deliberately deferred pending measurements.

**Do not rebuild**: a page pool, generic site adapter, model gateway, scheduler, Work ledger, provider-specific selector code, unreviewed UI-map auto-repair or another browser registry merely because an upstream project has one. First show a missing capability and a failing System experiment. See [evaluation protocol](RES-0037-website-worker-evaluation-and-adoption.md).

## How maintenance signals were collected

GitHub repository metadata queried **2026-12-06**. Columns show approximate stars at collection and **last repository push date (UTC)**, *not necessarily a default-branch source commit*, release, human change, security patch or successful production deployment. Project descriptions and stated features were checked against linked upstream READMEs; key implementation files were inspected where linked below. Stars are discovery signals only.

- **A**: pushed during the last 30 days (since 2026-11-06); inspect *actual commits/releases/issues* before adoption.
- **B**: pushed 31–90 days ago; investigate maintenance and readiness.
- **C**: older than 90 days; reference only until a maintainer/upgrade path is established.
- **U**: activity not reliably checked; no claim of maintenance.
- Licenses are GitHub API SPDX metadata, **not a legal/compliance audit**; `?` means unknown/NOASSERTION. Verify LICENSE, subpackages, contributions and transitive dependencies before copying code.

### A. Direct website-to-worker, website-to-API and provider bridges

| Project (source) | Stars; last push; activity | What exists / what System could learn | Decision for System |
|---|---|---|---|
| [Octo-Lex/ChatGPT-Web2API](https://github.com/Octo-Lex/ChatGPT-Web2API) (MIT) | 103; 2026-11-21; A | CDP, owned tabs, per-tab locking, session-affine MCP driver pool, lease history, account throttle breaker, recovery tests. [Pool source](https://github.com/Octo-Lex/ChatGPT-Web2API/blob/master/src/chatgpt_web2api/mcp_driver_pool.py). | **Deep read** for invariants/negative tests; do not import another pool or proxy. |
| [Kirazul/LLMs2API](https://github.com/Kirazul/LLMs2API) (?) | 64; 2025-12-29; C | Playwright, ChatGPT/Claude/DeepSeek/Gemini/Qwen, dynamic page pool with MAX_PAGES=10, idle page TTL. [ChatGPT server](https://github.com/Kirazul/LLMs2API/blob/main/chatgpt/server.js). | Reference benchmark only; async slot creation and waiting require independent race review. |
| [guilhermesilveira/chatgpt-mcp](https://github.com/guilhermesilveira/chatgpt-mcp) (?) | 5; 2026-04-18; C | Patchright, persistent browser login, CDP shared session and serialized mutations. | Study warm browser/session semantics, not dependency candidate yet. |
| [halochamp/MCP-ChatBridge](https://github.com/halochamp/MCP-ChatBridge) (MIT) | 15; 2026-11-06; A | MCP bridge for AI websites, provider adapters and browser lifecycle. | Read adapter/cancel/failure contracts; compare to Site UI maps. |
| [Tzufucius/web-llm-bridge](https://github.com/Tzufucius/web-llm-bridge) (AGPL-3.0) | 2; 2026-08-23; C | Extension/broker pattern for browser-hosted LLM sessions. | Architecture reference only, review AGPL before reuse. |
| [jeffrey-nz/browser-ai-bridge](https://github.com/jeffrey-nz/browser-ai-bridge) (MIT) | 12; 2026-12-05; A | Multi-provider browser-to-API bridge; rapidly changing source. | **Watch** provider normalization, evaluate with Site-map conformance. |
| [sahol3/ai-mcp-extension](https://github.com/sahol3/ai-mcp-extension) (?) | 0; 2026-10-24; B | Extension + MCP to drive signed-in ChatGPT/Gemini tabs. | Experimental alternate transport; no proof of needed gain. |
| [AI-RedCode/Web-LLM-API-Bridge](https://github.com/AI-RedCode/Web-LLM-API-Bridge) (?) | 2; 2026-08-05; C | Local LLM website API bridge. | Discovery only. |
| [0xfunboy/NexGate](https://github.com/0xfunboy/NexGate) (?) | 3; 2026-09-13; B | Local proxy across ChatGPT/Claude/Gemini/Grok; account rotation claims. | Study routing trade-offs, **never** treat rotation as permission to bypass provider limits. |
| [abd84/freellm-gateway](https://github.com/abd84/freellm-gateway) (MIT) | 0; 2026-09-23; B | OpenAI-style gateway across AI websites. | Discovery only; no need for gateway. |
| [carmelobattiato/llmjack](https://github.com/carmelobattiato/llmjack) (Apache-2.0) | 4; 2026-04-25; C | Playwright API bridge for Qwen/DeepSeek/ChatGPT/Claude. | Reference provider error handling. |
| [tibberous/SuperGrok](https://github.com/tibberous/SuperGrok) (?) | 8; 2026-05-12; C | Qt WebEngine desktop shell across web AIs with CLI prompts. | UI comparison only; not an engine replacement. |
| [SamuelHaidu/webllm-proxy](https://github.com/SamuelHaidu/webllm-proxy) (MIT) | 4; 2026-07-16; C | Multi-provider proxy with persistent browser sessions and network capture. | Do not adopt internal protocol interception; extract high-level observability lessons only. |
| [Draivix/chatgpt-gateway](https://github.com/Draivix/chatgpt-gateway) (MIT) | 8; 2026-07-02; C | Browser-extension + local HTTP/WebSocket gateway, one request/tab. | Reference extension transport and explicit single-request limitation. |
| [Nihondo/gpt-worker](https://github.com/Nihondo/gpt-worker) (MIT) | 0; 2026-09-21; B | ChatGPT web as planner/reviewer, local coding agent as executor; Cloudflare relay/dashboard. | Adjacent outcome-delegation model, **not** a drop-in WorkerPort. |
| [bmaltais/ai-bridge](https://github.com/bmaltais/ai-bridge) (?) | 1; 2026-03-24; C | Local Playwright browser session bridge to an API shape. | Discovery only. |
| [ianmadez/browser-agent](https://github.com/ianmadez/browser-agent) (MIT) | 0; 2026-08-02; C | OpenBrowser local extension-assisted website AI interaction. | Discovery only; do not conflate with ntegrals/openbrowser. |
| [nmhuei/gpt](https://github.com/nmhuei/gpt) (unverified) | ?; unverified; U | Search indexed an alleged web-AI gateway/multi-agent toolkit, but the GitHub repository endpoint returned 404 during verification. | **Do not recommend as accessible** without a fresh verified repository. |

### B. Browser-as-tool / extension and multi-agent session systems

| Project (source) | Stars; last push; activity | What to learn; how it differs |
|---|---|---|
| [BillyND/browser-use-bridge (Helmsman)](https://github.com/BillyND/browser-use-bridge) (?) | 1; 2026-11-17; A | Chrome extension, local/cloud MCP, per-agent tab groups, audits and safety boundary. **An AI uses a browser**, rather than browser-hosted AI doing System's step. |
| [browser-use/browser-harness](https://github.com/browser-use/browser-harness) (MIT) | 19,392; 2026-12-06; A | Reuse real authenticated Chrome through CDP and agent-facing tooling; good source for lifecycle/handovers, not a Work controller. |
| [browser-use/browser-use](https://github.com/browser-use/browser-use) (MIT) | 122,865; 2026-12-06; A | Browser agent execution and recovery patterns; compare only if generic web interaction becomes a Work capability. |
| [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser) (Apache-2.0) | 55,709; 2026-12-06; A | Browser CLI for agents, snapshot/action ergonomics; not a signed-in AI provider adapter. |
| [microsoft/playwright-mcp](https://github.com/microsoft/playwright-mcp) (Apache-2.0) | 40,587; 2026-12-01; A | Protocol, action contracts, isolation and output-size controls; evaluate MCP tool surface only if a caller needs it. |
| [ChromeDevTools/chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) (Apache-2.0) | 61,160; 2026-12-03; A | Live browser inspection, tracing and debug; avoid shipping a duplicate devtools suite. |
| [BrowserMCP/mcp](https://github.com/BrowserMCP/mcp) (Apache-2.0) | 7,455; 2026-11-12; A | Extension/browser MCP, compare authenticated user-tab controls. |
| [hangwin/mcp-chrome](https://github.com/hangwin/mcp-chrome) (MIT) | 12,573; 2026-01-06; C | Extension-powered Chrome MCP; popular but GitHub push signal is old. Maintenance check required. |
| [ntegrals/openbrowser](https://github.com/ntegrals/openbrowser) (MIT) | 9,604; 2026-04-02; C | Browser-agent automation framework, not the smaller ianmadez project; compare browser agent interface only. |

### C. Browser infrastructure, engines and supporting standards

| Project (source) | Stars; last push; activity | Reuse potential / limit |
|---|---|---|
| [steel-dev/steel-browser](https://github.com/steel-dev/steel-browser) (Apache-2.0) | 8,069; 2026-12-05; A | Session APIs, CDP, lifecycle cleanup, live debugging, resource controls. **First external infra spike candidate**, only behind optional adapter if measurements justify service overhead. |
| [browserless/browserless](https://github.com/browserless/browserless) (?) | 13,991; 2026-12-04; A | Browser process orchestration, concurrency queues, timeouts, recordings and remote sessions; check self-host licensing/edition before any production dependency. |
| [apify/crawlee](https://github.com/apify/crawlee) (Apache-2.0) | 26,685; 2026-12-06; A | Autoscaled browser pools and request queues for crawling; **not** an authenticated AI website worker. Study resource-aware admission. |
| [Kaliiiiiiiiii-Vinyzu/patchright](https://github.com/Kaliiiiiiiiii-Vinyzu/patchright) (Apache-2.0) | 5,358; 2026-12-02; A | The underlying patched Playwright driver family. Inspect compatibility and version pin before swapping runtime engine. |
| [microsoft/playwright](https://github.com/microsoft/playwright) (Apache-2.0) | 101,929; 2026-12-06; A | Canonical browser contexts, lifecycle semantics and test tooling; System already uses a Patchright-derived core. |
| [puppeteer/puppeteer](https://github.com/puppeteer/puppeteer) (Apache-2.0) | 95,947; 2026-12-06; A | Chrome CDP primitives and process management, but migrating driver APIs incurs real compatibility cost. |
| [lightpanda-io/browser](https://github.com/lightpanda-io/browser) (AGPL-3.0) | 42,919; 2026-12-06; A | Lightweight Zig, headless, CDP-compatible ambition; **not equivalent to headed Chrome or a proven authenticated AI-site session**. Inspect license before code adoption. |
| [lexmount/moli](https://github.com/lexmount/moli) (Apache-2.0) | 24,935; 2026-12-06; A | Lightweight Rust browser/CDP; candidates for **separate generic browse/extraction workload**, not an automatic replacement of ADR-0026's headed Chrome. |
| [cloudflare/kitesurf](https://github.com/cloudflare/kitesurf) (Apache-2.0) | 2,801; 2026-12-06; A | Experimental engine targeting Cloudflare Workers and stateless execution; interesting design, not drop-in persistent Xvfb account profile. |
| [berriai/litellm](https://github.com/BerriAI/litellm) (?) | 64,581; 2026-12-06; A | Model/API gateway for *authorized APIs*, not website DOM automation. **Prefer integration over building a new gateway if routing external APIs is actually required.** |

## Upstream source-level findings worth keeping

1. **ChatGPT-Web2API**: [`mcp_driver_pool.py`](https://github.com/Octo-Lex/ChatGPT-Web2API/blob/master/src/chatgpt_web2api/mcp_driver_pool.py) has lazy session-affine driver slots, call locks, an account-wide throttle breaker, lease records and explicit PENDING -> ACTIVE -> CLOSING -> DISOWNED lifecycle. Closing still counts toward capacity. Its MCP pool is **experimental, default off**, with conservative default size 2; the README explicitly warns that sharing a browser does not increase account quota. Source inspected at [497527d](https://github.com/Octo-Lex/ChatGPT-Web2API/tree/497527dceabfa3f95961e23c291e618c5570f1ac). System already has account-scoped BrowserSession, so **borrow tests and failure invariants, not the whole pool**.
2. **LLMs2API**: [`chatgpt/server.js`](https://github.com/Kirazul/LLMs2API/blob/main/chatgpt/server.js) holds a busy/idle page array, maximum pages and 60-second idle eviction. It has an async check-then-create path (and polling waiters); maximum concurrent *requests* in its README is **not measured proof** of strict hard-cap behavior in a simultaneous race. Read at [cc0e1b4](https://github.com/Kirazul/LLMs2API/tree/cc0e1b4d0bf7d1c426567bf9bb860afa46ef7287). Good for a negative concurrency test, not a ready-made admission controller.
3. **chatgpt-mcp**: Patchright and shared CDP illustrate browser persistence between turns; System explicitly closes its Chrome when the final active tab exits. Read at [5316b39](https://github.com/guilhermesilveira/chatgpt-mcp/tree/5316b393a1cef175ee850b4519e6d3cfc346459e). Warm idle Chrome is a **candidate experiment**, not an assumed win: idle memory and stale authentication may outweigh launch savings.
4. **Steel**: real session/browser management and inspection [at 315502d](https://github.com/steel-dev/steel-browser/tree/315502dfb8d0274248fd34205d2776f7776e3661). Compare a *single optional transport adapter* rather than migrating System's durable Work/session authority to Steel. More infrastructure is not automatically less memory.
5. **Browser Harness / Helmsman**: useful tab ownership, authenticated browser handover and multi-client isolation examples. They let agents *operate websites*; a Site doing model inference for System remains a different contract.

## Maintenance and production-dependency decision rules

- **Deep implementation read now**: Octo-Lex pool and negative tests; System's own session and tests; Steel lifecycle; Browser Harness tab isolation. Read the upstream pinned SHA and reproduce one failure locally before promoting an abstraction.
- **Watch actively maintained candidates**: jeffrey-nz bridge, MCP-ChatBridge, Browser Use, agent-browser, Playwright MCP, CDP MCP, Moli, Lightpanda and Kitesurf. Their frequent GitHub pushes are not evidence of compatible production behavior.
- **Reference only**: older or tiny projects without sustained tests/releases, even if their README is attractive. Never use star count as the acceptance test.
- **Before taking code**: verify explicit license, dependency licensing, maintainer response, security posture and interface stability; AGPL projects require special legal review and unknown-license repositories are not source-copy candidates.
- **No policy circumvention as a feature**: official API/provider-approved integration is the preferred channel wherever available. Website login is a credential; no copying sessions across Accounts, circumventing challenges, rotating accounts to evade limits, private endpoint replay, or automatic resends after an uncertain side effect. OpenAI's [personal Terms of Use, effective 2026-01-01](https://openai.com/policies/terms-of-use/) prohibit automatic/programmatic extraction of Output and bypassing restrictions. Assess the specific provider agreement and authorization **before live tests**; publishing code does not imply permission to use a website this way.

## Where to look next

**Implement nothing from this list based only on README claims.** Run the [RES-0037](RES-0037-website-worker-evaluation-and-adoption.md) baseline against actual System browser sessions and the already-implemented ADR-0026. Keep the Charter and stable gate authoritative; a justified change goes through a separate decision and a measured rollout.
