# Architecture

This area owns responsibility boundaries, invariants and data flow.
It does not specify a future package tree or claim an implementation.

- [Control plane](control-plane.md): who may submit, execute, verify
  and publish Work; durable state, crash recovery and replaceable seams.

Read the [Product charter](../requirements/purpose.md) for why these
boundaries exist. Source-local APIs and operational runbooks should be
documented with their actual owners when those components exist.

- [Module boundaries](modules.md): responsibilities to retain without importing the old package layout.
