# Verifiers

Status: Planned.

## Responsibilities

- Evaluate exact subject Artifacts against pinned, versioned criteria.
- Return a structured outcome with subject, criteria and evidence references,
  including check conditions needed to interpret the result. Missing or
  unusable evidence cannot pass.

## Boundary

Verifiers assess evidence; the Work controller binds the authoritative
Verdict. Verifiers neither modify the candidate nor authorize delivery.
Citation verification is not acceptance of a scientific claim.

## First acceptance check

Check a passing fixture tree, then change the tree so the same required test
fails. The second check reports failure against the new subject ID and does
not reuse the first tree's pass.

[Component boundaries](../../docs/architecture/component-boundaries.md)
