---
id: ADR-0006
type: decision
status: proposed
summary: "Keep provider-specific execution and Account state behind capability contracts."
related: [architecture/modules, operations/execution-and-portability, RES-0007]
---

# Use one Worker registry for replaceable runtimes

## Context

v1's CLI and optional browser adapters shared a registry without sharing Account state. Whole-home reuse could expose earlier Attempts, and shared browser profiles constrained safe parallelism.

## Proposed decision

Register eligibility, readiness and capacity through one Worker contract. Runtimes own their authorized credentials, health and concurrency; sign-in and recheck are explicit optional operations. A caller reports unsupported or unavailable rather than reaching into a runtime's private state.

Prefer supported APIs or SDKs. Use only authorized accounts and provider-supported interfaces. Do not expose full operator or agent homes to an Attempt; record runtime and Account references without storing secrets in results. An optional permitted browser adapter keeps versioned site bindings and distinguishes site outages, auth loss and map drift. Stop on auth or challenge failures.

Isolate Attempt outputs. Coordinate changes to shared settings. Reconcile a possibly delivered request before repeating it.

### Failure classes and shadow checks

Record provider unavailability separately from adapter drift or process failure. Retry only confirmed-safe transient failures within policy. Never retry an unknown send blindly or rotate Accounts to work around an automation restriction or lock. Compare any new supported read path against the same authorized results in shadow: completeness, match rate and terminal evidence, not speed alone. Treat an unexplained mismatch as a failure.

v1's historical Gemini shadow trial decoded only 1 of 17 attempts, and that result did not match. It did not establish a faster reliable path. Do not adopt private protocols, unsupported session interfaces or response extraction.

## Consequences

Verify provider-neutral mechanics with fixtures and real provider behavior separately with opt-in canaries. Raise concurrency only when measured outcomes support it. An Account or runtime can be replaced without moving the Work ledger.

## v1 sources

- [v1 ADR-0005](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0005-subscription-tokens-for-workers.md)
- [v1 ADR-0018](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0018-runtimes-plug-into-the-worker-registry.md)
- [v1 ADR-0026](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0026-website-workers-are-a-ui-map-and-a-tab.md)

- [ADR-0031 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0031-a-web-site-failure-is-outside-a-stale-ui-map-is-process.md)
- [ADR-0051 v1](https://github.com/tsuuanmi/system-version-1/blob/c6276472250943b02559ebc272e10f0f01c4a3fd/docs/decisions/ADR-0051-a-website-account-may-answer-without-driving-the-page.md)
