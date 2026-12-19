# Attempt Execution

Status: Planned.

## Responsibilities

- Run one Attempt in an isolated workspace from pinned inputs.
- Enforce cancellation and time limits, bound and redact diagnostics, and capture recoverable outputs.

## Boundary

Owns shared execution mechanics, not provider sign-in, Work scheduling, or acceptance. Adapters supply invocation details; the Work controller owns retry decisions.

## First acceptance check

Cancel a fixture process with a running child after it writes a declared output. Check that both processes stop, the captured output remains attributed to the Attempt, the base checkout is unchanged, and diagnostic output omits secret values.

See [Component boundaries](../../docs/architecture/component-boundaries.md).
