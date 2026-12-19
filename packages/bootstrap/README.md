# Repository Bootstrap

Status: Planned.

## Responsibilities

- Inspect a repository's integration ref, required tools and configured checks.
- Produce a read-only readiness report and, when possible, a draft check plan.
  Distinguish setup, verifiable checks and CI steps that cannot be translated.

## Boundary

Bootstrap does not create branches, edit files, execute repository code, or
approve or activate policy. The authorized operator reviews the draft and
uses the policy boundary to activate it.

## First acceptance check

Inspect a fixture with a missing integration ref, one plain check and one
conditional CI step. Report each separately, then prove the working tree,
refs and effective policy did not change.

[Component boundaries](../../docs/architecture/component-boundaries.md)
