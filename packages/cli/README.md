# Command-Line Interface

Status: Planned.

## Responsibilities

- Map terminal input to the shared caller operations.
- Present Work state, evidence references and actionable errors as readable
  output, with structured results for scripts where needed.

## Boundary

The CLI is a thin client. It does not execute Work, own state, grant
authority from terminal presence or define a separate caller contract.

## First acceptance check

Read an existing Work from a terminal and compare its ID, state and
Artifact and Verdict references with the Host response. When the Host is
unavailable, report a clear error and leave the Work record unchanged.

[Component boundaries](../../docs/architecture/component-boundaries.md)
