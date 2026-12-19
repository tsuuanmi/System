---
id: RES-0007
type: research
status: active
date: 2026-12-16
summary: A historical transport comparison and a controlled benchmark for authorized official alternatives
related: [ADR-0006, operations/execution-and-portability]
---

# Research runtime benchmark

**Verdict:** There is no measured official API winner. Predecessor routing selected capable Workers without making two transports equivalent. [PR #1431](https://github.com/tsuuanmi/system-version-1/pull/1431) changed capability checks and recorded requested model information in System v1. It did not prove on-Host parity, served model identity or speed. Record requested and observed identity separately and keep unknown facts unknown. Never use private endpoints or credentials to work around provider restrictions.

## Historical measurement only

The Dec 16 retrospective used 912 stored research Attempts. Timings below are **successful Attempts**, acceptance uses the individual Attempt output's configured checks and is not independent factual grading.

| Predecessor runtime | Attempts | Succeeded | Accepted | Total p50 / p95 | Mean browser overhead share |
| --- | ---: | ---: | ---: | ---: | ---: |
| ChatGPT website | 545 | 91.9% | 86.1% | 39.8 / 72.0 s | 62% |
| Gemini website | 251 | 92.4% | 85.3% | 29.5 / 61.4 s | 54% |
| Claude Code CLI | 116 | 99.1% | 88.8% | 56.2 / 164.5 s | Not recorded |

Browser overhead was defined as time outside waiting for an answer. It is not the exact amount an API would save; job mix, dates and retry semantics differed. Nineteen of 28 missing-output observations traced to how the page presented output; others were service errors or refusals, so removing the transport would not eliminate every failure. No new work or official API experiment was performed in the retrospective.

## Compare only authorized paths

Start with permission and data handling: retain only what the provider officially permits and what users have authorized. If the permitted data cannot support an immutable, independently checkable result, reject that path regardless of speed. A compatible wire shape does not imply official or equivalent research, citations or structured output.

Freeze questions, difficulty strata, permitted accounts, concurrency, budget, stop rules and verifiers up front. First compare official transports within one provider on paired questions; separately measure end-to-end Work utility at a fixed budget. Retain failures and partial responses in the denominator. Use blinded claim support, completeness and correctness grading against predeclared criteria. Report accepted Work rate, independently verified answers per hour and dollar, p50/p95, operator effort and uncertainty. Stop on a policy, provenance or authority failure; do not generalize from one runtime, one account, or a small retrospective.

## Source snapshots

- [archived capability audit and evidence status](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0064-hybrid-research-runtime-r0.md#L10-L66)
- [historical runtime data and tabulation](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0065-api-versus-browser-research.md#L67-L83)
