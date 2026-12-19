---
id: RES-0006
type: research
status: active
date: 2026-12-15
summary: What exact-subject checks, citation matching and model review do and do not prove
related: [ADR-0005, requirements/stability]
---

# Verification evidence and its limits

**Finding:** A passing Verdict means the required configured criteria passed for the exact checked subject. It does not prove that the criteria were sufficient, that another commit is equivalent, or that the original goal was satisfied. Keep approval, criteria, target and evidence identity separate from Worker claims.

## Evidence from the predecessor

- The historical source/test review found the criteria pinned at admission; changed verifier versions rejected judgement; no selected checks were inconclusive for v2. This does not prove that a selected command ran on the right environment or tested the intended behaviour. Fake Workers test orchestration and restart semantics; use a real Host and disposable fixtures for claims about delivery or environment.
- The Dec 3 review labelled 25 escaped defects; 10 involved fake/real mismatch and five involved which checks actually ran. The Dec 15 review of 51 records found event/path selection in 11 and specification gaps in 15 primary classifications under its revised scheme. These are sampled records with one reader's labels, not comparable incident rates.
- A Nov 26 model replay found 0 of 2 target causes for each runtime. A separate Dec 15 shadow review found 10 of 10 selected known causes, with one false alarm in that group; ten controls with no recorded defect were not proven clean. The scopes and samples differ. Neither measures general recall or supports delegating acceptance to a model.
- Citation checks verified recorded identifiers, source readability and quote match. A present quote can still contradict the claim; passages being accessible does not establish sufficiency, factual correctness or scientific reproducibility.

## Practical next experiment

Use known negative cases and fixed criteria before testing a proposed check. Prove a behavioural defect fails at the baseline and the fix passes on the exact target, preserve coverage against regressions, and distinguish PR and merge/release selection. For a research report, assess claim support independently; for a computed result, use a manifest with pinned inputs, method, environment and permitted evidence, plus an independent rerun where appropriate. Represent missing/inconclusive evidence as such. In small evaluations require every case to report its source, criteria and missing evidence, with no erroneous promotion to accepted; report scope and sample limits.

Model critics may flag issues or propose tests. Keep them advisory unless independent evaluation justifies a bounded policy; no model-generated finding can replace a deterministic acceptance criterion or operator authority.

## Source snapshots

- [verification scope and source audit](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0057-verification-research.md#L61-L102)
- [escaped defect sample](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0057-verification-research.md#L245-L268)
- [shadow review counts and sampling limits](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0057-verification-research.md#L627-L651)
- [citation scope](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0057-verification-research.md#L653-L676)
