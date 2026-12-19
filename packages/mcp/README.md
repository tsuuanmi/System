# Model Context Protocol Adapter

Status: Planned.

## Responsibilities

- Present the shared caller operations as typed tools using the official MCP SDK.
- Expose Work and Item reads, complete event pages, and Work-backed Tasks when
  the client supports them.

## Boundary

MCP presents Work, not a separate task store or source of authority.
Privileged actions require an authorized operator decision bound to the
exact subject. The adapter never handles provider secrets in model context.

## First acceptance check

From a supported MCP client, reconnect and read the same Work ID, its held
reason, and a complete event page. Continue from the returned sequence
without losing an event or submitting new Work.

[Component boundaries](../../docs/architecture/component-boundaries.md)
