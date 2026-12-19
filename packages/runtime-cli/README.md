# CLI Runtime

Status: Planned.

## Responsibilities

- Map supported provider CLI capabilities, invocation, progress and results to the Worker contract.
- Use only explicitly authorized Accounts and distinguish unavailable, limited and unknown resource status.

## Boundary

Owns CLI-specific adaptation, not Account selection policy, attempt isolation, or verification. Provider sign-in stays in its supported authorization flow. CLI output is not a Verdict.

## First acceptance check

Use a fixture CLI with no network or live credentials. Check that missing authorization stops before invocation, an unknown quota is not reported as exhaustion, and a valid result retains the selected Account and Attempt identity without exposing secrets.

See [Component boundaries](../../docs/architecture/component-boundaries.md).
