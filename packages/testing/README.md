# System Tests and Fixtures

**Status: Planned.**

## Responsibilities

- Provide deterministic Worker, Verifier and Effect test substitutes and reusable fixtures.
- Exercise the whole Work path through an isolated Host and public caller interface, including interruption and recovery.
- Cover failure as well as success without requiring provider accounts, credentials or a network connection.

## Boundary

Substitutes are enabled only by test configuration. They can prove the Work and evidence contracts in a controlled run, not readiness of a real provider, device or deployment.

## First acceptance check

Submit a fixture Task, interrupt its Attempt and restart the Host. Reopen the same Work through the caller interface and confirm its earlier Attempt is retained. Complete the retry and verify the Verdict identifies the new, exact Artifact and criteria; the fixture makes no real external change.

[Component boundaries](../../docs/architecture/component-boundaries.md)
