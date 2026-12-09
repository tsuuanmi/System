---
id: ADR-0031
type: decision
status: accepted
date: 2026-12-09
summary: "Every failed web attempt records its failure fields. A Site that did not show the sent prompt or did not finish its answer is an Outside failure of cause `site`, run again on another Account and never resent on the same page; a UI map out of step with its Site is a Process failure (kind `process`), run again on another Provider when the Workflow has one. The two kinds reach readers one release before any producer writes them."
related: [ADR-0029]
---

# A web Site failure is Outside; a stale UI map is Process

Settled by the operator on 2026-12-08 (Intent `3dd87b4431a0`).

## Context

On 2026-12-08 the web canary's Gemini Account failed twice with `send outcome unknown: not resent`. The Site
did not show the sent prompt within the send's wait. `work report` counted both as `unrecorded`, a class the
GLOSSARY keeps for records written before the failure fields existed, so the Recurring Failure Rate could not see
them. The web Worker wrote fields only for a quota, a sign-in wall or a challenge, and a text the Site did not take.
Every other code said nothing.

Two existing classes were near, and neither fit:

- `slow-host` (the kind `timeout`): the Host was not slow; the Site was.
- `adapter`: an Outside cause for a Worker that cannot start on one Account (agyf-1). A UI map out of step is
  System's own map doing the wrong thing, which the GLOSSARY calls a Process failure.

## Decision

1. Every failed web attempt records its failure fields. A failure written after the fields without them is a defect of
   its producer.
2. A Site that did not show the sent prompt (`send_unknown`) or did not finish its answer is an Outside failure of the
   new kind `site`. The step runs again on another Account. It is never resent on the same page, because it may have
   been sent. It does not count toward a Pass's two-failed-Works rule.
3. A UI map out of step with its Site (`ui_drift`) is a Process failure of the new kind `process`, with the code as its
   `cause`. Another Account of the same Site has the same map, so the step runs again on another Provider when the
   Workflow allows one. Otherwise the Work fails, and the report counts it as a Process failure.
4. `failure@1` readers accept `site` and `process` one release before any producer writes them (N-1: the release
   before reads every record the new one writes).
5. The GLOSSARY separates "a Worker that cannot start on one Account" (Outside) from "an adapter that does the wrong
   thing" (Process).

## Consequences

- A recurring Site failure shows in `work report` like any other Outside cause.
- Three Items carry it out in order: the readers (`wfail-1`), the web Worker's fields (`wfail-2`, submitted once
  `wfail-1` is released), and the other-Provider run of a `process` failure (`wfail-3`).
- `failed` ("anything else") has no class yet: its cause is not known, and no kind claims it.
