---
id: ADR-0028
type: decision
status: accepted
date: 2026-12-08
summary: "The Host verifies again, once, a Work held on an inconclusive verdict when the check environment (the verifier's Config and the System release) changed after that verdict; every other verify-again stays a human's act, and a Work is never verified again twice in one environment."
related: [ADR-0013, ADR-0016, ADR-0027]
---

# The Host verifies again when the check environment changed

Settled by the operator on 2026-12-08 (Intent `09e4ca9fa9b5`, its decision 6), to cut the operator acts the checks
Sandbox's first real use cost.

## Context

On 2026-12-08 the checks Sandbox (ADR-0016) met DNA's checks. Paths the Sandbox kept read-only, a shared
`CARGO_TARGET_DIR` and stale advisories held Works on `inconclusive` verdicts. Each was fixed in the Host's profile or
in a release, and the Host restarted. The verdicts did not change: the operator then had to type
`system work retry <work> --step ship.checks` and a confirmation for each Work, about a dozen times in one day.

[ADR-0013](ADR-0013-models-decide-what-to-try.md) keeps "only a human verifies again", so that no agent keeps the
luckiest of several runs. A changed environment is not luck: the verdict was taken under a configuration that is gone.

## Decision

1. A verify step's verdict records the environment it was taken in: a digest of its verifier's Config and of the
   System release the Host runs.
2. When the Host starts, it verifies again each Work held on an `inconclusive` verdict whose environment differs from
   its verifier's current one. It does so once per environment, as a `host` caller, with the reason recorded.
3. Every other verify-again stays the operator's, on the operator socket with a terminal confirmation. Nothing is
   verified again on a timer, on a failure or until it passes.

## Consequences

- A fix to the profile or the checks reaches the Works it held at the next start, with no operator act.
- A held Work whose environment did not change still waits for the operator; `fail` and `error` verdicts are not
  touched.
- Records stored before decision 1 have no environment and count as another one: each held Work of then is verified
  again once.
