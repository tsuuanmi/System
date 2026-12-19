# Web Runtime

Status: Planned.

## Responsibilities

- Provide optional browser-backed execution where the service explicitly supports the intended use.
- Keep authorized browser sessions isolated and return typed output or a clear unavailable status.

## Boundary

Owns browser-specific interaction, not Work state, permissions, or durable credentials. Core and CLI execution must not depend on a browser. Unsupported use, missing consent and expired sessions are stop conditions.

## First acceptance check

Use a local fixture site and two authorized test sessions with separate data. Check that neither session can read the other's data, and that an expired session produces no successful output. Run the core path with no browser enabled.

See [Component boundaries](../../docs/architecture/component-boundaries.md).
