# System Bundle

**Status: Planned.**

## Responsibilities

- Wire the configured storage, Work controller and adapters to their declared interfaces.
- Declare which components are required, which are optional, and what each one depends on.
- Make the effective composition inspectable. An optional adapter starts only when enabled and its dependencies are available.

## Boundary

Composition selects implementations. Each component owns its behavior; the bundle does not admit Work, evaluate evidence, grant permissions or register test substitutes in a production configuration.

## First acceptance check

Start an isolated Host with the minimal configuration. Confirm that only the declared components load and an optional adapter stays inactive. Remove a required dependency and verify that startup names it and refuses to admit Work.

[Component boundaries](../../docs/architecture/component-boundaries.md)
