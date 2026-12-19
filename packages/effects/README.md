# Effects

Status: Planned.

## Responsibilities

- Apply only authorized external changes with a stable operation ID and exact subject.
- Reconcile uncertain outcomes by reading the destination. Retry a proven absent effect only while it remains authorized.
- Update an integration target only to the exact checked candidate and only while its expected base still matches.

## Boundary

The Work controller records intent and outcome. Policy grants authority; verifiers issue Verdicts. An effect receipt is not a Verdict, and Workers do not need general publication credentials.

## First acceptance check

Use a disposable remote that applies an update but drops its reply. Recover the outcome and confirm exactly one mutation under the same operation ID. Refuse an update when the base changes or the Approval names another subject.

[Component boundaries](../../docs/architecture/component-boundaries.md)
