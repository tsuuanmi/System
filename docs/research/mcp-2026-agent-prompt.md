# Local Agent Prompt — complete MCP 2026 research PR #1027

You are working in `tsuuanmi/System`. Review and finish draft PR https://github.com/tsuuanmi/System/pull/1027 on branch `research/mcp-2026-07-28-architecture-review`.

## Mission
Produce a **source-anchored, evidence-backed, research-only** MCP 2026-07-28 assessment and practical migration decision for System. Do not implement runtime changes, create packages, rewrite product charter, or expand stable-release scope. System is the gate and ledger: Work persists, Workers change, humans govern. Primary domains: Software Development and Scientific Research. Everything Is A Plugin means independent capability contracts, not maximum package count.

## Read first, in order
1. `AGENTS.md`, `docs/README.md`, `docs/governance/documentation.md`, `docs/requirements/purpose.md`, `docs/requirements/stability.md`
2. `docs/architecture/control-plane.md`, `docs/architecture/plugin-composition-principles.md`, `docs/architecture/artifact-verification.md`, `docs/architecture/host.md`, `docs/architecture/work-record.md`
3. `docs/research/mcp-2026-07-28-system-assessment.md` and `docs/research/mcp-2026-source-audit.md`
4. `packages/mcp/{package.json,README.md,src/mcp.ts,bin/mcp-front.mjs}`, `scripts/mcp-probe.mjs`, `packages/mcp/tests/`, `packages/testing/smoke/`, `packages/host-protocol/`.
5. Official 2026-07-28 specification/changelog, server/discover, Tasks SEP-2663, current SDK v2 migration documentation and conformance tool. Cite exact URLs and pinned tags/commits.

## Required tasks
A. Inspect entire MCP code, tests, CLI parity and Host retry/receipt logic. Build an exact file:line or path+verbatim-anchor gap matrix: protocol requirement, current behavior, proof, status (implemented/partial/missing/unknown), impact, priority, proposed change, acceptance test.
B. Correct any inaccuracies in existing research. In particular: Tasks extension requires client capability for task handles; server/discover is mandatory for servers but optional for clients; Events is beta/experimental; avoid treating deprecated MCP Roots/Sampling/Logging as deprecated System capabilities.
C. Detail modern 2026 wire envelopes: per-request _meta, version negotiation, discovery, required resultType, MRTR, Tasks, cacheScope/ttlMs, subscriptions/listen, trace context, structured outputs, routing headers, OAuth issuer security. Distinguish MUST, SHOULD, MAY and extension status.
D. Analyze mcp-front replay on child swap and system update: request IDs, commandId receipt durability, duplicate writes, unknown outcome, backpressure, notification ordering, legacy vs modern behavior. Propose safety invariants and negative tests; **do not change implementation**.
E. Compare SDK v1.32.2 to current official SDK v2 migration path; verify APIs from actual upstream documentation, not guesses. Consider version-aware adapter vs in-place migration vs deferral.
F. Assess adoption ROI: baseline metrics to measure (1/5/10 concurrent Works, RSS, latency, cache hit, tool context tokens, failure recovery, evidence coverage); quantify only if measured.
G. Map external Tasks to existing Work without second scheduler; MRTR to existing human approval; structured outputs to Artifact-ID/verifier contracts; plugin capabilities to DSH composition.
H. Draft bounded follow-up implementation Items only where evidence supports them. Each must have exact Anchor, scope, tests, rollback, dependency, and done criteria. Keep research separate from implementation.
I. Run documentation lint/checks and relevant existing tests where feasible. Report commands, outcomes and environmental blockers honestly. Do not claim modern MCP conformance unless actually run.

## Deliverables
- Expand the research doc with requirement-level gap matrix and source citations.
- Expand the source audit with exact implementation evidence and test inventory.
- Add a decision/ROI matrix, protocol compatibility test plan and threat model (either within existing research docs or additional well-indexed docs per governance).
- Update `docs/research/README.md` only if governance requires.
- Update PR description with findings, open questions, measurements, test evidence and implementation recommendation.
- Leave PR as draft if any research acceptance criterion remains unverified.

## Hard constraints
No runtime edits; no speculative new architecture; no silent protocol assumptions; no duplicate task scheduler, plugin host or evidence store. Do not overwrite concurrent changes. Preserve product stable gate. A successful research result may recommend **no migration yet**.

## Final response format
1. Executive findings (confirmed vs unknown)
2. Source-level compatibility matrix and top 5 risks
3. Adopt / defer / reject decisions with ROI rationale
4. Tests actually run and outcomes
5. Files changed and PR link
6. Next bounded implementation PR(s), or no-go
