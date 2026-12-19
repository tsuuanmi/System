---
id: RES-0005
type: research
status: active
summary: "Define trials for setup, state size, startup and unattended usefulness."
related: [ADR-0003, operations/execution-and-portability]
---

# Host Performance and Scheduled Work

## Question

Does environment setup, state recovery, Worker startup or task selection limit useful unattended Work?

## Approach

| Hypothesis | Controlled trial |
| --- | --- |
| Setup dominates an Attempt | Hold dependency inputs and isolation fixed. Compare per-Attempt setup with a prepared environment on clean and warm Hosts. Report setup, copies, cache misses and end-to-end time. Include a seeded behavioral failure. |
| Record size hurts responsiveness | Vary record count and evidence bytes independently. Measure peak memory, startup, individual lookup, replay and child-launch latency. Separate large payloads from frequently read metadata only if it improves results without losing evidence. |
| Timer counts overstate usefulness | Record fires, no-ready-work cases, admissions, holds and verified outcomes separately. Include repeated questions, partial evidence and negative findings. Compare unique verified results and operator time. |

## Evaluation

Pin hardware limits, toolchain and fixtures. Report sample size, cold or warm state, p50/p95 and skips. Change one variable per comparison. Require a reproducible regression or a measurable missing outcome before opening implementation work.
