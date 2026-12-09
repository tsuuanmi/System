---
id: ADR-0030
type: decision
status: accepted
date: 2026-12-09
summary: "A CLI Worker's Attempt is given, per repository, the data variables the operator lists in the runtime-cli row's `attemptData`, and each value that is an existing absolute path is bound read-only in its Sandbox; nothing else of the hidden home is shown, and nothing of it is writable."
related: [ADR-0016, ADR-0023]
---

# A Worker reads the operator's data paths, read-only

Settled by the operator on 2026-12-09 (Intent `5665e1e140f9`).

## Context

The Attempt Sandbox ([ADR-0016](ADR-0016-the-gate-is-enforced-by-reachability.md),
[ADR-0023](ADR-0023-the-sandbox-is-dshs-sandbox-local-with-a-local-patch.md)) hides the home and binds back only
what the Runtime needs to run. The checks of a change get the machine's data through the verifiers row's
`checkEnv`, read-only unless named in `checkWritable`. A Worker gets none of it.

On 2026-12-08 two DNA Works failed at `implement`. In both, the Worker finished the code and reported itself
blocked, because the HCLS panel and truth and the regress manifest under `~/workspaces/DNA/results` were not
there:

- work:391766a8 (forensic);
- work:edbf3f3e (bg-ship).

Scientific Research is a primary use case (Charter 14), and its Workers must run on real data.

## Decision

1. The runtime-cli row takes `attemptData`, a map from a repository's absolute path to the variables an Attempt
   of that repository is given (`{ NAME: value }`, the form of `checkEnv`).
2. An Attempt whose Task's base is that repository gets those variables. Each value that is an existing absolute
   path is bound read-only in its Sandbox. Nothing is bound writable, and nothing else of the hidden home is
   shown.
3. Only the operator grants it, in the Host profile. Neither a repository file nor a Worker can widen it. An
   Attempt of another repository gets nothing.

## Consequences

- An Item may ask its Worker to run an evaluation on the configured data and report the numbers.
- A path the operator lists is readable by every Worker attempt of that repository. The operator lists only data
  the repository's Workers may see.
- Output still goes to the Attempt's own workspace. Writing to a shared results directory stays with the checks
  (`checkWritable`) or the caller.
