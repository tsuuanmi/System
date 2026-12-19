# Host Protocol

Status: Planned.

## Responsibilities

- Define typed caller requests, results and errors shared by the CLI and MCP.
- Carry request identity and recovery information across connections.

## Boundary

The protocol defines how callers reach the Host, not the Host's lifecycle,
Work state or authorization policy. A caller's identity claim is not proof
of authority.

## First acceptance check

Round-trip a Work read through a client and server using the same schema.
An invalid request returns a typed error; an unprivileged approval request
is denied without adding an Approval to the Work record.

[Component boundaries](../../docs/architecture/component-boundaries.md)
