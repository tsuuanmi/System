---
id: RES-0005
type: research
status: concluded
date: 2026-12-17
summary: Historical Host measurements and negative results that narrow the next performance investigations
related: [ADR-0003]
---

# Host measurements and scheduled research

This is evidence from one predecessor Host and named observation windows. These are not service levels, general performance claims, or measurements of the rebuilt repository.

| Window | Observed | Candidate only |
| --- | --- | --- |
| Python workspaces, Dec 12 | Two heavy-lock-file Attempts each timed out after 120 min. Across 12 heavy-repo Attempts, 8 ran install at least three times; among 83 Attempts for another Python repo, none did. A prepared offline environment ran the import check in 0.4 s; frozen setup with a writable cache took 3.2 s in the probe. | Host prepares a pinned environment via approved repository setup, then supplies the environment rather than writable shared cache to the Worker. Test on clean and warm hosts; quantify setup, cross-volume copies and whether tests still fail correctly on the base. |
| Artifact store and child launch, Dec 12 | At 2,471 stored Works, resident memory was 803 MiB. Check-run records accounted for 99.6 MiB, roughly 74% of Artifact JSON bytes. Starting a trivial child in a controlled process was 3.7 ms at 53 MiB parent RSS vs 33.4 ms at 807 MiB. | Measure cold startup and replay; separate large output bytes from record metadata via existing immutable blobs if justified. Do not prune evidence still needed for recovery. |
| Scheduled development, Nov 18–28 | 8 of 11 starts had no Ready Item, two carried planned work, and one reported success without carrying any. | Track what was actually admitted and verified; a timer firing or an empty passing batch is not throughput. |
| Scheduled research, Dec 15–17 | 14 of 15 scheduled question runs succeeded but produced no new Item at triage; a repeated question reused the same evidence. Ten of 13 non-pass citation verdicts were for explicitly partial responses. | Deduplicate inputs and surface missing evidence, not more suggestions. Decide whether completion expectations match the verifier before changing it. The observed correlation does not establish why a model returned partial. |

The Dec 12 overnight package sweep used six reviews, five external study lanes and twenty local prototypes. A prototype/review is not a merge or a real deployment. One suspected release-read performance problem was rejected after individual reads of all 2,753 Work records took 0.77 s total in the later Dec 14 triage. Other guesses were covered, not measured or only diagnostic. A confirmed regression or independently reproducible evidence should precede an implementation Item.

## Source snapshots

- [Scheduled session observations](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0022-dsh-plugins-cli-driving-and-the-scheduled-session.md#L189-L203)
- [overnight package sweep](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0048-package-review-20261212.md#L12-L33)
- [Python environment measurements](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0054-attempt-environment-python-repository.md#L10-L65)
- [Host memory and spawn timing](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0055-host-memory-and-spawn-cost.md#L13-L46)
- [research schedule triage](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/research/RES-0056-scheduled-research-findings.md#L29-L47)
