---
id: RES-0007
type: research
status: active
summary: "Compare supported execution paths on paired questions and independently verified utility."
related: [ADR-0006, operations/execution-and-portability]
---

# Research Runtime Benchmark

## Question

Which authorized research execution path yields more independently verified results at a fixed budget?

## Approach

Use supported APIs, SDKs or CLIs within provider limits and the approved data boundary. Consider a browser path only when expressly permitted. Record the requested and reported model, runtime and data-handling policy separately. Do not infer capability equivalence from a compatible response shape or fill unknown usage with estimates presented as facts.

## Evaluation

Predeclare questions, strata, test accounts, approved budget, concurrency, stop rules and acceptance checks. Pair supported paths within a provider on identical questions; separately compare end-to-end outcomes at a common budget. Measure startup, wait and verification independently. Include partial responses, failures and refusals in the denominator. Grade correctness, completeness and claim support blind to the runtime.

Report accepted Work, verified results per hour and unit cost, p50/p95, operator interventions and uncertainty. Stop on a permissions or provenance failure. Do not claim a ranking before testing.
