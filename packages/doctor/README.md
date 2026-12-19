# Host Diagnostics

Status: Planned.

## Responsibilities

- Report required and optional components, effective configuration and
  transport readiness without exposing credentials.
- Distinguish an unavailable probe, a failed probe and a passed probe. An
  authorized integrity scan reports missing or unreadable evidence separately.

## Boundary

Doctor diagnoses; it does not change profiles, repair records, authorize
policy or report a Work as verified. A storage write/read probe uses a
disposable record in an isolated diagnostics namespace and reports cleanup
failure.

## First acceptance check

Use a disposable Host with a disabled optional component and a storage
backend that returns the wrong probe value. Report the component as disabled
and storage as failed; prove no Work or Artifact record changed.

[Component boundaries](../../docs/architecture/component-boundaries.md)
