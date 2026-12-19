---
description: "Supported provider CLI invocation and bounded result handling."
kind: "package-reference"
---

# CLI Runtime

## Summary

Status: Planned.

Supported provider CLI invocation and bounded result handling.

**Design placement:** CLI Worker implementation inside proposed `runtime`. Register it as a plugin only if the composition needs an extension lifecycle.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

## Use this package

The Worker adapter invokes only a supported CLI with a permitted Account and returns bounded output and observations.

## Understand the implementation

### Design concept

- Map supported provider CLI capabilities, invocation, progress and results to the Worker contract.
- Use only explicitly authorized Accounts and distinguish unavailable, limited and unknown resource status.

### Boundary

Owns CLI-specific adaptation, not Account selection policy, attempt isolation, or verification. Provider sign-in stays in its supported authorization flow. CLI output is not a Verdict.

### First acceptance check

Use a fixture CLI with no network or live credentials. Check that missing authorization stops before invocation, an unknown quota is not reported as exhaustion, and a valid result retains the selected Account and Attempt identity without exposing secrets.

## Further Exploration

[Component boundaries](../../docs/architecture/component-boundaries.md#proposed-placement)
and the [System architecture](../../docs/architecture/system-architecture.md).

## Model Experience

An unavailable provider or unknown usage is reported, not silently substituted.

## Known Limitations and Deferred Work

Only one supported execution adapter is needed initially; add providers after a measured need.
