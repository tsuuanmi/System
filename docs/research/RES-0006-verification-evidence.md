---
id: RES-0006
type: research
status: active
summary: "Identify which claims a passing check can and cannot support."
related: [ADR-0005, requirements/stability]
---

# Verification Evidence

## Question

How can a passing check miss a defect or overstate a finding?

## Approach

A Verdict applies to its exact subject and criteria. Keep the subject, criteria, environment, approval and Worker summary separate. A substitute Worker can prove control flow; use a real Host with disposable fixtures for environment and delivery claims. Check event/path selection and unexpected empty check sets.

A readable source or quotation is weaker than evidence supporting the claim. For analysis, identify method, environment, allowed evidence and pinned inputs, and independently rerun where appropriate. Missing or inconclusive evidence for a required criterion must not yield a pass; distinguish optional observations and checks not selected by the pinned policy.

## Evaluation

Use fixed criteria and known negative cases: changed subject, missing evidence, a passage that contradicts the claim and a harmless control. Confirm failure for the intended reason, then acceptance on the exact justified candidate without weakening the check. Compare selected checks across event tiers and report misses and false alarms with denominators. Model critics may suggest issues or checks, not replace required evidence.
