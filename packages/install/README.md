# Install and Release Switching

Status: Planned.

## Responsibilities

- Stage a release pinned to an exact commit, check startup compatibility and
  coordinate release switching with the Host's drain and readiness checks.
- Record the attempted switch and post-install result. Retain the previous
  release and keep installed code separate from durable Work and evidence.

## Boundary

Install neither grants release authority nor owns Work or Artifact state.
Rollback switches code only after compatibility is established; it does not
restore a database, rewrite records, or drop evidence to make a release fit.

## First acceptance check

On a disposable Host with an existing Work and its evidence, fail the
candidate's post-install check. Verify the previous release is active, the
failure is reported, and the original Work, Artifact and Verdict are unchanged
and readable. If rollback is incompatible, report it without mutating state.

[Component boundaries](../../docs/architecture/component-boundaries.md)
